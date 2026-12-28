/**
 * Exports a recording like the add-on does, and writes next to it where the
 * game's own code puts the vertices: of every rig in its animations, and of
 * everything there is at some moments of the recording.
 */
import fs from "fs";

import { Model } from "../../exporter/vendor/rs/model/Model";
import { toBlenderVertices } from "../../exporter/src/MeshStore";
import { Mover } from "../../exporter/src/Mover";
import { RigStore } from "../../exporter/src/RigStore";
import type { SeqTiming } from "../../exporter/src/SeqTiming";
import { exportRecording } from "../../exporter/src/exportRecording";
import type { GameCache } from "../../exporter/src/gameCache";
import { npcSource } from "../../exporter/src/models";

const POSES_PER_ANIMATION = 4;
const MOMENTS_PER_AREA = 12;
/** Few recordings have the newer kind of animation, so some are added. */
const EXTRA_SKELETAL_NPCS = 6;

interface Played {
    rig: number;
    seqId: number;
    frame: number;
}

class Watched {
    readonly places: number[][] = [];
    readonly played = new Map<number, Played>();
    readonly loops: { rig: number; seqId: number; start: number; end: number }[] = [];
    readonly shown: [number, number][] = [];
}

const watched = new Map<Mover, Watched>();
/** In the order the add-on gets them. */
const written: Mover[] = [];
let rigs!: RigStore;

const watch = (mover: Mover): Watched => {
    let entry = watched.get(mover);
    if (!entry) {
        watched.set(mover, (entry = new Watched()));
    }
    return entry;
};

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

spy(Mover, "moveTo", (mover, ...key: number[]) => watch(mover).places.push(key));
spy(Mover, "play", (mover, tick, rig, seqId, frame, timing?: SeqTiming) =>
    watch(mover).played.set(tick, { rig, seqId: timing ? seqId : -1, frame }),
);
spy(Mover, "loop", (mover, rig, seqId, start, end) =>
    watch(mover).loops.push({ rig, seqId, start, end }),
);
spy(Mover, "show", (mover, start, end = start + 1) => watch(mover).shown.push([start, end]));
spy(Mover, "write", (mover) => written.push(mover));
spy(RigStore, "write", (store) => {
    rigs = store;
    const cache: GameCache = store["cache"];
    let added = 0;
    for (let id = 0; id < cache.npcTypes.getCount() && added < EXTRA_SKELETAL_NPCS; id += 7) {
        const { idleSeqId } = cache.npcTypes.load(id);
        if (store.timing(idleSeqId) && cache.seqTypes.load(idleSeqId).isSkeletalSeq()) {
            const source = npcSource(cache, id);
            if (source && store.use(source, idleSeqId) !== undefined) {
                added++;
            }
        }
    }
});

/** Before the rig's scale. */
function posed(rig: number, seqId: number, frame: number): Float32Array {
    const cache: GameCache = rigs["cache"];
    const { model } = rigs["rigs"][rig];
    const copy = Model.copyAnimated(model, false, false);
    if (seqId !== -1) {
        const seqType = cache.seqTypes.load(seqId);
        if (seqType.isSkeletalSeq()) {
            const seq = cache.skeletalSeqs?.load(seqType.skeletalId);
            if (seq) {
                copy.animateSkeletal(seq, frame);
            }
        } else {
            const seqFrame = cache.seqFrames.load(seqType.frameIds[frame]);
            if (seqFrame) {
                copy.animate(seqFrame, undefined, seqType.op14);
            }
        }
    }
    return toBlenderVertices(copy);
}

function placed(vertices: Float32Array, scale: number[], place: number[]): Float32Array {
    const [, x, y, z, yaw = 0, pitch = 0] = place;
    const [cosYaw, sinYaw, cosPitch, sinPitch] = [
        Math.cos(yaw),
        Math.sin(yaw),
        Math.cos(pitch),
        Math.sin(pitch),
    ];
    const result = new Float32Array(vertices.length);
    for (let i = 0; i < vertices.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => vertices[i + k] * scale[k]);
        const forward = b * cosPitch - c * sinPitch;
        result[i] = x + a * cosYaw - forward * sinYaw;
        result[i + 1] = y + a * sinYaw + forward * cosYaw;
        result[i + 2] = z + b * sinPitch + c * cosPitch;
    }
    return result;
}

function shownAt(mover: Mover, tick: number): Float32Array | null {
    const { places, played, loops, shown } = watch(mover);
    if (!shown.some(([start, end]) => start <= tick && tick < end)) {
        return null;
    }
    const place = places.findLast(([at]) => at <= tick) ?? places[0];
    const loop = loops.find(({ start, end }) => start <= tick && tick < end);
    const timing = loop && rigs.timing(loop.seqId)!;
    const now =
        played.get(tick) ??
        (loop && { ...loop, frame: timing!.frameAt((tick - loop.start) % timing!.length) });
    if (!now) {
        // Without a rig: the add-on test looks at its place only.
        return Float32Array.from(place.slice(1, 4));
    }
    const scale = rigs["rigs"][now.rig].source.scale ?? [1, 1, 1];
    return placed(posed(now.rig, now.seqId, now.frame), scale, place);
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

let first = 0;
const moments = scene.areas.flatMap((area, a) => {
    const movers = written.slice(first, (first += area.movers.length));
    const length = area.lastTick - area.firstTick;
    return Array.from({ length: MOMENTS_PER_AREA }, (_, i) => {
        const tick = area.firstTick + Math.round((length * i) / (MOMENTS_PER_AREA - 1));
        const things = movers.map((mover) => {
            const vertices = shownAt(mover, tick);
            return vertices && [...vertices];
        });
        return { area: a, tick, things };
    });
});
const skeletal = poses.filter(
    ({ seqId }) => seqId !== -1 && rigs["cache"].seqTypes.load(seqId).isSkeletalSeq(),
).length;
process.stdout.write(`${poses.length} poses of rigs, ${skeletal} of them skeletal\n`);
fs.writeFileSync(`${output}.truth.json`, JSON.stringify({ poses, moments }));
