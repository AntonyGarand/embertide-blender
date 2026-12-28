import { CLIENT_TICKS_PER_GAME_TICK } from "../units";
import { ClientActor } from "./ClientActor";
import { Fights } from "./Fights";
import { Interactions } from "./Interactions";
import { type Absence, NOTHING, Performance, type World } from "./Performance";
import { Performer, type StepTimes } from "./Performer";
import { Travel } from "./Travel";
import { FLIGHTS } from "./flights";
import type { AnimateStep, Look, Scenario, SceneryStep, Step, StepOf, Tile } from "./scenario";

const TICK = CLIENT_TICKS_PER_GAME_TICK;
/** Game ticks after which it ends, unless it has to last longer: ten minutes. */
const MAX_TICKS = 1000;
/** Of nothing much, for what happened last to be seen. */
const TICKS_AFTER = 3;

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
    /** What of the map was gone, and when. */
    absences: Absence[];
    /** What didn't go as it was asked. */
    messages: string[];
}

/** Plays a scenario by the rules of the game: the server's ticks, and what clients show. */
export class Simulation {
    private readonly show: Performance;
    private readonly travel: Travel;
    private readonly fights: Fights;
    private readonly interactions: Interactions;
    private readonly routes = new Map<string, Tile[]>();
    private readonly times: StepTimes[];
    private readonly maxTicks: number;

    constructor(
        private readonly scenario: Scenario,
        private readonly world: World,
    ) {
        this.show = new Performance(world, createRandom(scenario.seed));
        this.travel = new Travel(this.show);
        this.fights = new Fights(this.show, this.travel);
        this.interactions = new Interactions(this.show, this.travel);
        this.times = scenario.steps.map(() => ({}));
        this.maxTicks = Math.max(MAX_TICKS, scenario.ticks);
        for (const character of scenario.characters) {
            const { id, look, facing } = character;
            const { body, client } = world.wardrobe.dress(character, look);
            const actor = new ClientActor(client, character, facing);
            const recorded = world.stage.addActor(id);
            this.show.performers.set(id, new Performer(character, recorded, actor, body));
            world.wardrobe.record(recorded, look, 0);
            this.routes.set(id, []);
        }
    }

    run(): SimulationResult {
        const { show } = this;
        const performers = [...show.performers.values()];
        const beats = new Map(performers.map((performer) => [performer, this.beatOf(performer)]));
        for (; !this.isOver(); show.now++) {
            show.happen();
            this.startSteps();
            if (show.now % TICK === 0) {
                this.serverTick();
            }
            for (const performer of performers) {
                performer.client.update();
                this.record(performer, beats.get(performer) ?? 0);
            }
        }
        if (this.isCutOff()) {
            show.warn(`It was cut off after ${this.maxTicks} ticks`);
        }
        return {
            clientTicks: show.now,
            steps: this.times.map(({ start = null, end = null }) => ({ start, end })),
            routes: this.routes,
            absences: show.allAbsences,
            messages: [...show.messages],
        };
    }

    /** Client ticks that someone is ahead in how they stand. */
    private beatOf({ character, client }: Performer): number {
        const length = this.world.timing(client.pose)?.length ?? 0;
        return character.isOutOfStep ? Math.floor(this.show.random() * length) : 0;
    }

    private isCutOff(): boolean {
        return this.show.now >= this.maxTicks * TICK;
    }

    private isOver(): boolean {
        if (this.isCutOff()) {
            return true;
        }
        const { now, lastEvent } = this.show;
        const last = Math.max(0, ...this.times.map(({ end = Infinity }) => end));
        const end = Math.max(last, lastEvent) + TICKS_AFTER * TICK;
        return now >= Math.max(this.scenario.ticks * TICK, end);
    }

    private record(performer: Performer, beat: number): void {
        const { client, body, hitpoints, healthUntil } = performer;
        const { now } = this.show;
        if (!performer.isShown) {
            return;
        }
        performer.effects = performer.effects.filter(({ end }) => now < end);
        this.world.stage.show(performer.recorded, now, {
            client,
            plane: performer.tile.plane,
            npcId: body.npcId,
            height: body.height,
            effects: performer.effects,
            beat,
            health: now < healthUntil ? Math.min(1, hitpoints / body.fighter.hitpoints) : undefined,
        });
    }

    /** NPCs come first. */
    private serverTick(): void {
        const performers = [...this.show.performers.values()];
        for (const performer of [
            ...performers.filter(({ isNpc }) => isNpc),
            ...performers.filter(({ isNpc }) => !isNpc),
        ]) {
            if (performer.isThere) {
                performer.cooldown--;
                this.act(performer);
            }
            this.routes.get(performer.character.id)?.push(performer.tile);
        }
    }

    private act(performer: Performer): void {
        if (performer.fight) {
            this.fights.goOn(performer, performer.fight);
        } else if (performer.errand) {
            this.travel.act(performer, performer.errand);
        } else {
            this.travel.roam(performer);
        }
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
                    times.start = this.show.now;
                    this.begin(step, times);
                    hasChanged = true;
                }
            });
        }
    }

    private isDue(step: Step, index: number): boolean {
        const { now } = this.show;
        const base = this.baseOf(step, index);
        if (base === undefined) {
            return false;
        }
        const due = base + Math.round(step.delay * TICK);
        return now >= due && (step.isFree || now % TICK === 0);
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
        const { show } = this;
        // Those that take longer change this once they know.
        times.end = show.now;
        if (step.kind === "scenery") {
            this.changeScenery(step, times);
            return;
        }
        const performer = show.performers.get(step.actor);
        if (!performer) {
            show.warn("A step has no character, and was left out");
            return;
        }
        if (performer.isDead && step.kind !== "show") {
            show.warn(`${performer.name} is dead, so what comes after was left out`);
            return;
        }
        this.perform(performer, step, times);
        show.keepBusy(performer, times);
    }

    private changeScenery(step: SceneryStep, times: StepTimes): void {
        const { show } = this;
        const { before, after, ticks } = step;
        show.changeMap({ before, after });
        if (ticks > 0) {
            times.end = show.now + ticks * TICK;
            show.at(times.end, () => show.changeMap({ before: after, after: before }));
        }
    }

    private perform(
        performer: Performer,
        step: Exclude<Step, SceneryStep>,
        times: StepTimes,
    ): void {
        const { show } = this;
        const { stage } = this.world;
        const { client, recorded } = performer;
        const { now } = show;
        switch (step.kind) {
            case "walk":
                this.travel.walk(performer, step, times);
                break;
            case "teleport": {
                show.interrupt(performer);
                const { x, y, plane } = step;
                performer.tile = performer.lastTile = { x, y, plane };
                client.jumpTo(performer.tile);
                break;
            }
            case "follow": {
                const target = this.targetOf(step.target);
                if (target) {
                    show.interrupt(performer);
                    client.target = target.client;
                    const until = this.keepFor(step.ticks, times);
                    performer.errand = { kind: "follow", target, run: step.run, until, times };
                }
                break;
            }
            case "wander": {
                show.interrupt(performer);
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
            case "talk":
                this.interactions.talk(performer, step, show.performers.get(step.target));
                times.end = now + step.ticks * TICK;
                break;
            case "use": {
                const isObject = step.objects.length > 0;
                const target = isObject ? undefined : this.targetOf(step.target);
                this.interactions.use(performer, step, target, times);
                break;
            }
            case "attack": {
                const target = this.targetOf(step.target);
                if (target && target !== performer) {
                    show.interrupt(performer);
                    performer.fight = { target, step, times, attacks: 0, stuck: 0 };
                    times.end = undefined;
                }
                break;
            }
            case "hit":
                this.fights.land(performer, step.amount, step.type);
                break;
            case "die":
                times.end = this.fights.die(performer);
                break;
            case "effect":
                times.end = show.showEffect(performer, step, step.tile);
                break;
            case "projectile":
                this.shoot(performer, step, times);
                break;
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
                show.vanish(performer);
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
                    show.warn(`There is nothing for ${performer.name} to take where they are`);
                }
                break;
        }
    }

    private targetOf(id: string): Performer | undefined {
        const target = this.show.performers.get(id);
        if (!target) {
            this.show.warn("A step has no target, and was left out");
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
        times.end = this.show.now + ticks * TICK;
        return times.end;
    }

    private animate(performer: Performer, step: AnimateStep, times: StepTimes): void {
        const { show } = this;
        const { seq, ticks, isFrozen } = step;
        const timing = this.world.timing(seq);
        if (!timing) {
            show.warn(
                seq === NOTHING
                    ? `A step of ${performer.name} has no animation, and was left out`
                    : `Animation ${seq} can't be read`,
            );
            return;
        }
        const from = timing.starts[Math.min(step.frame, timing.frameCount - 1)];
        const isForGood = isFrozen && ticks === 0;
        const whole = isForGood ? Infinity : timing.playLength(step.times) - from;
        const clientTicks = ticks > 0 ? ticks * TICK : whole;
        performer.client.action = undefined;
        show.play(performer, seq, { clientTicks, from, isFrozen });
        // Nobody waits for someone who stays like that.
        times.end = show.now + (isForGood ? 0 : clientTicks);
    }

    private shoot(performer: Performer, step: StepOf<"projectile">, times: StepTimes): void {
        const target = this.targetOf(step.target);
        if (target) {
            const { now } = this.show;
            const { startHeight, endHeight, slope, ticksPerTile } = FLIGHTS.magic;
            const flight = { startHeight, endHeight, slope, startOffset: 0 };
            const usual = ticksPerTile * (performer.distanceTo(target) + 1);
            times.end = now + (step.ticks * TICK || usual);
            this.show.shoot(performer, target, step.effect, flight, now, times.end);
        }
    }

    private become(performer: Performer, look: Look): void {
        const { wardrobe } = this.world;
        const lost = performer.body.fighter.hitpoints - performer.hitpoints;
        const { body, client } = wardrobe.dress(performer.character, look);
        performer.body = body;
        performer.look = look;
        performer.client.changeLook(client);
        performer.hitpoints = Math.max(1, body.fighter.hitpoints - lost);
        wardrobe.record(performer.recorded, look, this.show.now);
    }
}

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
