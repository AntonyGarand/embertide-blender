import { CLIENT_TICKS_PER_GAME_TICK } from "../units";
import { findPath, findPathWhere, stepTowards } from "./PathFinder";
import type { Performance } from "./Performance";
import type { Errand, Performer, StepTimes, Wander } from "./Performer";
import { type StepOf, type Tile, isSameTile } from "./scenario";

const TICK = CLIENT_TICKS_PER_GAME_TICK;
/** Of the game ticks that someone wanders, those in which they go somewhere else. */
const ONE_IN = 8;
/** Tiles a tick from which on someone looks as if they run. */
const RUN_LOOK = 1.5;
/** Game ticks after which someone gives up on what they can't get to. */
const PATIENCE = 10;

/** How everyone gets to where they go, by the server's ticks. */
export class Travel {
    constructor(private readonly show: Performance) {}

    /** To a tile, or as near as one gets. */
    walk(performer: Performer, step: StepOf<"walk">, times: StepTimes): void {
        this.show.interrupt(performer);
        if (step.isFree) {
            this.glide(performer, step, times);
            return;
        }
        const { x, y, plane, run } = step;
        const { tile, mover } = performer;
        const { tiles, arrives } = findPath(this.show.terrain, tile, { x, y, plane }, mover);
        if (!arrives) {
            this.show.warn(
                `${performer.name} can't get to ${x}, ${y}, and goes as near as they can`,
            );
        }
        if (tiles.length > 0) {
            performer.errand = { kind: "route", tiles, run, times };
            times.end = undefined;
        }
    }

    /** Straight to a tile, through everything. */
    private glide(performer: Performer, step: StepOf<"walk">, times: StepTimes): void {
        const { x, y, plane, speed, run } = step;
        const { tile, client } = performer;
        const goal = { x, y, plane };
        const perTick = speed > 0 ? speed : run ? 2 : 1;
        const tiles = Math.hypot(x - tile.x, y - tile.y);
        const clientTicks = Math.max(1, Math.round((tiles / perTick) * TICK));
        client.glideTo(goal, clientTicks, perTick > RUN_LOOK);
        times.end = this.show.now + clientTicks;
        const errand: Errand = { kind: "glide", times };
        performer.errand = errand;
        this.show.at(times.end, () => {
            if (performer.errand === errand) {
                performer.errand = undefined;
                performer.tile = performer.lastTile = goal;
            }
        });
    }

    /**
     * To any place that will do, near a tile. Calls back a tick after they are there, as
     * that is when it shows; not if something else comes up.
     */
    walkWhere(
        performer: Performer,
        isGoal: (x: number, y: number) => boolean,
        near: Tile,
        run: boolean,
        times: StepTimes,
        arrive: () => void,
    ): boolean {
        const { tile, mover } = performer;
        const path = findPathWhere(this.show.terrain, tile, mover, isGoal, near);
        if (path.arrives) {
            performer.errand = { kind: "route", tiles: path.tiles, run, times, arrive };
            times.end = undefined;
        }
        return path.arrives;
    }

    /** Goes on with what someone is up to, for a game tick. */
    act(performer: Performer, errand: Errand): void {
        const { show } = this;
        switch (errand.kind) {
            case "route":
                if (errand.tiles.length === 0) {
                    performer.errand = undefined;
                    errand.arrive?.();
                    break;
                }
                this.follow(performer, errand.tiles, errand.run);
                if (errand.tiles.length === 0 && !errand.arrive) {
                    performer.errand = undefined;
                    errand.times.end = show.now + TICK;
                }
                break;
            case "glide": {
                performer.lastTile = performer.tile;
                performer.tile = performer.client.tileOn(performer.tile.plane);
                break;
            }
            case "follow": {
                const { target, run, until } = errand;
                if (show.now >= until || !target.isThere) {
                    show.interrupt(performer);
                } else if (performer.distanceTo(target) !== 1) {
                    this.approach(performer, target.lastTile, run);
                }
                break;
            }
            case "meet": {
                const { target, run, times, arrive } = errand;
                if (!target.isThere) {
                    show.interrupt(performer);
                } else if (this.reaches(performer, target, 1)) {
                    performer.errand = undefined;
                    arrive();
                } else {
                    errand.stuck = this.chase(performer, target, 1, run) ? 0 : errand.stuck + 1;
                    if (errand.stuck >= PATIENCE) {
                        show.warn(`${performer.name} can't reach ${target.name}`);
                        show.interrupt(performer);
                        times.end = show.now;
                    }
                }
                break;
            }
            case "wander":
                if (show.now >= errand.until) {
                    performer.errand = undefined;
                } else {
                    this.wander(performer, errand);
                }
                break;
            case "work":
                break;
        }
    }

    /** What someone does who was told nothing else, if they are of the kind that does. */
    roam(performer: Performer): void {
        const { client, character, tile, busyUntil } = performer;
        if (character.wanders === 0 || client.target || this.show.now < busyUntil) {
            return;
        }
        if (!client.action) {
            performer.roaming ??= {
                kind: "wander",
                home: tile,
                radius: character.wanders,
                until: Infinity,
            };
            this.wander(performer, performer.roaming);
        }
    }

    private wander(performer: Performer, errand: Wander): void {
        const { random } = this.show;
        if (errand.goal && isSameTile(errand.goal, performer.tile)) {
            errand.goal = undefined;
        }
        if (!errand.goal && random() * ONE_IN < 1) {
            const { home, radius } = errand;
            const offset = () => Math.floor(random() * (2 * radius + 1)) - radius;
            errand.goal = { ...home, x: home.x + offset(), y: home.y + offset() };
        }
        if (errand.goal && !this.stepOver(performer, errand.goal)) {
            errand.goal = undefined;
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
        const { tile, mover, isNpc } = performer;
        if (isNpc) {
            this.stepOver(performer, goal);
        } else {
            this.follow(performer, findPath(this.show.terrain, tile, goal, mover).tiles, run);
        }
    }

    /** Whether there was a way to go. */
    private stepOver(performer: Performer, goal: Tile): boolean {
        const { tile, mover } = performer;
        const others = [...this.show.performers.values()].filter(
            (other) => other !== performer && other.isThere && other.isNpc,
        );
        const next = stepTowards(this.show.terrain, tile, goal, mover, (x, y) =>
            others.some((other) => other.covers(x, y)),
        );
        if (next) {
            performer.moveTo(next, false);
        }
        return next !== undefined;
    }

    /** Whether someone is near enough to do something to another, with nothing in between. */
    reaches(performer: Performer, target: Performer, range: number, from?: Tile): boolean {
        const { terrain } = this.show;
        const distance = performer.distanceTo(target, from);
        if (distance === 0 || distance > range || performer.tile.plane !== target.tile.plane) {
            return false;
        }
        const [dx, dy] = performer.gapTo(target, from);
        const near = performer.nearestTile(target, from);
        if (range === 1) {
            // Not across corners, nor through walls.
            return (dx === 0 || dy === 0) && !terrain.hasWall(near, dx, dy);
        }
        return terrain.sees(near, { ...near, x: near.x + dx, y: near.y + dy });
    }

    /** Goes to where someone is in reach; whether that got them any nearer. */
    chase(performer: Performer, target: Performer, range: number, run: boolean): boolean {
        const { tile, mover, isNpc } = performer;
        if (isNpc && performer.distanceTo(target) > 0) {
            return this.stepOver(performer, target.tile);
        }
        const isGoal = (x: number, y: number) =>
            this.reaches(performer, target, range, { x, y, plane: tile.plane });
        const { tiles } = findPathWhere(this.show.terrain, tile, mover, isGoal, target.tile);
        this.follow(performer, tiles, run);
        return !isSameTile(performer.tile, tile);
    }
}
