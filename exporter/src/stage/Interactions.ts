import { getLocSize } from "../../vendor/rs/scene/RecordedScene";
import type { MapLoc } from "../AreaMap";
import { CLIENT_TICKS_PER_GAME_TICK, UNITS_PER_TILE } from "../units";
import { directionTo } from "./ClientActor";
import type { Performance } from "./Performance";
import type { Errand, Performer, StepTimes } from "./Performer";
import type { Travel } from "./Travel";
import { closed, isDoor, opened, tileBehind } from "./doors";
import { LocModelType } from "../../vendor/rs/config/loctype/LocModelType";
import { WEAPON_SLOT, wornItems } from "./playerLook";
import type { Look, StepOf, Tile, UseStep, UsedObject } from "./scenario";
import { type Use, useOf } from "./uses";

const TICK = CLIENT_TICKS_PER_GAME_TICK;
/** Of the world, from the ground up. */
const FLOORS = 4;
/** Tiles around the end of a ladder that someone can come out on. */
const LANDING_RANGE = 3;
const NOTHING = -1;
/** Tiles away that a door or a tree is heard. */
const SOUND_RANGE = 10;
/** Game ticks that someone still looks at who spoke to them. */
const POLITE_TICKS = 2;

/** What people do with the things around them, and with each other. */
export class Interactions {
    /** What objects of the map have become, by what they were. */
    private readonly changed = new Map<string, MapLoc | null>();

    constructor(
        private readonly show: Performance,
        private readonly travel: Travel,
    ) {}

    use(performer: Performer, step: UseStep, target: Performer | undefined, times: StepTimes) {
        this.show.interrupt(performer);
        if (step.objects.length > 0) {
            this.useObject(performer, step, times);
        } else if (target) {
            times.end = undefined;
            const { run } = step;
            const arrive = () => this.useSomeone(performer, target, step, times);
            performer.errand = { kind: "meet", target, run, stuck: 0, arrive, times };
        }
    }

    /** Two who look at each other while one of them speaks. */
    talk(performer: Performer, step: StepOf<"talk">, target: Performer | undefined): void {
        const { show } = this;
        const end = show.now + step.ticks * TICK;
        const { character, name, look } = performer;
        const { text } = step;
        show.world.stage.talk({ id: character.id, name, look, text, start: show.now, end });
        if (target && target !== performer) {
            this.faceEachOther(performer, target, end);
        }
    }

    // --- Someone ---------------------------------------------------------------------------

    private useSomeone(
        performer: Performer,
        target: Performer,
        step: UseStep,
        times: StepTimes,
    ): void {
        const use = this.useFor(performer, step, target.name);
        this.work(performer, use, times, () => {});
        this.faceEachOther(performer, target, times.end ?? this.show.now);
    }

    private faceEachOther(performer: Performer, target: Performer, end: number): void {
        const { show } = this;
        performer.client.target = target.client;
        target.client.target ??= performer.client;
        const until = end + POLITE_TICKS * TICK;
        for (const [one, other] of [
            [performer, target],
            [target, performer],
        ]) {
            one.busyUntil = Math.max(one.busyUntil, until);
            show.at(until, () => {
                const isOver = show.now >= one.busyUntil && !one.fight && !one.errand;
                if (isOver && one.client.target === other.client) {
                    one.client.target = undefined;
                }
            });
        }
    }

    // --- An object -------------------------------------------------------------------------

    private useObject(performer: Performer, step: UseStep, times: StepTimes): void {
        const { show, travel } = this;
        const [{ loc }] = step.objects;
        const current = this.currentOf(loc);
        const name = this.nameOf(loc);
        if (!current) {
            show.warn(`There is no ${name} left for ${performer.name}`);
            return;
        }
        if (current[5] !== performer.tile.plane) {
            show.warn(`${performer.name} isn't on the same floor as the ${name}`);
            return;
        }
        const size = getLocSize(show.world.cache.locTypes.load(current[0]), current[2]);
        const isGoal = (x: number, y: number) => this.reaches({ x, y }, current, size);
        const corner = { x: current[3], y: current[4], plane: current[5] };
        const arrive = () => {
            const { client } = performer;
            const middle = (tile: number, tiles: number) => (tile + tiles / 2) * UNITS_PER_TILE;
            const [dx, dy] = [
                middle(corner.x, size[0]) - client.x,
                middle(corner.y, size[1]) - client.y,
            ];
            client.turnTo(directionTo(dx, dy, true) ?? client.orientation);
            const use = this.useFor(performer, step, name);
            this.work(performer, use, times, () => {
                this.change(step);
                if (use.rises !== 0) {
                    this.climb(performer, corner, use.rises);
                }
            });
        };
        if (!travel.walkWhere(performer, isGoal, corner, step.run, times, arrive)) {
            show.warn(`${performer.name} can't reach the ${name}`);
        }
    }

    /** Whether someone can use an object from a tile. */
    private reaches(
        { x, y }: Omit<Tile, "plane">,
        loc: MapLoc,
        [width, depth]: [number, number],
    ): boolean {
        const [, type, , left, bottom, plane] = loc;
        const gap = (own: number, start: number, tiles: number) =>
            Math.max(0, start - own) || Math.min(0, start + tiles - 1 - own);
        const [dx, dy] = [gap(x, left, width), gap(y, bottom, depth)];
        if (dx === 0 && dy === 0) {
            return type !== LocModelType.NORMAL && type !== LocModelType.NORMAL_DIAGIONAL;
        }
        if (Math.abs(dx) + Math.abs(dy) !== 1) {
            return false;
        }
        if (isDoor(loc)) {
            // From its other side as well.
            const [otherX, otherY] = tileBehind(loc);
            return x === otherX && y === otherY;
        }
        return !this.show.terrain.hasWall({ x, y, plane }, dx, dy);
    }

    private change(step: UseStep): void {
        const back: { before: MapLoc | null; after: MapLoc; key: string }[] = [];
        step.objects.forEach((object, i) => {
            const { loc } = object;
            const key = loc.join();
            const before = this.currentOf(loc);
            const isBack = this.changed.has(key);
            const after = isBack ? loc : this.resultOf(step, i);
            if (after === before) {
                return;
            }
            this.show.changeMap({ before, after });
            if (isBack) {
                this.changed.delete(key);
            } else {
                this.changed.set(key, after);
                back.push({ before: after, after: loc, key });
            }
        });
        if (step.returns > 0) {
            this.show.at(this.show.now + step.returns * TICK, () => {
                for (const { before, after, key } of back) {
                    // Someone may have done so before.
                    if (this.changed.get(key) === before) {
                        this.changed.delete(key);
                        this.show.changeMap({ before, after });
                    }
                }
            });
        }
    }

    /** What one of the objects of a step turns into, and where that is. */
    private resultOf({ action, objects }: UseStep, index: number): MapLoc | null {
        const { loc, into } = objects[index];
        if (into === NOTHING) {
            return null;
        }
        const [, ...place] = isDoor(loc) ? this.swing(action, objects)[index] : loc;
        const isSame = into === loc[0] && place.every((value, i) => value === loc[i + 1]);
        return isSame ? loc : [into, ...place];
    }

    /** Where doors are after an action. */
    private swing(action: string, objects: UsedObject[]): MapLoc[] {
        const { sceneryName } = this.show.world;
        const doors = objects.map(({ loc }) => ({ loc, name: sceneryName(loc[0]) }));
        if (/^open|^unlock/i.test(action)) {
            return opened(doors);
        }
        return /^close|^shut/i.test(action) ? closed(doors) : objects.map(({ loc }) => loc);
    }

    /** To another floor, next to where the ladder comes out. */
    private climb(performer: Performer, corner: Tile, floors: number): void {
        const plane = performer.tile.plane + floors;
        if (plane < 0 || plane >= FLOORS) {
            this.show.warn(`${performer.name} leaves the map, as there is no floor to climb to`);
            this.show.vanish(performer);
            return;
        }
        const { tile, client, character } = performer;
        const landing = tilesAround({ ...tile, plane }, LANDING_RANGE).find(
            (other) =>
                this.show.terrain.canStand(other, character.medium) &&
                Math.max(Math.abs(other.x - corner.x), Math.abs(other.y - corner.y)) <=
                    LANDING_RANGE,
        );
        performer.tile = performer.lastTile = landing ?? { ...tile, plane };
        client.jumpTo(performer.tile);
    }

    // --- Both ------------------------------------------------------------------------------

    /** Has someone busy for as long as it takes; it is only done if nothing comes up. */
    private work(performer: Performer, use: Use, times: StepTimes, finish: () => void): void {
        const { show } = this;
        const { seq, ticks, sound } = use;
        const clientTicks = ticks * TICK;
        const errand: Errand = { kind: "work", times };
        performer.errand = errand;
        if (seq !== NOTHING) {
            this.playOnceThere(performer, errand, seq, clientTicks);
        }
        times.end = show.now + clientTicks;
        show.at(times.end, () => {
            if (performer.errand === errand) {
                performer.errand = undefined;
                if (seq !== NOTHING && ticks > 0) {
                    performer.client.action = undefined;
                }
                show.playSound(performer, sound, SOUND_RANGE);
                finish();
            }
        });
    }

    /** The client is a moment behind, and many animations would stop them on their way. */
    private playOnceThere(
        performer: Performer,
        errand: Errand,
        seq: number,
        clientTicks: number,
    ): void {
        const { show } = this;
        if (performer.errand !== errand) {
            return;
        }
        if (performer.client.isMoving) {
            show.at(show.now + 1, () =>
                this.playOnceThere(performer, errand, seq, clientTicks - 1),
            );
            return;
        }
        const once = show.world.timing(seq)?.playLength() ?? 0;
        show.play(performer, seq, { clientTicks: Math.max(once, clientTicks) });
    }

    private useFor({ character }: Performer, step: UseStep, name: string): Use {
        const use = useOf(step.action, name, this.heldBy(character.look));
        return {
            ...use,
            seq: step.seq === NOTHING ? use.seq : step.seq,
            ticks: step.ticks || use.ticks,
        };
    }

    private heldBy(look: Look): string | undefined {
        const { cache } = this.show.world;
        return "player" in look ? wornItems(cache, look.player).get(WEAPON_SLOT)?.name : undefined;
    }

    private currentOf(loc: MapLoc): MapLoc | null {
        const changed = this.changed.get(loc.join());
        return changed === undefined ? loc : changed;
    }

    private nameOf([id]: MapLoc): string {
        return this.show.world.cache.locTypes.load(id).name.toLowerCase();
    }
}

/** From near to far. */
function tilesAround({ x, y, plane }: Tile, range: number): Tile[] {
    const offsets = Array.from({ length: 2 * range + 1 }, (_, i) => i - range);
    return offsets
        .flatMap((dx) => offsets.map((dy) => ({ dx, dy })))
        .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy))
        .map(({ dx, dy }) => ({ x: x + dx, y: y + dy, plane }));
}
