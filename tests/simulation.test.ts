import { describe, expect, it } from "vitest";

import type { SeqType } from "../exporter/vendor/rs/config/seqtype/SeqType";
import type { MapLoc } from "../exporter/src/AreaMap";
import { SeqTiming } from "../exporter/src/SeqTiming";
import type { World } from "../exporter/src/stage/Performance";
import { Simulation, type SimulationResult } from "../exporter/src/stage/Simulation";
import { Stage } from "../exporter/src/stage/Stage";
import type { Fighter } from "../exporter/src/stage/combat";
import type {
    Character,
    MapChange,
    Scenario,
    Step,
    StepKind,
    StepOf,
} from "../exporter/src/stage/scenario";
import { terrainOf } from "./terrainOf";

const TICK = 30;
const [IDLE, WALK, SWING, WAVE] = [1, 2, 3, 4];
/** Of a look: an NPC of three by three tiles. */
const GIANT = 7;
const MISSING = -1;
const FIELD = Array.from({ length: 24 }, () => ".".repeat(24));

const MAP = { x: 0, y: 0, size: 24, isFlat: true, removed: [], placed: [] };

function character(id: string, x: number, y: number, changes: Partial<Character> = {}): Character {
    return {
        ...{ id, name: id, x, y, plane: 0, facing: 0, look: { npc: 0 } },
        ...{ hitpoints: 10, level: 1, fightsBack: false, wanders: 0, isOutOfStep: false },
        ...{ medium: "land", stance: {}, attack: SWING, block: MISSING, death: MISSING },
        sounds: { attack: MISSING, hit: MISSING, death: MISSING },
        colors: [],
        ...changes,
    };
}

/** What Jagex calls some of the doors. */
const SCENERY_NAMES: Record<number, string> = {
    300: "fencegate_l",
    301: "fencegate_r",
    302: "openfencegate_l",
    303: "openfencegate_r",
    401: "opencastledoubledoorl",
    403: "opencastledoubledoorr",
};

const DEFAULTS = {
    walk: { x: 0, y: 0, plane: 0, run: false, speed: 0 },
    attack: { target: "", times: 0, run: false, spell: "", damage: [1], projectile: MISSING },
    animate: { seq: WAVE, times: 1, ticks: 0, frame: 0, isFrozen: false },
    use: { action: "Open", objects: [], target: "", run: false, ticks: 0, returns: 0 },
    effect: { effect: 0, height: 0, tile: null },
} as Partial<Record<StepKind, object>>;

function step<K extends StepKind>(kind: K, actor: string, changes: Partial<StepOf<K>> = {}): Step {
    return {
        ...{ kind, actor, start: "next", at: 0, delay: 0, isFree: false },
        ...{ seq: MISSING, maxHit: MISSING },
        ...DEFAULTS[kind],
        ...changes,
    } as unknown as Step;
}

const FIGHTER: Fighter = {
    hitpoints: 10,
    levels: { attack: 1, defence: 1, strength: 1, ranged: 1, magic: 1 },
    bonus: () => 0,
    isNpc: true,
    speed: 4,
    range: 1,
    type: "crush",
    ...{ seq: SWING, block: MISSING, death: MISSING },
    sounds: { attack: MISSING, hit: MISSING, block: MISSING, death: MISSING },
    holdsStaff: false,
};

function timing(id: number): SeqTiming | undefined {
    const seqType = {
        ...{ id, frameIds: [0, 1, 2, 3], frameLengths: [10, 10, 10, 10], frameStep: -1 },
        ...{ forcedPriority: 5, precedenceAnimating: -1, priority: -1 },
        isSkeletalSeq: () => false,
    } as unknown as SeqType;
    return id >= 0 ? new SeqTiming(seqType) : undefined;
}

interface Played extends SimulationResult {
    stage: Stage;
    changes: MapChange[];
    /** Middle of someone in tiles at a client tick. */
    at(id: string, clientTick: number): [x: number, y: number];
}

function play(
    characters: Character[],
    steps: Step[],
    { rows = FIELD, ticks = 1 }: { rows?: string[]; ticks?: number } = {},
): Played {
    const scenario: Scenario = { map: MAP, seed: 1, ticks, music: false, characters, steps };
    const stage = new Stage(MAP);
    const changes: MapChange[] = [];
    const world = {
        stage,
        timing,
        height: () => 0,
        sceneryName: (id: number) => SCENERY_NAMES[id] ?? "",
        terrain: (all: MapChange[]) => {
            changes.splice(0, changes.length, ...all);
            return terrainOf(rows);
        },
        cache: {
            spotAnimTypes: { load: (id: number) => ({ id, sequenceId: WAVE }) },
            locTypes: { load: () => ({ name: "Door", sizeX: 1, sizeY: 1 }) },
        },
        wardrobe: {
            record: () => {},
            dress: (_: Character, look: { npc: number }) => {
                const size = look.npc === GIANT ? 3 : 1;
                const none = { turnLeft: -1, turnRight: -1, walkBack: -1, run: -1 };
                const sides = { walkLeft: -1, walkRight: -1 };
                return {
                    body: { npcId: look.npc, size, height: 200, fighter: FIGHTER },
                    client: {
                        stance: { idle: IDLE, walk: WALK, ...none, ...sides },
                        ...{ size, turnSpeed: 32, isAgile: true },
                    },
                };
            },
        },
    } as unknown as World;
    const result = new Simulation(scenario, world).run();
    const at = (id: string, clientTick: number): [number, number] => {
        const { motion } = stage.recording.actors.get(id)!;
        return [motion.x[clientTick], motion.y[clientTick]];
    };
    return { ...result, stage, changes, at };
}

describe("a walk that ignores the rules", () => {
    it("moves them for the others while it goes on", () => {
        const { routes } = play(
            [character("runner", 0, 0)],
            [step("walk", "runner", { x: 10, isFree: true })],
        );
        const xs = routes.get("runner")!.map(({ x }) => x);
        expect(xs.slice(0, 11)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it("ends where they are when something else comes up", () => {
        const { at, routes, messages, steps } = play(
            [character("runner", 0, 0)],
            [
                step("walk", "runner", { x: 20, isFree: true }),
                step("walk", "runner", { x: 5, y: 4, start: "at", at: 5 }),
            ],
            { ticks: 30 },
        );
        expect(messages).toEqual([]);
        expect(steps[0].end).toBe(5 * TICK);
        // It neither goes on to the first place, nor jumps there later on.
        expect(Math.max(...routes.get("runner")!.map(({ x }) => x))).toBeLessThanOrEqual(6);
        expect(at("runner", 29 * TICK)).toEqual([5.5, 4.5]);
        expect(routes.get("runner")!.at(-1)).toMatchObject({ x: 5, y: 4 });
    });

    it("isn't stopped by someone who attacks", () => {
        const { at } = play(
            [
                character("runner", 0, 0, { fightsBack: true, hitpoints: 100 }),
                character("other", 2, 1),
            ],
            [
                step("walk", "runner", { x: 12, isFree: true }),
                step("attack", "other", { target: "runner", times: 1 }),
            ],
            { ticks: 14 },
        );
        expect(at("runner", 13 * TICK)[0]).toBe(12.5);
    });
});

describe("someone who becomes bigger", () => {
    it("stays on their tile", () => {
        const { at } = play(
            [character("shifter", 4, 4)],
            [step("become", "shifter", { look: { npc: GIANT }, delay: 1 })],
            { ticks: 5 },
        );
        expect(at("shifter", 0)).toEqual([4.5, 4.5]);
        expect(at("shifter", 2 * TICK)).toEqual([5.5, 5.5]);
    });
});

describe("a fight", () => {
    const island = FIELD.map((row, i) => (i === 12 ? "#".repeat(24) : row));

    it("is given up when there is no way to the target", () => {
        const { clientTicks, messages, steps } = play(
            [character("hero", 2, 2), character("target", 2, 20)],
            [step("attack", "hero", { target: "target" }), step("walk", "hero", { x: 4, y: 2 })],
            { rows: island },
        );
        expect(messages).toEqual(["hero can't reach target, and gives up"]);
        expect(clientTicks).toBeLessThan(60 * TICK);
        expect(steps[1].end).not.toBeNull();
    });

    it("lasts until someone is dead", () => {
        const { stage, messages } = play(
            [character("hero", 2, 2), character("target", 6, 2)],
            [step("attack", "hero", { target: "target", damage: [4, 0] })],
        );
        expect(messages).toEqual([]);
        const amounts = stage.recording.hits.at(0);
        expect(amounts).toEqual([]);
        const end = stage.recording.actors.get("target")!.presence;
        expect(end.values.at(-1)).toBe(false);
    });
});

describe("animations", () => {
    const framesOf = ({ stage }: Played, id: string) => {
        const { seqFrame, seqId } = stage.recording.actors.get(id)!.motion;
        return seqId.map((seq, i) => (seq === MISSING ? null : seqFrame[i]));
    };

    it("can start later on", () => {
        const played = play([character("a", 0, 0)], [step("animate", "a", { frame: 2 })]);
        const frames = framesOf(played, "a").filter((frame) => frame !== null);
        expect(new Set(frames)).toEqual(new Set([2, 3]));
        expect(played.steps[0].end).toBe(20);
    });

    it("can hold a frame until they do something else", () => {
        const steps = [
            step("animate", "a", { frame: 1, isFrozen: true }),
            step("walk", "a", { x: 3, start: "at", at: 4 }),
        ];
        const frames = framesOf(play([character("a", 0, 0)], steps), "a");
        expect(frames.slice(0, 4 * TICK).every((frame) => frame === 1)).toBe(true);
        expect(frames[4 * TICK]).toBeNull();
    });

    it("are out of step in a crowd", () => {
        const crowd = [0, 1, 2, 3].map((x) => character(`${x}`, x, 0, { isOutOfStep: true }));
        const { stage } = play(crowd, []);
        const starts = [...stage.recording.actors.values()].map(
            ({ motion }) => motion.poseStart[0],
        );
        expect(new Set(starts).size).toBeGreaterThan(2);
        expect(Math.max(...starts)).toBeLessThanOrEqual(0);
    });
});

it("shows several effects on someone at once", () => {
    const { stage } = play(
        [character("a", 0, 0)],
        [step("effect", "a", { effect: 5 }), step("effect", "a", { effect: 6, start: "with" })],
    );
    const [pose] = stage.recording.actors.get("a")!.poses;
    expect(pose.spotAnimId).toBe(5);
    expect(pose.otherSpotAnims?.map(({ id }) => id)).toEqual([6]);
});

describe("those with nothing to do", () => {
    it("wander near where they are, unless they are told to stay", () => {
        const { routes } = play(
            [character("cow", 10, 10, { wanders: 3 }), character("tree", 0, 0)],
            [],
            { ticks: 200 },
        );
        const tiles = routes.get("cow")!;
        expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBeGreaterThan(5);
        for (const { x, y } of tiles) {
            expect(Math.max(Math.abs(x - 10), Math.abs(y - 10))).toBeLessThanOrEqual(3);
        }
        expect(new Set(routes.get("tree")!.map(({ x }) => x)).size).toBe(1);
    });

    it("stand still while someone talks to them", () => {
        const talk = { action: "Talk-to", target: "man", ticks: 20 };
        const { routes, steps } = play(
            [character("hero", 2, 2), character("man", 6, 2, { wanders: 4 })],
            [step("use", "hero", talk)],
            { ticks: 40 },
        );
        const [start, end] = [Math.ceil(steps[0].end! / TICK) - 18, steps[0].end! / TICK];
        const tiles = routes.get("man")!.slice(start, end);
        expect(new Set(tiles.map(({ x, y }) => `${x},${y}`)).size).toBe(1);
    });
});

describe("doors", () => {
    /** On the west side of tile 10, 10. */
    const DOOR: MapLoc = [100, 0, 0, 10, 10, 0];

    it("open, and close again", () => {
        const { changes, absences, steps, messages } = play(
            [character("hero", 14, 10)],
            [
                step("use", "hero", { objects: [{ loc: DOOR, into: 101 }] }),
                step("use", "hero", { action: "Close", objects: [{ loc: DOOR, into: 101 }] }),
            ],
        );
        const open: MapLoc = [101, 0, 1, 9, 10, 0];
        expect(messages).toEqual([]);
        expect(changes).toEqual([
            { before: DOOR, after: open },
            { before: open, after: DOOR },
        ]);
        expect(absences).toContainEqual({ loc: DOOR, spans: [[steps[0].end, steps[1].end]] });
    });

    it("open away from each other when there are two", () => {
        const south: MapLoc = [200, 0, 0, 10, 9, 0];
        const objects = [
            { loc: DOOR, into: 101 },
            { loc: south, into: 201 },
        ];
        const { changes } = play([character("hero", 10, 10)], [step("use", "hero", { objects })]);
        expect(changes.map(({ after }) => after)).toEqual([
            [101, 0, 1, 9, 10, 0],
            [201, 0, 3, 9, 9, 0],
        ]);
    });

    it("turn on one post when they are a fence gate", () => {
        // As it is on the map of the farm in Lumbridge, where it is open.
        const closed: MapLoc[] = [
            [300, 0, 2, 9, 11, 0],
            [301, 0, 2, 9, 10, 0],
        ];
        const open: MapLoc[] = [
            [302, 0, 1, 10, 11, 0],
            [303, 0, 1, 11, 11, 0],
        ];
        const use = (action: string, from: MapLoc[], to: MapLoc[]) => {
            const objects = from.map((loc, i) => ({ loc, into: to[i][0] }));
            // Whichever half is clicked.
            return [objects, [...objects].reverse()].map((halves) => {
                const steps = [step("use", "hero", { action, objects: halves })];
                const { changes } = play([character("hero", 12, 9)], steps);
                return changes.map(({ after }) => after).sort((a, b) => a![0] - b![0]);
            });
        };
        expect(use("Open", closed, open)).toEqual([open, open]);
        expect(use("Close", open, closed)).toEqual([closed, closed]);
    });

    it("meet again when they were open from the start", () => {
        const objects: { loc: MapLoc; into: number }[] = [
            { loc: [403, 0, 1, 9, 10, 0], into: 402 },
            { loc: [401, 0, 3, 9, 9, 0], into: 400 },
        ];
        const steps = [step("use", "hero", { action: "Close", objects })];
        const { changes } = play([character("hero", 9, 12)], steps);
        expect(changes.map(({ after }) => after)).toEqual([
            [402, 0, 0, 10, 10, 0],
            [400, 0, 0, 10, 9, 0],
        ]);
    });

    it("can go back by themselves", () => {
        const { absences, steps } = play(
            [character("hero", 10, 10)],
            [step("use", "hero", { objects: [{ loc: DOOR, into: 101 }], returns: 5 })],
        );
        const end = steps[0].end!;
        expect(absences[0].spans).toEqual([[end, end + 5 * TICK]]);
    });

    it("stay shut if they can't be reached", () => {
        const rows = FIELD.map((row, i) => (i === 18 ? "#".repeat(24) : row));
        const { changes, messages } = play(
            [character("hero", 2, 2)],
            [step("use", "hero", { objects: [{ loc: DOOR, into: 101 }] })],
            { rows },
        );
        expect(changes).toEqual([]);
        expect(messages).toEqual(["hero can't reach the door"]);
    });
});

describe("work", () => {
    const TREE: MapLoc = [50, 10, 0, 10, 10, 0];
    const chop = { action: "Chop down", objects: [{ loc: TREE, into: 51 }], seq: WAVE };

    it("comes to nothing when they walk away", () => {
        const { changes, steps } = play(
            [character("hero", 8, 10)],
            [step("use", "hero", chop), step("walk", "hero", { x: 2, y: 2, start: "at", at: 5 })],
        );
        expect(changes).toEqual([]);
        expect(steps[0].end).toBe(5 * TICK);
    });

    it("is done next to what it is about, and changes it", () => {
        const { changes, at, steps } = play(
            [character("hero", 5, 10)],
            [step("use", "hero", chop)],
        );
        expect(changes).toEqual([{ before: TREE, after: [51, 10, 0, 10, 10, 0] }]);
        expect(at("hero", steps[0].end!)).toEqual([9.5, 10.5]);
    });

    it("can lead to another floor", () => {
        const ladder = { action: "Climb-up", objects: [{ loc: TREE, into: 50 }] };
        const { routes, changes } = play([character("hero", 9, 10)], [step("use", "hero", ladder)]);
        expect(changes).toEqual([]);
        expect(routes.get("hero")!.at(-1)).toEqual({ x: 9, y: 10, plane: 1 });
    });
});
