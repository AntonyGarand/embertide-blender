import type { Model } from "../vendor/rs/model/Model";
import type { SeqFrame } from "../vendor/rs/model/seq/SeqFrame";
import { SeqTransformType } from "../vendor/rs/model/seq/SeqTransformType";
import type { SkeletalSeq } from "../vendor/rs/model/skeletal/SkeletalSeq";
import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import { SeqTiming } from "./SeqTiming";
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
import { MeshStore, drawnFaces } from "./MeshStore";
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
    seqId: number;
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

    private create(source: RigSource, skeletal: boolean): number {
        let model: Model | undefined;
        try {
            model = source.build();
        } catch (e) {
            // Recordings can be from a newer game than the cache.
            console.error(`Skipped ${source.name}: ${(e as Error).message}`);
        }
        const mesh = model
            ? this.meshes.add(source.name, [{ source: model }], { keepInvisible: true })
            : -1;
        if (!model || mesh === -1) {
            return -1;
        }
        return this.rigs.push({ source, model, mesh, skeletal, seqIds: new Set() }) - 1;
    }

    write(): RigData[] {
        return this.rigs.map((rig) => this.writeRig(rig));
    }

    private writeRig({ source, model, mesh, skeletal, seqIds }: Rig): RigData {
        const poses: Pose[] = [];
        const actions = [...seqIds].map((seqId): ActionData => {
            const timing = this.timing(seqId);
            const firstPose = poses.length;
            if (!timing) {
                poses.push({ bones: [], fades: new Map() });
                return { seqId, starts: [0], length: 1, firstPose };
            }
            timing.starts.forEach((_, frame) => poses.push(this.pose(model, seqId, frame)));
            return { seqId, starts: timing.starts, length: timing.length, firstPose };
        });

        const weights = [...boneWeights(model, skeletal)];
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

    private pose(model: Model, seqId: number, frame: number): Pose {
        const seqType = this.cache.seqTypes.load(seqId);
        if (seqType.isSkeletalSeq()) {
            const seq = this.cache.skeletalSeqs?.load(seqType.skeletalId);
            return seq
                ? { bones: skeletalBones(seq, frame), fades: skeletalFades(seq, frame) }
                : { bones: [], fades: new Map() };
        }
        const seqFrame = this.cache.seqFrames.load(seqType.frameIds[frame]);
        return seqFrame && model.vertexLabels
            ? { bones: classicBones(model, seqFrame), fades: classicFades(seqFrame) }
            : { bones: [], fades: new Map() };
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

function classicFades(frame: SeqFrame): Map<number, number> {
    const fades = new Map<number, number>();
    const { types, labels } = frame.base;
    for (let i = 0; i < frame.transformCount; i++) {
        const group = frame.transformGroups[i];
        if (types[group] === SeqTransformType.ALPHA) {
            for (const label of labels[group]) {
                fades.set(label, (fades.get(label) ?? 0) + (frame.transformX[i] * 8) / 255);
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
