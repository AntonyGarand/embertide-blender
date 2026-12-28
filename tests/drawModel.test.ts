import { describe, expect, it } from "vitest";

import type { Model } from "../exporter/vendor/rs/model/Model";
import type { TextureLoader } from "../exporter/vendor/rs/texture/TextureLoader";
import { type View, drawModel } from "../exporter/src/interfaces/drawModel";

const DARK = 20;
const LIGHT = 100;
const VIEW: View = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0, zoom: 512 };
const ROOM = [-50, -50, 50, 50] as const;

interface Square {
    size: number;
    depth: number;
    color: number;
    priority?: number;
    alpha?: number;
}

/** Squares with their middle in the middle, with two faces each. */
function squares(...all: Square[]): Model {
    const corners = all.flatMap(({ size, depth }) =>
        [
            [-size, -size],
            [size, -size],
            [size, size],
            [-size, size],
        ].map(([x, y]) => [x, y, depth]),
    );
    const eachFace = (of: (square: Square, i: number) => number[]) => all.flatMap(of);
    const colors = eachFace(({ color }) => [color, color]);
    return {
        verticesCount: corners.length,
        verticesX: corners.map(([x]) => x),
        verticesY: corners.map(([, y]) => y),
        verticesZ: corners.map(([, , z]) => z),
        faceCount: all.length * 2,
        indices1: eachFace((_, i) => [i * 4, i * 4]),
        indices2: eachFace((_, i) => [i * 4 + 2, i * 4 + 3]),
        indices3: eachFace((_, i) => [i * 4 + 1, i * 4 + 2]),
        ...{ faceColors1: colors, faceColors2: colors, faceColors3: colors },
        faceAlphas: Int8Array.from(eachFace(({ alpha = 0 }) => [alpha, alpha])),
        faceRenderPriorities: eachFace(({ priority = 0 }) => [priority, priority]),
        priority: 0,
    } as unknown as Model;
}

function draw(view: Partial<View>, ...all: Square[]) {
    return drawModel(squares(...all), { ...VIEW, ...view }, ROOM, {} as TextureLoader);
}

/** The colours have no hue to speak of, so red is enough. */
function middleOf(sprite: ReturnType<typeof draw>) {
    const { left, top, width, pixels } = sprite!;
    const at = (-top * width - left) * 4;
    return { light: pixels[at], opacity: pixels[at + 3] };
}

describe("drawModel", () => {
    it("draws at the size it has at that distance", () => {
        const square = { size: 10, depth: 0, color: DARK };
        expect(draw({}, square)).toMatchObject({ left: -10, top: -10, width: 20, height: 20 });
        expect(draw({ zoom: 1024 }, square)).toMatchObject({ left: -5, width: 10 });
    });

    it("keeps to the room there is", () => {
        const sprite = draw({}, { size: 80, depth: 0, color: DARK });
        expect(sprite).toMatchObject({ left: -50, top: -50, width: 100, height: 100 });
        expect(draw({ x: 200 }, { size: 10, depth: 0, color: DARK })).toBeUndefined();
    });

    it("leaves out what is seen from behind", () => {
        expect(draw({ yaw: 1024 }, { size: 10, depth: 0, color: DARK })).toBeUndefined();
    });

    it("puts what is near in front, unless a priority says otherwise", () => {
        const near = { size: 10, depth: -20, color: LIGHT };
        const far = { size: 10, depth: 20, color: DARK };
        const light = middleOf(draw({}, near)).light;
        const dark = middleOf(draw({}, far)).light;
        expect(light).toBeGreaterThan(dark);
        expect(middleOf(draw({}, near, far)).light).toBe(light);
        expect(middleOf(draw({}, near, { ...far, priority: 5 })).light).toBe(dark);
    });

    it("mixes what can be seen through", () => {
        const { opacity } = middleOf(draw({}, { size: 10, depth: 0, color: DARK, alpha: 127 }));
        expect(opacity).toBe(128);
    });
});
