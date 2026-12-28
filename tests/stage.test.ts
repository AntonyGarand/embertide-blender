import { describe, expect, it } from "vitest";

import { SeqTiming } from "../exporter/src/SeqTiming";
import { ClientActor } from "../exporter/src/stage/ClientActor";
import { findPath, stepTowards } from "../exporter/src/stage/PathFinder";
import { Terrain } from "../exporter/src/stage/Terrain";
import { type Attack, type Fighter, hitDelay, rollDamage } from "../exporter/src/stage/combat";
import { FLIGHTS } from "../exporter/src/stage/weapons";

const OBJECT = 0x100;
const WALL_EAST = 8;
const WALL_WEST = 128;
const WATER = 1;

/** A map of text, with its north at the top: `#` is in the way, `~` is water, `|` has a wall to its east. */
function terrainOf(rows: string[]): Terrain {
    const at = (x: number, y: number) => rows[rows.length - 1 - y]?.[x];
    return new Terrain(
        { x: 0, y: 0 },
        {
            size: rows.length,
            flags: (x, y) =>
                (at(x, y) === "#" ? OBJECT : 0) |
                (at(x, y) === "|" ? WALL_EAST : 0) |
                (at(x - 1, y) === "|" ? WALL_WEST : 0),
            texture: (x, y) => (at(x, y) === "~" ? WATER : -1),
        },
    );
}

const tile = (x: number, y: number) => ({ x, y, plane: 0 });
const LAND = { size: 1, medium: "land" } as const;
const BOAT = { size: 1, medium: "water" } as const;
const GHOST = { size: 1, medium: "ghost" } as const;

describe("paths", () => {
    const walled = terrainOf([".....", "..#..", "..#..", "..#..", "..#.."]);

    it("go around what is in the way, without cutting corners", () => {
        const { tiles, arrives } = findPath(walled, tile(0, 0), tile(4, 0), LAND);
        expect(arrives).toBe(true);
        expect(tiles.at(-1)).toEqual(tile(4, 0));
        expect(tiles).toContainEqual(tile(2, 4));
        // Up to the last row, over the top, and down again.
        expect(tiles.length).toBe(10);
    });

    it("go through everything for a ghost", () => {
        expect(findPath(walled, tile(0, 0), tile(4, 0), GHOST).tiles.length).toBe(4);
    });

    it("stop at walls", () => {
        const terrain = terrainOf(["|..", "|..", "|.."]);
        expect(terrain.canStep(tile(0, 1), 1, 0)).toBe(false);
        expect(terrain.canStep(tile(1, 1), -1, 0)).toBe(false);
        expect(terrain.canStep(tile(0, 1), 0, 1)).toBe(true);
        expect(findPath(terrain, tile(0, 0), tile(2, 0), LAND).arrives).toBe(false);
    });

    it("end near what can't be reached", () => {
        const island = terrainOf([".....", ".###.", ".#.#.", ".###.", "....."]);
        const { tiles, arrives } = findPath(island, tile(0, 0), tile(2, 2), LAND);
        expect(arrives).toBe(false);
        expect(tiles.length).toBeGreaterThan(0);
    });

    it("keep large ones out of small gaps", () => {
        const gap = terrainOf(["#.###", ".....", ".....", ".....", "....."]);
        expect(gap.canStep(tile(1, 3), 0, 1)).toBe(true);
        expect(gap.canStep(tile(1, 2), 0, 1, 2)).toBe(false);
    });

    it("keep boats on the water, and others off it", () => {
        const shore = terrainOf(["~~.", "~~.", "~~."]);
        expect(findPath(shore, tile(0, 0), tile(1, 2), BOAT).arrives).toBe(true);
        expect(findPath(shore, tile(0, 0), tile(2, 0), BOAT).arrives).toBe(false);
        expect(findPath(shore, tile(2, 0), tile(1, 0), LAND).arrives).toBe(false);
    });

    it("are something NPCs don't look for", () => {
        const nobody = () => false;
        expect(stepTowards(walled, tile(1, 1), tile(4, 1), LAND, nobody)).toBeUndefined();
        expect(stepTowards(walled, tile(0, 0), tile(1, 3), LAND, nobody)).toEqual(tile(1, 1));
    });
});

describe("someone in the client", () => {
    const [IDLE, WALK, RUN] = [1, 2, 3];
    const stance = { idle: IDLE, walk: WALK, run: RUN };
    const none = { turnLeft: -1, turnRight: -1, walkBack: WALK, walkLeft: WALK, walkRight: WALK };
    const look = { stance: { ...stance, ...none }, size: 1, turnSpeed: 32, isAgile: true };
    const NORTH = 1024;

    const ticksTo = (actor: ClientActor, y: number) => {
        let ticks = 0;
        for (; actor.y < y && ticks < 1000; ticks++) {
            actor.update();
        }
        return ticks;
    };

    it.each([
        { run: false, pose: WALK, tiles: 1, ticks: 32 },
        { run: true, pose: RUN, tiles: 2, ticks: 32 },
    ])("goes $tiles tiles in about a game tick, run: $run", ({ run, pose, tiles, ticks }) => {
        const actor = new ClientActor(look, tile(0, 0), NORTH);
        actor.stepTo(tile(0, tiles), run);
        actor.update();
        expect(actor.pose).toBe(pose);
        expect(ticksTo(actor, 64 + tiles * 128) + 1).toBe(ticks);
        actor.update();
        expect(actor.pose).toBe(IDLE);
    });

    it("turns the short way", () => {
        const actor = new ClientActor(look, tile(0, 0), 100);
        actor.turnTo(1948);
        actor.update();
        expect(actor.orientation).toBe(68);
        for (let i = 0; i < 20; i++) {
            actor.update();
        }
        expect(actor.orientation).toBe(1948);
    });
});

describe("fights", () => {
    const fighter = (level: number): Fighter => ({
        hitpoints: 10,
        levels: { attack: level, defence: level, strength: level, ranged: level, magic: level },
        bonus: () => 0,
        isNpc: false,
        speed: 4,
        range: 1,
        type: "slash",
        ...{ seq: -1, block: -1, death: -1 },
        sounds: { attack: -1, hit: -1, block: -1, death: -1 },
        holdsStaff: false,
    });
    const attack = (type: Attack["type"], flight = FLIGHTS.arrow): Attack => ({
        ...{ type, range: 1, speed: 4, seq: -1, cast: -1, impact: -1, impactHeight: 0 },
        ...{ maxHit: 20, sound: -1, hitSound: -1 },
        projectile: { effect: 0, flight },
    });

    it("have hits that take longer from farther away", () => {
        const player = (type: Attack["type"], tiles: number) =>
            hitDelay(attack(type), tiles, false);
        expect(player("slash", 1)).toBe(1);
        expect([1, 5, 10].map((tiles) => player("magic", tiles))).toEqual([2, 4, 5]);
        expect([1, 3, 9].map((tiles) => player("ranged", tiles))).toEqual([2, 3, 4]);
        expect(hitDelay(attack("slash"), 1, true)).toBe(0);
    });

    it("favour the better fighter", () => {
        const averageOf = (level: number, other: number) => {
            let [seed, total] = [1, 0];
            const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
            for (let i = 0; i < 2000; i++) {
                total += rollDamage(attack("slash"), fighter(level), fighter(other), random);
            }
            return total / 2000;
        };
        expect(averageOf(99, 1)).toBeGreaterThan(8);
        expect(averageOf(1, 99)).toBeLessThan(2);
        expect(averageOf(50, 50)).toBeCloseTo(5, 0);
    });
});

it("cuts off the last frame of a death, which would last for minutes", () => {
    const timing: SeqTiming = Object.create(SeqTiming.prototype, {
        length: { value: 20027 },
        loopStart: { value: 0 },
        frameCount: { value: 3 },
        starts: { value: [0, 10, 27] },
    });
    expect(timing.playLength()).toBe(28);
});
