import type { SeqType } from "../vendor/rs/config/seqtype/SeqType";
import type { Model } from "../vendor/rs/model/Model";
import type { SeqFrame } from "../vendor/rs/model/seq/SeqFrame";
import { SeqTransformType } from "../vendor/rs/model/seq/SeqTransformType";
import type { SkeletalSeq } from "../vendor/rs/model/skeletal/SkeletalSeq";
import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import { LayeredTiming, SeqTiming, type Timing } from "./SeqTiming";
import { STILL } from "./StripTrack";
import {
    Affine,
    boneWeights,
    classicBones,
    identity,
    isSkewed,
    rotationAndScale,
    skeletalBones,
    splitSkew,
    toBlenderAxes,
} from "./bones";
import type { GameCache } from "./gameCache";
import { type ColorChanges, MeshStore, drawnFaces } from "./MeshStore";
import { layerFrames } from "./layers";
import { UNITS_PER_TILE } from "./units";

/** Location, rotation (w, x, y, z) and scale. */
const CHANNELS = 10;

export interface RigSource {
    /** Tells apart models; the same key always gives the same one. */
    key: string;
    name: string;
    /** The model before any animation, and before `scale`. */
    build: () => Model | undefined;
    /** Stretch of the whole posed model, in Blender's axes. */
    scale?: [number, number, number];
    /** Colours of the model that are replaced. */
    colors?: ColorChanges;
}

export interface RigData {
    name: string;
    mesh: number;
    scale: [number, number, number];
    bones: BoneData[];
    actions: ActionData[];
    /** Pose x bone x channel, of every bone, or of the parent of a skewed one. */
    poses: ArrayRef | null;
    /** The same for the child of a skewed bone; null if there is none. */
    childPoses: ArrayRef | null;
    fades: { faces: ArrayRef; amounts: ArrayRef }[];
}

interface BoneData {
    id: number;
    center: number[];
    vertices: ArrayRef;
    weights: ArrayRef;
    skewed: boolean;
}

interface ActionData {
    /** What strips call it: the animation, or a number under 0. */
    seqId: number;
    name: string;
    /** Tick each pose starts at. */
    starts: number[];
    length: number;
    firstPose: number;
}

interface Rig {
    source: RigSource;
    model: Model;
    mesh: number;
    skeletal: boolean;
    seqIds: Set<number>;
    layered: LayeredTiming[];
}

interface Pose {
    bones: (Affine | undefined)[];
    /** How much groups of faces turn invisible, 0 to 1. */
    fades: Map<number, number>;
}

/** Models that move, each with every animation it was seen playing. */
export class RigStore {
    private readonly rigs: Rig[] = [];
    private readonly ids = new Map<string, number>();
    private readonly timings = new Map<number, SeqTiming | undefined>();
    private lastLayeredId = STILL;

    constructor(
        private readonly cache: GameCache,
        private readonly meshes: MeshStore,
        private readonly out: BinaryWriter,
    ) {}

    /** Timing of an animation, or undefined if there is nothing to play. */
    timing(seqId: number): SeqTiming | undefined {
        if (seqId < 0) {
            return undefined;
        }
        if (!this.timings.has(seqId)) {
            const seqType = this.cache.seqTypes.load(seqId);
            const timing = seqType && new SeqTiming(seqType);
            this.timings.set(seqId, timing?.frameCount ? timing : undefined);
        }
        return this.timings.get(seqId);
    }

    /** Id of the rig for a model playing an animation; undefined if it has no model. */
    use(source: RigSource, seqId: number): number | undefined {
        const animated = this.timing(seqId) !== undefined;
        // The two kinds of animation divide a model into different bones.
        const skeletal = animated && this.cache.seqTypes.load(seqId).isSkeletalSeq();
        const key = skeletal ? `${source.key}/skeletal` : source.key;
        let id = this.ids.get(key);
        if (id === undefined) {
            id = this.create(source, skeletal);
            this.ids.set(key, id);
        }
        if (id === -1) {
            return undefined;
        }
        this.rigs[id].seqIds.add(animated ? seqId : STILL);
        return id;
    }

    /** Starts an animation over another on a rig. */
    layer(rig: number, action: SeqType, movement: SeqType): LayeredTiming {
        const timing = new LayeredTiming(--this.lastLayeredId, action, movement);
        this.rigs[rig].layered.push(timing);
        return timing;
    }

    private create(source: RigSource, skeletal: boolean): number {
        let model: Model | undefined;
        try {
            model = source.build();
        } catch (e) {
            // Recordings can be from a newer game than the cache.
            console.error(`Skipped ${source.name}: ${(e as Error).message}`);
        }
        const mesh = model
            ? this.meshes.add(source.name, [{ source: model }], {
                  keepInvisible: true,
                  colors: source.colors,
              })
            : -1;
        if (!model || mesh === -1) {
            return -1;
        }
        const rig = { source, model, mesh, skeletal, seqIds: new Set<number>(), layered: [] };
        return this.rigs.push(rig) - 1;
    }

    write(): RigData[] {
        return this.rigs.map((rig) => this.writeRig(rig));
    }

    private writeRig({ source, model, mesh, skeletal, seqIds, layered }: Rig): RigData {
        const poses: Pose[] = [];
        const timings = [...[...seqIds].map((seqId) => this.timing(seqId)), ...layered];
        const actions = timings.map((timing): ActionData => {
            const firstPose = poses.length;
            if (!timing) {
                poses.push({ bones: [], fades: new Map() });
                return { seqId: STILL, name: "Still", starts: [0], length: 1, firstPose };
            }
            const { id, starts, length } = timing;
            starts.forEach((_, frame) => poses.push(this.pose(model, timing, frame)));
            return { seqId: id, name: nameOf(timing), starts, length, firstPose };
        });

        // What only stands still has no use for bones.
        const isPosed = timings.some((timing) => timing !== undefined);
        const weights = isPosed ? [...boneWeights(model, skeletal)] : [];
        const transforms = poses.map(({ bones }) =>
            weights.map(([id]) => toBlenderAxes(bones[id] ?? identity())),
        );
        const bones = weights.map(([id, { vertices, weights }], i): BoneData => ({
            id,
            center: getCenter(model, vertices, weights),
            vertices: this.out.ints(vertices),
            weights: this.out.floats(weights),
            skewed: transforms.some((pose) => isSkewed(pose[i])),
        }));

        const channels = new Float32Array(poses.length * bones.length * CHANNELS);
        const childChannels = new Float32Array(channels.length);
        transforms.forEach((pose, p) =>
            pose.forEach((transform, b) => {
                const offset = (p * bones.length + b) * CHANNELS;
                const { center, skewed } = bones[b];
                const split = skewed ? splitSkew(transform) : undefined;
                writeChannels(
                    channels,
                    offset,
                    split?.parent ?? transform,
                    moved(transform, center),
                );
                writeChannels(childChannels, offset, split?.child ?? identity(), [0, 0, 0]);
            }),
        );

        return {
            name: source.name,
            mesh,
            scale: source.scale ?? [1, 1, 1],
            bones,
            actions,
            poses: bones.length > 0 ? this.out.floats(channels) : null,
            childPoses: bones.some((bone) => bone.skewed) ? this.out.floats(childChannels) : null,
            fades: this.writeFades(model, poses),
        };
    }

    private pose(model: Model, timing: Timing, frame: number): Pose {
        if (timing instanceof LayeredTiming) {
            const [action, movement] = timing.frames[frame];
            return this.layeredPose(model, timing, action, movement);
        }
        const { seqType } = timing as SeqTiming;
        if (seqType.isSkeletalSeq()) {
            const seq = this.cache.skeletalSeqs?.load(seqType.skeletalId);
            return seq
                ? { bones: skeletalBones(seq, frame), fades: skeletalFades(seq, frame) }
                : { bones: [], fades: new Map() };
        }
        const seqFrame = this.cache.seqFrames.load(seqType.frameIds[frame]);
        return classicPose(model, seqFrame ? [seqFrame] : []);
    }

    private layeredPose(
        model: Model,
        { action, movement }: LayeredTiming,
        actionFrame: number,
        movementFrame: number,
    ): Pose {
        const { seqFrames } = this.cache;
        const over = seqFrames.load(action.frameIds[actionFrame]);
        const under = seqFrames.load(movement.frameIds[movementFrame]);
        const frames = over && under ? layerFrames(over, under, action.masks ?? []) : [over, under];
        return classicPose(
            model,
            frames.filter((seqFrame) => seqFrame !== undefined),
        );
    }

    /** Groups of faces that always fade alike are written as one. */
    private writeFades(model: Model, poses: Pose[]): RigData["fades"] {
        const labels = new Set(poses.flatMap(({ fades }) => [...fades.keys()]));
        const alike = new Map<string, { amounts: number[]; faces: Set<number> }>();
        for (const label of labels) {
            const faces = (model.faceLabels?.[label] ?? []) as Iterable<number>;
            const amounts = poses.map(({ fades }) => fades.get(label) ?? 0);
            if (amounts.every((amount) => amount === 0)) {
                continue;
            }
            const key = amounts.join();
            const group = alike.get(key) ?? { amounts, faces: new Set() };
            for (const face of faces) {
                // Textured faces don't fade.
                if ((model.faceTextures?.[face] ?? -1) === -1) {
                    group.faces.add(face);
                }
            }
            alike.set(key, group);
        }
        const sourceFaces = drawnFaces(model, { keepInvisible: true });
        return [...alike.values()]
            .map(({ amounts, faces }) => ({
                amounts,
                faces: sourceFaces.flatMap((face, i) => (faces.has(face) ? [i] : [])),
            }))
            .filter(({ faces }) => faces.length > 0)
            .map(({ amounts, faces }) => ({
                amounts: this.out.floats(amounts),
                faces: this.out.ints(faces),
            }));
    }
}

function nameOf(timing: Timing): string {
    return timing instanceof LayeredTiming
        ? `Animation ${timing.action.id} over ${timing.movement.id}`
        : `Animation ${timing.id}`;
}

function classicPose(model: Model, frames: SeqFrame[]): Pose {
    return model.vertexLabels
        ? { bones: classicBones(model, frames), fades: classicFades(frames) }
        : { bones: [], fades: new Map() };
}

function getCenter(model: Model, vertices: number[], weights: number[]): number[] {
    const sum = [0, 0, 0];
    let total = 0;
    vertices.forEach((v, i) => {
        const weight = weights[i];
        sum[0] += model.verticesX[v] * weight;
        sum[1] += model.verticesZ[v] * weight;
        sum[2] -= model.verticesY[v] * weight;
        total += weight;
    });
    return sum.map((value) => (total > 0 ? value / total / UNITS_PER_TILE : 0));
}

/** How far a transform moves a point. */
function moved(m: Affine, point: number[]): number[] {
    return [0, 1, 2].map(
        (i) =>
            m[i * 4] * point[0] +
            m[i * 4 + 1] * point[1] +
            m[i * 4 + 2] * point[2] +
            m[i * 4 + 3] -
            point[i],
    );
}

function writeChannels(
    channels: Float32Array,
    offset: number,
    transform: Affine,
    location: number[],
): void {
    const { rotation, scale } = rotationAndScale(transform);
    channels.set([...location, ...rotation, ...scale], offset);
}

function classicFades(frames: SeqFrame[]): Map<number, number> {
    const fades = new Map<number, number>();
    for (const { base, transformCount, transformGroups, transformX } of frames) {
        for (let i = 0; i < transformCount; i++) {
            const group = transformGroups[i];
            if (base.types[group] === SeqTransformType.ALPHA) {
                for (const label of base.labels[group]) {
                    fades.set(label, (fades.get(label) ?? 0) + (transformX[i] * 8) / 255);
                }
            }
        }
    }
    return fades;
}

function skeletalFades(seq: SkeletalSeq, frame: number): Map<number, number> {
    const fades = new Map<number, number>();
    if (!seq.hasAlphaTransform) {
        return fades;
    }
    const { types, labels, count } = seq.base;
    for (let i = 0; i < count; i++) {
        const curve = seq.curves?.[i]?.[0];
        if (types[i] === SeqTransformType.ALPHA && curve) {
            for (const label of labels[i]) {
                fades.set(label, (fades.get(label) ?? 0) + curve.getValue(frame));
            }
        }
    }
    return fades;
}
