import type { Model } from "../vendor/rs/model/Model";
import type { SeqFrame } from "../vendor/rs/model/seq/SeqFrame";
import { SeqTransformType } from "../vendor/rs/model/seq/SeqTransformType";
import type { SkeletalSeq } from "../vendor/rs/model/skeletal/SkeletalSeq";
import { UNITS_PER_TILE } from "./units";

/**
 * The game animates by moving groups of vertices, one step after another. Every
 * step is a move, turn or stretch of whole groups, so what a pose does to a
 * group is one affine transform: a bone.
 *
 * Transforms are 3x4 matrices, row by row.
 */
export type Affine = Float64Array;
type Vector = [number, number, number];

const FULL_MASK = 0xffff;
/** Cosine of the angle between two axes above which they don't count as square. */
const SKEW_TOLERANCE = 0.01;

export const identity = (): Affine => Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0);

/** `linear` (3x3) around `origin`, applied after `before`. */
function transformAround(linear: number[], origin: Vector, before: Affine): Affine {
    const result = new Float64Array(12);
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 4; j++) {
            let sum = j === 3 ? origin[i] : 0;
            for (let k = 0; k < 3; k++) {
                sum += linear[i * 3 + k] * (before[k * 4 + j] - (j === 3 ? origin[k] : 0));
            }
            result[i * 4 + j] = sum;
        }
    }
    return result;
}

function multiply3(a: number[], b: number[]): number[] {
    const result: number[] = [];
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            result.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]);
        }
    }
    return result;
}

/** Turns about z, then x, then y, in the game's directions; 256 steps a turn. */
function rotation(x: number, y: number, z: number): number[] {
    const angle = (steps: number) => ((steps & 0xff) * Math.PI) / 128;
    const [cx, sx] = [Math.cos(angle(x)), Math.sin(angle(x))];
    const [cy, sy] = [Math.cos(angle(y)), Math.sin(angle(y))];
    const [cz, sz] = [Math.cos(angle(z)), Math.sin(angle(z))];
    return multiply3(
        [cy, 0, sy, 0, 1, 0, -sy, 0, cy],
        multiply3([1, 0, 0, 0, cx, -sx, 0, sx, cx], [cz, sz, 0, -sz, cz, 0, 0, 0, 1]),
    );
}

/** What frames of classic animations, one after another, do to each vertex group of a model. */
export function classicBones(model: Model, frames: SeqFrame[]): Affine[] {
    const groups = model.vertexLabels;
    const bones = groups.map(identity);
    const sums = groups.map((vertices) => {
        const sum: Vector = [0, 0, 0];
        for (const v of vertices) {
            sum[0] += model.verticesX[v];
            sum[1] += model.verticesY[v];
            sum[2] += model.verticesZ[v];
        }
        return sum;
    });
    let origin: Vector = [0, 0, 0];

    const apply = ({ base }: SeqFrame, index: number, x: number, y: number, z: number) => {
        const { types, labels, masks } = base;
        if (masks[index] !== FULL_MASK) {
            return;
        }
        const targets = labels[index].filter((label) => label < groups.length);
        switch (types[index]) {
            case SeqTransformType.ORIGIN: {
                // The middle of the groups as they are by now.
                const sum: Vector = [0, 0, 0];
                let count = 0;
                for (const label of targets) {
                    const [b, s, n] = [bones[label], sums[label], groups[label].length];
                    count += n;
                    for (let i = 0; i < 3; i++) {
                        sum[i] +=
                            b[i * 4] * s[0] +
                            b[i * 4 + 1] * s[1] +
                            b[i * 4 + 2] * s[2] +
                            b[i * 4 + 3] * n;
                    }
                }
                const middle = (i: number) => (count > 0 ? Math.trunc(sum[i] / count) : 0);
                origin = [x + middle(0), y + middle(1), z + middle(2)];
                break;
            }
            case SeqTransformType.TRANSLATE:
                for (const label of targets) {
                    bones[label][3] += x;
                    bones[label][7] += y;
                    bones[label][11] += z;
                }
                break;
            case SeqTransformType.ROTATE:
            case SeqTransformType.SCALE: {
                const linear =
                    types[index] === SeqTransformType.ROTATE
                        ? rotation(x, y, z)
                        : [x / 128, 0, 0, 0, y / 128, 0, 0, 0, z / 128];
                for (const label of targets) {
                    bones[label] = transformAround(linear, origin, bones[label]);
                }
                break;
            }
        }
    };

    for (const frame of frames) {
        origin = [0, 0, 0];
        for (let i = 0; i < frame.transformCount; i++) {
            if (frame.resetOriginGroups[i] !== -1) {
                apply(frame, frame.resetOriginGroups[i], 0, 0, 0);
            }
            apply(
                frame,
                frame.transformGroups[i],
                frame.transformX[i],
                frame.transformY[i],
                frame.transformZ[i],
            );
        }
    }
    return bones;
}

/** The bones of a newer, skeletal animation, which come as matrices. */
export function skeletalBones(seq: SkeletalSeq, frame: number): Affine[] {
    const base = seq.skeletalBase;
    if (!base) {
        return [];
    }
    base.updateAnimMatrices(seq, frame);
    // They are made for a model with its y and z the other way round.
    const sign = [1, -1, -1];
    return Array.from({ length: base.bones.length }, (_, id) => {
        const matrix = base.getBone(id)?.getFinalMatrix(seq.poseId);
        if (!matrix) {
            return identity();
        }
        const bone = new Float64Array(12);
        for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) {
                bone[i * 4 + j] = sign[i] * sign[j] * matrix[j * 4 + i];
            }
            bone[i * 4 + 3] = sign[i] * matrix[12 + i];
        }
        return bone;
    });
}

/** Vertices each bone moves, and how much of each. */
export function boneWeights(
    model: Model,
    skeletal: boolean,
): Map<number, { vertices: number[]; weights: number[] }> {
    const bones = new Map<number, { vertices: number[]; weights: number[] }>();
    const add = (bone: number, vertex: number, weight: number) => {
        let entry = bones.get(bone);
        if (!entry) {
            bones.set(bone, (entry = { vertices: [], weights: [] }));
        }
        entry.vertices.push(vertex);
        entry.weights.push(weight);
    };
    if (skeletal) {
        model.animMayaGroups?.forEach((ids, vertex) =>
            ids?.forEach((id, i) => add(id, vertex, model.animMayaScales[vertex][i] / 255)),
        );
    } else {
        model.vertexLabels?.forEach((vertices, label) =>
            vertices.forEach((vertex) => add(label, vertex, 1)),
        );
    }
    return new Map([...bones].sort(([a], [b]) => a - b));
}

/** From the game's axes and units (y down) to Blender's (z up), in tiles. */
export function toBlenderAxes(bone: Affine): Affine {
    const axis = [0, 2, 1];
    const sign = [1, 1, -1];
    const result = new Float64Array(12);
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            result[i * 4 + j] = sign[i] * sign[j] * bone[axis[i] * 4 + axis[j]];
        }
        result[i * 4 + 3] = (sign[i] * bone[axis[i] * 4 + 3]) / UNITS_PER_TILE;
    }
    return result;
}

const column = (m: Affine, j: number): Vector => [m[j], m[4 + j], m[8 + j]];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
const scaled = (v: Vector, by: number): Vector => [v[0] * by, v[1] * by, v[2] * by];

function fromColumns(columns: Vector[]): Affine {
    const m = identity();
    columns.forEach((c, j) => c.forEach((value, i) => (m[i * 4 + j] = value)));
    return m;
}

/**
 * Whether a bone's axes are no longer square to each other, which happens when
 * something turned is stretched. A location, rotation and scale can't hold that.
 */
export function isSkewed(bone: Affine): boolean {
    const [x, y, z] = [column(bone, 0), column(bone, 1), column(bone, 2)];
    const longest = Math.max(dot(x, x), dot(y, y), dot(z, z));
    const most = Math.max(Math.abs(dot(x, y)), Math.abs(dot(x, z)), Math.abs(dot(y, z)));
    return most > SKEW_TOLERANCE * longest;
}

/**
 * Splits a skewed transform over two bones without skew: a parent that turns and
 * stretches what its child has turned already. (Singular value decomposition, by
 * one-sided Jacobi rotations.)
 */
export function splitSkew(bone: Affine): { parent: Affine; child: Affine } {
    const work = [column(bone, 0), column(bone, 1), column(bone, 2)];
    const right: Vector[] = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
    ];
    for (let sweep = 0; sweep < 30; sweep++) {
        for (const [p, q] of [
            [0, 1],
            [0, 2],
            [1, 2],
        ]) {
            const overlap = dot(work[p], work[q]);
            if (Math.abs(overlap) < 1e-14) {
                continue;
            }
            const zeta = (dot(work[q], work[q]) - dot(work[p], work[p])) / (2 * overlap);
            const t = (zeta < 0 ? -1 : 1) / (Math.abs(zeta) + Math.sqrt(1 + zeta * zeta));
            const c = 1 / Math.sqrt(1 + t * t);
            const s = c * t;
            for (const vectors of [work, right]) {
                const [a, b] = [vectors[p], vectors[q]];
                vectors[p] = [c * a[0] - s * b[0], c * a[1] - s * b[1], c * a[2] - s * b[2]];
                vectors[q] = [s * a[0] + c * b[0], s * a[1] + c * b[1], s * a[2] + c * b[2]];
            }
        }
    }

    const stretch = work.map((v) => Math.hypot(...v));
    const left = completeAxes(
        work.map((v, j) => (stretch[j] > 1e-9 ? scaled(v, 1 / stretch[j]) : undefined)),
    );
    // Neither bone may be a mirror image, but the stretch can be negative.
    if (dot(cross(right[0], right[1]), right[2]) < 0) {
        right[2] = scaled(right[2], -1);
        left[2] = scaled(left[2], -1);
    }
    if (dot(cross(left[0], left[1]), left[2]) < 0) {
        left[2] = scaled(left[2], -1);
        stretch[2] = -stretch[2];
    }

    const child = identity();
    right.forEach((v, i) => v.forEach((value, j) => (child[i * 4 + j] = value)));
    return { parent: fromColumns(left.map((v, j) => scaled(v, stretch[j]))), child };
}

/** Fills in directions that were lost where something is squashed flat. */
function completeAxes(axes: (Vector | undefined)[]): Vector[] {
    const known = [0, 1, 2].filter((i) => axes[i]);
    if (known.length === 0) {
        return [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
        ];
    }
    const result = [...axes];
    if (known.length === 1) {
        const i = known[0];
        const axis = result[i]!;
        const side = cross(axis, Math.abs(axis[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]);
        result[(i + 1) % 3] = scaled(side, 1 / Math.hypot(...side));
    }
    const missing = [0, 1, 2].find((i) => !result[i]);
    if (missing !== undefined) {
        result[missing] = cross(result[(missing + 1) % 3]!, result[(missing + 2) % 3]!);
    }
    return result as Vector[];
}

/** Rotation (w, x, y, z) and scale of a transform without skew. */
export function rotationAndScale(bone: Affine): { rotation: number[]; scale: Vector } {
    const axes = [column(bone, 0), column(bone, 1), column(bone, 2)];
    const scale = axes.map((axis) => Math.hypot(...axis)) as Vector;
    const unit = completeAxes(
        axes.map((axis, j) => (scale[j] > 1e-9 ? scaled(axis, 1 / scale[j]) : undefined)),
    );
    if (dot(cross(unit[0], unit[1]), unit[2]) < 0) {
        unit[2] = scaled(unit[2], -1);
        scale[2] = -scale[2];
    }
    // What little skew is let through shouldn't end up in the rotation.
    unit[1] = normalized(subtract(unit[1], scaled(unit[0], dot(unit[0], unit[1]))));
    unit[2] = cross(unit[0], unit[1]);
    return { rotation: quaternion(unit), scale };
}

const subtract = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const normalized = (v: Vector) => scaled(v, 1 / Math.hypot(...v));

function quaternion(axes: Vector[]): number[] {
    const m = (i: number, j: number) => axes[j][i];
    const trace = m(0, 0) + m(1, 1) + m(2, 2);
    if (trace > 0) {
        const s = Math.sqrt(trace + 1) * 2;
        return [s / 4, (m(2, 1) - m(1, 2)) / s, (m(0, 2) - m(2, 0)) / s, (m(1, 0) - m(0, 1)) / s];
    }
    // Start from the largest component, so nothing small gets divided by.
    const i = m(0, 0) > m(1, 1) && m(0, 0) > m(2, 2) ? 0 : m(1, 1) > m(2, 2) ? 1 : 2;
    const j = (i + 1) % 3;
    const k = (i + 2) % 3;
    const s = Math.sqrt(1 + m(i, i) - m(j, j) - m(k, k)) * 2;
    const q = [(m(k, j) - m(j, k)) / s, 0, 0, 0];
    q[1 + i] = s / 4;
    q[1 + j] = (m(j, i) + m(i, j)) / s;
    q[1 + k] = (m(k, i) + m(i, k)) / s;
    return q;
}
