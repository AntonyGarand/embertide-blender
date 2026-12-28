/**
 * Exports a recording like the add-on does, and writes next to it where the game's own
 * code puts the vertices: of every rig in its animations, and of everything there is at
 * some moments of the recording.
 */
import fs from "fs";

import { Model } from "../../exporter/vendor/rs/model/Model";
import { drawnFaces, toBlenderVertices } from "../../exporter/src/MeshStore";
import { Mover, Placement } from "../../exporter/src/Mover";
import { RigStore } from "../../exporter/src/RigStore";
import { LayeredTiming, type Timing } from "../../exporter/src/SeqTiming";
import { StillObjects, StillThing } from "../../exporter/src/StillObjects";
import { exportRecording } from "../../exporter/src/exportRecording";
import type { GameCache } from "../../exporter/src/gameCache";
import { npcSource } from "../../exporter/src/models";

const POSES_PER_ANIMATION = 4;
const MOMENTS_PER_AREA = 12;
/** Few recordings have the newer kind of animation, so some are added. */
const EXTRA_SKELETAL_NPCS = 6;

interface Shown {
    at: Placement;
    rig: number;
    seqId: number;
    frame: number;
}

interface Loop {
    start: number;
    end: number;
    at: Placement;
    rig: number;
    timing: Timing;
}

/** What a mover was told to show. */
class Watched {
    readonly ticks = new Map<number, Shown>();
    readonly loops: Loop[] = [];

    at(tick: number): Shown | undefined {
        const shown = this.ticks.get(tick);
        const loop = this.loops.find(({ start, end }) => start <= tick && tick < end);
        if (shown || !loop) {
            return shown;
        }
        const { start, at, rig, timing } = loop;
        const frame = timing.frameAt((tick - start) % timing.length);
        return { at, rig, seqId: timing.id, frame };
    }
}

interface StillEntry {
    thing: StillThing;
    /** Undefined if it is always there. */
    spans?: [start: number, end: number][];
}

const watched = new Map<Mover, Watched>();
/** In the order the add-on gets them. */
const movers: Mover[] = [];
/** Of each area, by the keys of its exporter. */
const still = new Map<StillObjects, Map<string, StillEntry>>();
let rigs!: RigStore;

function getOrAdd<K, V>(map: Map<K, V>, key: K, create: () => V): V {
    let value = map.get(key);
    if (value === undefined) {
        map.set(key, (value = create()));
    }
    return value;
}

const watch = (mover: Mover) => getOrAdd(watched, mover, () => new Watched());
const entriesOf = (objects: StillObjects) =>
    getOrAdd(still, objects, () => new Map<string, StillEntry>());

/** Runs `before` ahead of a method, whatever calls it. */
function spy<T extends object, K extends keyof T>(
    type: { prototype: T },
    method: K,
    before: (self: T, ...args: any[]) => void,
): void {
    const original = type.prototype[method] as (...args: unknown[]) => unknown;
    type.prototype[method] = function (this: T, ...args: unknown[]) {
        before(this, ...args);
        return original.apply(this, args);
    } as T[K];
}

spy(Mover, "show", (mover, tick, at, rig, frame, timing?: Timing) =>
    watch(mover).ticks.set(tick, { at, rig, seqId: timing?.id ?? -1, frame }),
);
spy(Mover, "loop", (mover, start, end, at, rig, timing) =>
    watch(mover).loops.push({ start, end, at, rig, timing }),
);
spy(Mover, "write", (mover) => movers.push(mover));
spy(StillObjects, "add", (objects, thing) => {
    const entries = entriesOf(objects);
    entries.set(`always:${entries.size}`, { thing });
});
spy(StillObjects, "show", (objects, key, start, end, describe) =>
    getOrAdd(entriesOf(objects), key, () => ({ thing: describe(), spans: [] })).spans!.push([
        start,
        end,
    ]),
);
spy(RigStore, "write", (store) => {
    rigs = store;
    addSkeletalRigs(store);
});

function addSkeletalRigs(store: RigStore): void {
    const cache: GameCache = store["cache"];
    let added = 0;
    for (let id = 0; id < cache.npcTypes.getCount() && added < EXTRA_SKELETAL_NPCS; id += 7) {
        const { idleSeqId } = cache.npcTypes.load(id);
        if (store.timing(idleSeqId)?.seqType.isSkeletalSeq()) {
            const source = npcSource(cache, id);
            if (source && store.use(source, idleSeqId) !== undefined) {
                added++;
            }
        }
    }
}

/** The steps of an action that aren't in its masks, and then those of the movement that are. */
function animateLayered(
    cache: GameCache,
    model: Model,
    { action, movement, frames }: LayeredTiming,
    frame: number,
): void {
    const isLeft = new Array<boolean>(256).fill(false);
    action.masks!.filter((group) => group < 256).forEach((group) => (isLeft[group] = true));
    [action, movement].forEach((seqType, layer) => {
        const seqFrame = cache.seqFrames.load(seqType.frameIds[frames[frame][layer]])!;
        Model.animateOriginX = Model.animateOriginY = Model.animateOriginZ = 0;
        model.transformInterpolated(
            ...([seqFrame.base, seqFrame, undefined, isLeft, layer === 1, false, 0xffff] as const),
        );
    });
}

/** Vertices of a rig in a frame of an animation, before the rig's scale. */
function posed(rig: number, seqId: number, frame: number): Float32Array {
    const cache: GameCache = rigs["cache"];
    const model = Model.copyAnimated(rigs["rigs"][rig].model, false, false);
    const layered = rigs["rigs"][rig].layered.find(({ id }) => id === seqId);
    if (layered) {
        animateLayered(cache, model, layered, frame);
        return toBlenderVertices(model);
    }
    const seqType = seqId === -1 ? undefined : cache.seqTypes.load(seqId);
    if (seqType?.isSkeletalSeq()) {
        const seq = cache.skeletalSeqs?.load(seqType.skeletalId);
        if (seq) {
            model.animateSkeletal(seq, frame);
        }
    } else if (seqType) {
        const seqFrame = cache.seqFrames.load(seqType.frameIds[frame]);
        if (seqFrame) {
            model.animate(seqFrame, undefined, seqType.op14);
        }
    }
    return toBlenderVertices(model);
}

function placed({ at, rig, seqId, frame }: Shown): number[] {
    const { x, y, z, yaw = 0, pitch = 0 } = at;
    const [cosYaw, sinYaw] = [Math.cos(yaw), Math.sin(yaw)];
    const [cosPitch, sinPitch] = [Math.cos(pitch), Math.sin(pitch)];
    const scale = rigs["rigs"][rig].source.scale ?? [1, 1, 1];
    const vertices = posed(rig, seqId, frame);
    const result: number[] = [];
    for (let i = 0; i < vertices.length; i += 3) {
        const [a, b, c] = scale.map((factor, k) => vertices[i + k] * factor);
        const forward = b * cosPitch - c * sinPitch;
        result.push(
            x + a * cosYaw - forward * sinYaw,
            y + a * sinYaw + forward * cosYaw,
            z + b * sinPitch + c * cosPitch,
        );
    }
    return result;
}

/** How many vertices the still objects of a collection have together, and where on average. */
function stillAt(entries: Iterable<StillEntry>, tick: number): Record<string, number[]> {
    const sums: Record<string, number[]> = {};
    for (const { thing, spans } of entries) {
        const isThere = !spans || spans.some(([start, end]) => start <= tick && tick < end);
        if (!isThere || !thing.model || drawnFaces(thing.model).length === 0) {
            continue;
        }
        const vertices = toBlenderVertices(thing.model);
        const sum = (sums[thing.collection] ??= [0, 0, 0, 0]);
        sum[0] += vertices.length / 3;
        vertices.forEach((value, i) => (sum[1 + (i % 3)] += value + thing.location[i % 3]));
    }
    for (const sum of Object.values(sums)) {
        [1, 2, 3].forEach((i) => (sum[i] /= sum[0]));
    }
    return sums;
}

const [recording, cache, output] = process.argv.slice(2);
console.log = console.info = console.warn = () => {};
const scene = await exportRecording({ recording, cache, output });

const poses = scene.rigs.flatMap((rig, r) =>
    rig.actions.flatMap(({ seqId, starts }) => {
        const step = Math.max(1, Math.ceil(starts.length / POSES_PER_ANIMATION));
        return starts.flatMap((start, frame) =>
            frame % step === 0
                ? [{ rig: r, seqId, tick: start, vertices: [...posed(r, seqId, frame)] }]
                : [],
        );
    }),
);

const stillOfAreas = [...still.values()];
let firstMover = 0;
const moments = scene.areas.flatMap((area, a) => {
    const ofArea = movers.slice(firstMover, (firstMover += area.movers.length));
    const length = area.lastTick - area.firstTick;
    return Array.from({ length: MOMENTS_PER_AREA }, (_, i) => {
        const tick = area.firstTick + Math.round((length * i) / (MOMENTS_PER_AREA - 1));
        return {
            area: a,
            tick,
            movers: ofArea.map((mover) => {
                const shown = watch(mover).at(tick);
                return shown ? placed(shown) : null;
            }),
            still: stillAt(stillOfAreas[a].values(), tick),
        };
    });
});

const skeletal = poses.filter(({ seqId }) => rigs.timing(seqId)?.seqType.isSkeletalSeq()).length;
const layered = poses.filter(({ seqId }) => seqId < -1).length;
process.stdout.write(
    `${poses.length} poses of rigs, ${skeletal} of them skeletal and ${layered} layered\n`,
);
fs.writeFileSync(`${output}.truth.json`, JSON.stringify({ poses, moments }));
