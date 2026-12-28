import type { SeqTiming } from "../SeqTiming";
import type { GameCache } from "../gameCache";
import { CLIENT_TICKS_PER_GAME_TICK } from "../units";
import { ClientActor } from "./ClientActor";
import { type Attack, hitDelay, planAttack, rollDamage } from "./combat";
import { findPath, findPathWhere, stepTowards } from "./PathFinder";
import { type Fight, Performer, type StepTimes } from "./Performer";
import type { Stage } from "./Stage";
import type { Terrain } from "./Terrain";
import type { Wardrobe } from "./Wardrobe";
import type { AttackStep, Look, Scenario, Step, StepOf, Tile } from "./scenario";
import { CAST_HEIGHT, FLIGHTS } from "./weapons";

const TICK = CLIENT_TICKS_PER_GAME_TICK;
/** Game ticks after which it ends, whatever is still going on: ten minutes. */
const MAX_TICKS = 1000;
/** Of nothing much, for what happened last to be seen. */
const TICKS_AFTER = 3;
/** Game ticks that a health bar shows after the last hit. */
const HEALTH_BAR_TICKS = 10;
/** Game ticks that someone without an animation for it takes to die. */
const USUAL_DEATH_TICKS = 3;
const ONE_IN = 8;
const NO_SOUND = -1;
/** Tiles away that a fight is heard. */
const FIGHT_SOUND_RANGE = 10;
/** Tiles a tick above which a free walk looks like running. */
const RUN_LOOK = 1.5;

/** Kinds of hits, as the game numbers them. */
const HIT = { block: 12, damage: 16, most: 43, heal: 6 } as const;
export const ANY_HIT = -1;

export interface StepResult {
    /** Client ticks; null if it never came to that. */
    start: number | null;
    end: number | null;
}

export interface SimulationResult {
    clientTicks: number;
    steps: StepResult[];
    /** Tile of everyone after each game tick. */
    routes: Map<string, Tile[]>;
    /** What didn't go as it was asked. */
    messages: string[];
}

export interface World {
    cache: GameCache;
    stage: Stage;
    wardrobe: Wardrobe;
    timing(seqId: number): SeqTiming | undefined;
    /** Where one can walk, given what of the map changed so far. */
    terrain(changes: StepOf<"scenery">[]): Terrain;
    height(tile: Tile): number;
}

interface Event {
    clientTick: number;
    happen: () => void;
}

/** Plays a scenario by the rules of the game: the server's ticks, and what clients show. */
export class Simulation {
    private readonly performers = new Map<string, Performer>();
    private readonly routes = new Map<string, Tile[]>();
    private readonly times: StepTimes[];
    private readonly messages = new Set<string>();
    private readonly random: () => number;
    private readonly changes: StepOf<"scenery">[] = [];
    private terrain: Terrain;
    private events: Event[] = [];
    /** Client ticks since the start. */
    private now = 0;

    constructor(
        private readonly scenario: Scenario,
        private readonly world: World,
    ) {
        this.random = createRandom(scenario.seed);
        this.times = scenario.steps.map(() => ({}));
        this.terrain = world.terrain([]);
        for (const character of scenario.characters) {
            const { id, look, facing } = character;
            const { body, client } = world.wardrobe.dress(character, look);
            const actor = new ClientActor(client, character, facing);
            const recorded = world.stage.addActor(id);
            this.performers.set(id, new Performer(character, recorded, actor, body));
            world.wardrobe.record(recorded, look, 0);
            this.routes.set(id, []);
        }
    }

    run(): SimulationResult {
        for (; !this.isOver(); this.now++) {
            this.happen();
            this.startSteps();
            if (this.now % TICK === 0) {
                this.serverTick();
            }
            for (const performer of this.performers.values()) {
                performer.client.update();
                this.record(performer);
            }
        }
        if (this.now >= MAX_TICKS * TICK) {
            this.warn(`It was cut off after ${MAX_TICKS} ticks`);
        }
        return {
            clientTicks: this.now,
            steps: this.times.map(({ start = null, end = null }) => ({ start, end })),
            routes: this.routes,
            messages: [...this.messages],
        };
    }

    private isOver(): boolean {
        if (this.now >= MAX_TICKS * TICK) {
            return true;
        }
        const last = Math.max(0, ...this.times.map(({ end = Infinity }) => end));
        const pending = Math.max(0, ...this.events.map(({ clientTick }) => clientTick));
        const end = Math.max(last, pending) + TICKS_AFTER * TICK;
        return this.now >= Math.max(this.scenario.ticks * TICK, end);
    }

    private record(performer: Performer): void {
        const { client, body, effect, hitpoints, healthUntil } = performer;
        if (!performer.isShown) {
            return;
        }
        this.world.stage.show(performer.recorded, this.now, {
            client,
            plane: performer.tile.plane,
            npcId: body.npcId,
            height: body.height,
            effect: effect && this.now < effect.end ? effect : undefined,
            health:
                this.now < healthUntil
                    ? Math.min(1, hitpoints / body.fighter.hitpoints)
                    : undefined,
        });
    }

    private warn(message: string): void {
        this.messages.add(message);
    }

    /** Does something later on, but before anything else in that client tick. */
    private at(clientTick: number, happen: () => void): void {
        this.events.push({ clientTick, happen });
    }

    private happen(): void {
        const due = this.events.filter(({ clientTick }) => clientTick <= this.now);
        this.events = this.events.filter(({ clientTick }) => clientTick > this.now);
        due.forEach(({ happen }) => happen());
    }

    // --- Steps ---------------------------------------------------------------------------

    /** Goes through them until none is left that has to start, as they start each other. */
    private startSteps(): void {
        const { steps } = this.scenario;
        for (let hasChanged = true; hasChanged;) {
            hasChanged = false;
            steps.forEach((step, i) => {
                const times = this.times[i];
                if (times.start === undefined && this.isDue(step, i)) {
                    times.start = this.now;
                    this.begin(step, times);
                    hasChanged = true;
                }
            });
        }
    }

    private isDue(step: Step, index: number): boolean {
        const base = this.baseOf(step, index);
        if (base === undefined) {
            return false;
        }
        const due = base + Math.round(step.delay * TICK);
        return this.now >= due && (step.isFree || this.now % TICK === 0);
    }

    /** What the delay of a step counts from, once that is known. */
    private baseOf(step: Step, index: number): number | undefined {
        const { steps } = this.scenario;
        switch (step.start) {
            case "at":
                return step.at * TICK;
            case "with":
                return index === 0 ? 0 : this.times[index - 1].start;
            case "after":
                return index === 0 ? 0 : this.times[index - 1].end;
            case "next": {
                const previous = steps.findLastIndex(
                    ({ actor }, i) => i < index && actor === step.actor,
                );
                return previous === -1 ? 0 : this.times[previous].end;
            }
        }
    }

    private begin(step: Step, times: StepTimes): void {
        const { stage, wardrobe } = this.world;
        const performer = this.performers.get(step.actor);
        const now = this.now;
        // Those that take longer change this once they know.
        times.end = now;
        if (step.kind === "scenery") {
            this.changeScenery(step);
            if (step.ticks > 0) {
                times.end = now + step.ticks * TICK;
                const { before, after } = step;
                const back = { ...step, before: after, after: before };
                this.at(times.end, () => this.changeScenery(back));
            }
            return;
        }
        if (!performer) {
            this.warn("A step has no character, and was left out");
            return;
        }
        if (performer.isDead && step.kind !== "show") {
            this.warn(`${performer.name} is dead, so what comes after was left out`);
            return;
        }
        const { client, recorded } = performer;
        switch (step.kind) {
            case "walk":
                this.walk(performer, step, times);
                break;
            case "teleport": {
                this.interrupt(performer);
                const { x, y, plane } = step;
                performer.tile = performer.lastTile = { x, y, plane };
                client.jumpTo(performer.tile);
                break;
            }
            case "follow": {
                const target = this.targetOf(step.target);
                if (target) {
                    this.interrupt(performer);
                    client.target = target.client;
                    const until = this.keepFor(step.ticks, times);
                    performer.errand = { kind: "follow", target, run: step.run, until, times };
                }
                break;
            }
            case "wander": {
                this.interrupt(performer);
                const until = this.keepFor(step.ticks, times);
                const { tile: home } = performer;
                performer.errand = { kind: "wander", home, radius: step.radius, until, times };
                break;
            }
            case "wait":
                times.end = now + step.ticks * TICK;
                break;
            case "face": {
                const target = step.target === null ? undefined : this.targetOf(step.target);
                client.target = target?.client;
                if (!target) {
                    client.turnTo(step.facing);
                }
                break;
            }
            case "animate":
                this.animate(performer, step, times);
                break;
            case "say":
                stage.say(recorded, now, step.text, step.ticks * TICK);
                times.end = now + step.ticks * TICK;
                break;
            case "attack": {
                const target = this.targetOf(step.target);
                if (target && target !== performer) {
                    this.interrupt(performer);
                    performer.fight = { target, step, times, attacks: 0 };
                    times.end = undefined;
                }
                break;
            }
            case "hit":
                this.land(performer, step.amount, step.type);
                break;
            case "die":
                times.end = this.die(performer);
                break;
            case "effect":
                times.end = this.showEffect(performer, step);
                break;
            case "projectile": {
                const target = this.targetOf(step.target);
                if (target) {
                    const { startHeight, endHeight, slope } = FLIGHTS.magic;
                    const flight = { startHeight, endHeight, slope, startOffset: 0 };
                    const tiles = performer.distanceTo(target);
                    const length = step.ticks * TICK || FLIGHTS.magic.ticksPerTile * (tiles + 1);
                    times.end = now + length;
                    this.shoot(performer, target, step.effect, flight, now, times.end);
                }
                break;
            }
            case "sound":
                stage.playSound(step.sound, now);
                break;
            case "icons":
                stage.setIcons(recorded, now, { prayer: step.prayer, skull: step.skull });
                break;
            case "become":
                this.become(performer, step.look);
                break;
            case "hide":
                this.vanish(performer);
                break;
            case "show":
                performer.isShown = true;
                if (performer.isDead) {
                    performer.isDead = false;
                    performer.hitpoints = performer.body.fighter.hitpoints;
                    performer.healthUntil = -1;
                    client.action = undefined;
                }
                break;
            case "drop":
                stage.dropItem(step.item, step.quantity, performer.tile, now);
                break;
            case "take":
                if (!stage.takeItem(step.item, performer.tile, now)) {
                    this.warn(`There is nothing for ${performer.name} to take where they are`);
                }
                break;
        }
    }

    private targetOf(id: string): Performer | undefined {
        const target = this.performers.get(id);
        if (!target) {
            this.warn("A step has no target, and was left out");
        }
        return target;
    }

    /**
     * When something that goes on for some ticks is over. Without a number of them it
     * goes on until the character has something else to do, and nobody waits for it.
     */
    private keepFor(ticks: number, times: StepTimes): number {
        if (ticks === 0) {
            return Infinity;
        }
        times.end = this.now + ticks * TICK;
        return times.end;
    }

    /** Drops what someone was doing for something else. */
    private interrupt(performer: Performer): void {
        for (const times of [performer.errand?.times, performer.fight?.times]) {
            if (times) {
                times.end ??= this.now;
            }
        }
        performer.errand = undefined;
        performer.fight = undefined;
        performer.client.target = undefined;
    }

    private walk(performer: Performer, step: StepOf<"walk">, times: StepTimes): void {
        this.interrupt(performer);
        const { client, body, character, tile } = performer;
        const { x, y, plane, speed, run } = step;
        if (step.isFree) {
            const goal = { x, y, plane };
            const perTick = speed > 0 ? speed : run ? 2 : 1;
            const tiles = Math.hypot(x - tile.x, y - tile.y);
            const clientTicks = Math.max(1, Math.round((tiles / perTick) * TICK));
            client.glideTo(goal, clientTicks, perTick > RUN_LOOK);
            times.end = this.now + clientTicks;
            this.at(times.end, () => {
                performer.tile = performer.lastTile = goal;
            });
            return;
        }
        const mover = { size: body.size, medium: character.medium };
        const { tiles, arrives } = findPath(this.terrain, tile, { x, y, plane }, mover);
        if (!arrives) {
            this.warn(`${performer.name} can't get to ${x}, ${y}, and goes as near as they can`);
        }
        if (tiles.length > 0) {
            performer.errand = { kind: "route", tiles, run, times };
            times.end = undefined;
        }
    }

    private animate(performer: Performer, step: StepOf<"animate">, times: StepTimes): void {
        const timing = this.world.timing(step.seq);
        if (!timing) {
            this.warn(
                step.seq === -1
                    ? `A step of ${performer.name} has no animation, and was left out`
                    : `Animation ${step.seq} can't be read`,
            );
            return;
        }
        const length = step.ticks > 0 ? step.ticks * TICK : timing.playLength(step.times);
        performer.client.action = undefined;
        this.play(performer, step.seq, length);
        times.end = this.now + length;
    }

    /**
     * Plays an animation with its sounds, unless one that matters more is playing. Returns
     * how many client ticks it takes.
     */
    private play(performer: Performer, seqId: number, clientTicks?: number): number | undefined {
        const timing = this.world.timing(seqId);
        const length = clientTicks ?? timing?.playLength() ?? 0;
        if (!timing || !performer.client.animate(timing.seqType, timing, length)) {
            return undefined;
        }
        const pass = timing.length - timing.loopStart;
        for (const [frame, sounds] of timing.seqType.frameSounds ?? []) {
            const start = timing.starts[frame] ?? 0;
            const last = start >= timing.loopStart ? length : Math.min(length, timing.length);
            for (let tick = start; tick < last; tick += pass) {
                for (const { id, location } of sounds) {
                    this.playSound(performer, id, this.now + tick, location);
                }
            }
        }
        return length;
    }

    /** From where someone is, or everywhere if its range is 0. */
    private playSound({ tile }: Performer, id: number, clientTick: number, range: number): void {
        if (id !== NO_SOUND) {
            const from = range > 0 ? { tile, range } : undefined;
            this.world.stage.playSound(id, clientTick, from);
        }
    }

    /** Returns when it is over. */
    private showEffect(performer: Performer, { effect, height, tile }: StepOf<"effect">): number {
        const { cache, stage } = this.world;
        const type = cache.spotAnimTypes.load(effect);
        const length = this.world.timing(type?.sequenceId ?? -1)?.playLength() ?? TICK;
        const end = this.now + length + 1;
        if (tile) {
            stage.addTileEffect(effect, tile, this.world.height(tile) + height, this.now, end);
        } else {
            performer.effect = { id: effect, height, start: this.now, end };
        }
        return end;
    }

    private showOwnEffect(performer: Performer, effect: number, height: number): void {
        if (effect !== -1) {
            this.showEffect(performer, { effect, height, tile: null } as StepOf<"effect">);
        }
    }

    private become(performer: Performer, look: Look): void {
        const { wardrobe } = this.world;
        const lost = performer.body.fighter.hitpoints - performer.hitpoints;
        const { body, client } = wardrobe.dress(performer.character, look);
        performer.body = body;
        performer.client.look = client;
        performer.hitpoints = Math.max(1, body.fighter.hitpoints - lost);
        wardrobe.record(performer.recorded, look, this.now);
    }

    private changeScenery(step: StepOf<"scenery">): void {
        const { stage, terrain } = this.world;
        if (step.before) {
            stage.changeLoc(step.before, this.now, false);
        }
        if (step.after) {
            stage.changeLoc(step.after, this.now, true);
        }
        this.changes.push(step);
        this.terrain = terrain(this.changes);
    }

    // --- The server ----------------------------------------------------------------------

    /** NPCs come first. */
    private serverTick(): void {
        const performers = [...this.performers.values()];
        const isNpc = ({ body }: Performer) => body.npcId !== -1;
        for (const performer of [
            ...performers.filter(isNpc),
            ...performers.filter((performer) => !isNpc(performer)),
        ]) {
            if (performer.isThere) {
                performer.cooldown--;
                this.act(performer);
            }
            this.routes.get(performer.character.id)?.push(performer.tile);
        }
    }

    private act(performer: Performer): void {
        const { errand, fight } = performer;
        if (fight) {
            this.goOnFighting(performer, fight);
            return;
        }
        if (!errand) {
            return;
        }
        switch (errand.kind) {
            case "route":
                this.follow(performer, errand.tiles, errand.run);
                if (errand.tiles.length === 0) {
                    performer.errand = undefined;
                    errand.times.end = this.now + TICK;
                }
                break;
            case "follow": {
                const { target, run, until } = errand;
                if (this.now >= until || !target.isThere) {
                    this.interrupt(performer);
                } else if (performer.distanceTo(target) !== 1) {
                    this.approach(performer, target.lastTile, run);
                }
                break;
            }
            case "wander":
                if (this.now >= errand.until) {
                    performer.errand = undefined;
                    break;
                }
                if (errand.goal && isSame(errand.goal, performer.tile)) {
                    errand.goal = undefined;
                }
                if (!errand.goal && this.random() * ONE_IN < 1) {
                    const { home, radius } = errand;
                    const offset = () => Math.floor(this.random() * (2 * radius + 1)) - radius;
                    errand.goal = { ...home, x: home.x + offset(), y: home.y + offset() };
                }
                if (errand.goal && !this.stepOver(performer, errand.goal)) {
                    errand.goal = undefined;
                }
                break;
        }
    }

    /** One step or two along a path, which gets shorter. */
    private follow(performer: Performer, tiles: Tile[], run: boolean): void {
        for (const tile of tiles.splice(0, run ? 2 : 1)) {
            performer.moveTo(tile, run);
        }
    }

    /** Players find a way around things. NPCs don't. */
    private approach(performer: Performer, goal: Tile, run: boolean): void {
        const { body, character, tile } = performer;
        if (body.npcId !== -1) {
            this.stepOver(performer, goal);
            return;
        }
        const mover = { size: body.size, medium: character.medium };
        this.follow(performer, findPath(this.terrain, tile, goal, mover).tiles, run);
    }

    /** Whether there was a way to go. */
    private stepOver(performer: Performer, goal: Tile): boolean {
        const { body, character, tile } = performer;
        const mover = { size: body.size, medium: character.medium };
        const next = stepTowards(this.terrain, tile, goal, mover, (x, y) =>
            [...this.performers.values()].some(
                (other) =>
                    other !== performer &&
                    other.isThere &&
                    other.body.npcId !== -1 &&
                    other.covers(x, y),
            ),
        );
        if (next) {
            performer.moveTo(next, false);
        }
        return next !== undefined;
    }

    // --- Fights --------------------------------------------------------------------------

    private goOnFighting(performer: Performer, fight: Fight): void {
        const { target, step, times } = fight;
        if (!target.isThere) {
            this.interrupt(performer);
            return;
        }
        const attack = planAttack(performer.body.fighter, step);
        performer.client.target = target.client;
        if (!this.reaches(performer, target, attack.range)) {
            this.chase(performer, target, attack.range, step?.run ?? false);
            if (!this.reaches(performer, target, attack.range)) {
                return;
            }
        }
        if (performer.cooldown > 0) {
            return;
        }
        this.attack(performer, target, attack, step);
        fight.attacks++;
        if (step && step.times > 0 && fight.attacks >= step.times) {
            performer.fight = undefined;
            if (times) {
                times.end = this.now + attack.speed * TICK;
                this.at(times.end, () => {
                    if (!performer.fight && !performer.errand) {
                        performer.client.target = undefined;
                    }
                });
            }
        }
    }

    /** Whether someone is near enough to attack, with nothing in between. */
    private reaches(performer: Performer, target: Performer, range: number, from?: Tile): boolean {
        const distance = performer.distanceTo(target, from);
        if (distance === 0 || distance > range || performer.tile.plane !== target.tile.plane) {
            return false;
        }
        const [dx, dy] = performer.gapTo(target, from);
        const near = performer.nearestTile(target, from);
        if (range === 1) {
            // Not across corners, nor through walls.
            return (dx === 0 || dy === 0) && !this.terrain.hasWall(near, dx, dy);
        }
        return this.terrain.sees(near, { ...near, x: near.x + dx, y: near.y + dy });
    }

    private chase(performer: Performer, target: Performer, range: number, run: boolean): void {
        const { body, character, tile } = performer;
        if (body.npcId !== -1 && performer.distanceTo(target) > 0) {
            this.stepOver(performer, target.tile);
            return;
        }
        const mover = { size: body.size, medium: character.medium };
        const isGoal = (x: number, y: number) =>
            this.reaches(performer, target, range, { x, y, plane: tile.plane });
        const path = findPathWhere(this.terrain, tile, mover, isGoal, target.tile);
        if (!path.arrives && path.tiles.length === 0) {
            this.warn(`${performer.name} can't reach ${target.name}`);
        }
        this.follow(performer, path.tiles, run);
    }

    private attack(
        performer: Performer,
        target: Performer,
        attack: Attack,
        step: AttackStep | undefined,
    ): void {
        const { now } = this;
        const { fighter, npcId } = performer.body;
        performer.cooldown = attack.speed;
        this.play(performer, attack.seq);
        this.playSound(performer, attack.sound, now, FIGHT_SOUND_RANGE);
        this.showOwnEffect(performer, attack.cast, CAST_HEIGHT);

        const tiles = performer.distanceTo(target);
        const { projectile } = attack;
        if (projectile) {
            const { delay, extra, ticksPerTile } = projectile.flight;
            const end = now + delay + Math.max(1, extra + ticksPerTile * tiles);
            this.shoot(performer, target, projectile.effect, projectile.flight, now + delay, end);
        }
        const count = performer.fight?.attacks ?? 0;
        const damage = step?.damage.length
            ? step.damage[count % step.damage.length]
            : rollDamage(attack, fighter, target.body.fighter, this.random);
        const ticks = hitDelay(attack, tiles, npcId !== -1);
        this.at(now + ticks * TICK, () => {
            if (target.isThere) {
                const isMost = damage > 0 && damage === attack.maxHit;
                this.showOwnEffect(target, attack.impact, attack.impactHeight);
                this.playSound(target, attack.hitSound, this.now, FIGHT_SOUND_RANGE);
                this.land(target, damage, isMost ? HIT.most : ANY_HIT, performer);
            }
        });
    }

    private shoot(
        from: Performer,
        to: Performer,
        effect: number,
        flight: { startHeight: number; endHeight: number; slope: number; startOffset: number },
        start: number,
        end: number,
    ): void {
        const { startHeight, endHeight, slope, startOffset } = flight;
        const anchorOf = ({ recorded, tile, body }: Performer) => ({
            actor: recorded.id,
            x: tile.x + body.size / 2,
            y: tile.y + body.size / 2,
            plane: tile.plane,
        });
        this.world.stage.addProjectile(
            {
                spotAnimId: effect,
                from: anchorOf(from),
                to: anchorOf(to),
                ...{ startHeight, endHeight, slope, startOffset },
            },
            start,
            end,
        );
    }

    private land(target: Performer, amount: number, type: number, source?: Performer): void {
        const { fighter } = target.body;
        const { sounds } = fighter;
        const isHeal = type === HIT.heal;
        const usual = amount > 0 ? HIT.damage : HIT.block;
        const shown = type === ANY_HIT ? usual : type;
        this.world.stage.hit(target.recorded, this.now, amount, shown);
        target.healthUntil = this.now + HEALTH_BAR_TICKS * TICK;
        target.hitpoints += isHeal ? amount : -amount;
        target.hitpoints = Math.min(Math.max(target.hitpoints, 0), fighter.hitpoints);
        if (target.hitpoints === 0) {
            // It shows for a moment how they lost.
            target.isDead = true;
            this.interrupt(target);
            this.at(this.now + TICK, () => this.die(target));
            return;
        }
        if (!isHeal) {
            const sound = amount > 0 ? sounds.hit : sounds.block;
            this.playSound(target, sound, this.now, FIGHT_SOUND_RANGE);
        }
        if (!isHeal && !target.client.action) {
            this.play(target, fighter.block);
        }
        if (source && target.character.fightsBack && this.isIdle(target)) {
            target.fight = { target: source, attacks: 0 };
            target.cooldown = Math.max(target.cooldown, Math.floor(fighter.speed / 2));
        }
    }

    /** Whether nothing that someone was told to do keeps them from fighting back. */
    private isIdle({ fight, errand }: Performer): boolean {
        return !fight && (!errand || errand.times.end !== undefined);
    }

    /** Returns when they are gone. */
    private die(performer: Performer): number {
        this.interrupt(performer);
        performer.isDead = true;
        performer.client.action = undefined;
        const { death, sounds } = performer.body.fighter;
        const length = this.play(performer, death) ?? USUAL_DEATH_TICKS * TICK;
        this.playSound(performer, sounds.death, this.now, FIGHT_SOUND_RANGE);
        const end = this.now + length;
        this.at(end, () => {
            if (performer.isDead) {
                this.vanish(performer);
            }
        });
        return end;
    }

    private vanish(performer: Performer): void {
        performer.isShown = false;
        this.world.stage.hide(performer.recorded, this.now);
    }
}

const isSame = (a: Tile, b: Tile) => a.x === b.x && a.y === b.y && a.plane === b.plane;

/** The same numbers for the same seed: "mulberry32". */
export function createRandom(seed: number): () => number {
    let state = seed | 0;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
    };
}
