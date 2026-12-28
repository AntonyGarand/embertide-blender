import { describe, expect, it } from "vitest";

import { Affine, isSkewed, rotationAndScale, splitSkew } from "../exporter/src/bones";

const affine = (...linear: number[]): Affine =>
    Float64Array.of(
        ...linear.slice(0, 3), 0,
        ...linear.slice(3, 6), 0,
        ...linear.slice(6, 9), 0,
    );

function multiply(a: Affine, b: Affine): number[] {
    const result: number[] = [];
    for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
            result.push([0, 1, 2].reduce((sum, k) => sum + a[i * 4 + k] * b[k * 4 + j], 0));
        }
    }
    return result;
}

const linearOf = (m: Affine) => [0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => m[i]);

/** What Blender makes of a rotation and scale. */
function compose({ rotation: [w, x, y, z], scale }: ReturnType<typeof rotationAndScale>): Affine {
    const turn = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
        [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
        [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
    ];
    return affine(...turn.flatMap((row) => row.map((value, j) => value * scale[j])));
}

function expectClose(found: number[], expected: number[]): void {
    found.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
}

const [c, s] = [Math.cos(0.7), Math.sin(0.7)];
const turned = affine(c, -s, 0, s, c, 0, 0, 0, 1);

describe("rotationAndScale", () => {
    it.each([
        ["turned and stretched", affine(2 * c, -s, 0, 2 * s, c, 0, 0, 0, 0.5)],
        ["mirrored", affine(c, -s, 0, s, c, 0, 0, 0, -1)],
        ["turned by half", affine(-1, 0, 0, 0, -1, 0, 0, 0, 1)],
        ["squashed flat", affine(c, -s, 0, s, c, 0, 0, 0, 0)],
        ["shrunk to nothing", affine(0, 0, 0, 0, 0, 0, 0, 0, 0)],
    ])("holds what is %s", (_, bone) => {
        expectClose(linearOf(compose(rotationAndScale(bone))), linearOf(bone));
    });
});

describe("splitSkew", () => {
    const stretch = (x: number, y: number, z: number) => affine(x, 0, 0, 0, y, 0, 0, 0, z);
    const skewed = (by: Affine) => affine(...multiply(by, turned));

    it("tells what is skewed", () => {
        expect(isSkewed(turned)).toBe(false);
        expect(isSkewed(skewed(stretch(2, 1, 1)))).toBe(true);
    });

    it.each([
        ["stretched", skewed(stretch(2, 1, 1))],
        ["mirrored", skewed(stretch(-2, 1, 1))],
        ["flat", skewed(stretch(2, 0, 1))],
        ["flat in two directions", skewed(stretch(2, 0, 0))],
        ["shrunk to nothing", stretch(0, 0, 0)],
    ])("divides what is %s over two bones without skew", (_, bone) => {
        const { parent, child } = splitSkew(bone);
        const [first, second] = [parent, child].map((part) => compose(rotationAndScale(part)));
        expectClose(multiply(first, second), linearOf(bone));
    });
});
