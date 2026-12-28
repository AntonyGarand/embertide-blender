import { describe, expect, it } from "vitest";

import { type Part, movePart, shownPart } from "../exporter/src/PictureStore";
import type { Sprite } from "../exporter/src/sprites";
import {
    coverSprite,
    flipSprite,
    outlineSprite,
    shadeSprite,
    turnSprite,
} from "../exporter/src/interfaces/spriteEffects";

/** A letter for each pixel; a point is a clear one. */
function sprite(...rows: string[]): Sprite {
    const [width, height] = [rows[0].length, rows.length];
    const pixels = Uint8Array.from(
        [...rows.join("")].flatMap((letter) =>
            letter === "." ? [0, 0, 0, 0] : [0, 0, letter.charCodeAt(0), 255],
        ),
    );
    return { width, height, left: 0, top: 0, pixelWidth: width, pixelHeight: height, pixels };
}

function rowsOf({ width, height, pixels }: Sprite): string[] {
    const letters = Array.from({ length: width * height }, (_, i) =>
        pixels[i * 4 + 3] === 0 ? "." : String.fromCharCode(pixels[i * 4 + 2]),
    ).join("");
    return Array.from({ length: height }, (_, y) => letters.slice(y * width, (y + 1) * width));
}

const colorOf = (letter: string) => letter.charCodeAt(0);

describe("shownPart", () => {
    const part: Part = { sprite: sprite("ab", "cd"), x: 10, y: 5, layer: 0, stretch: [3, 1] };

    it("stretches and clips", () => {
        expect(shownPart(part)).toEqual([10, 5, 16, 7]);
        expect(shownPart({ ...part, clip: [0, 6, 12, 50] })).toEqual([10, 6, 12, 7]);
    });

    it("moves the clip along", () => {
        const moved = movePart({ ...part, clip: [0, 6, 12, 50] }, -10, 1);
        expect(shownPart(moved)).toEqual([0, 7, 2, 8]);
    });
});

describe("sprite effects", () => {
    it("flips and turns", () => {
        expect(rowsOf(flipSprite(sprite("ab", "cd"), true, false))).toEqual(["ba", "dc"]);
        expect(rowsOf(flipSprite(sprite("ab", "cd"), false, true))).toEqual(["cd", "ab"]);
        expect(rowsOf(turnSprite(sprite("ab", "cd"), 32768))).toEqual(["dc", "ba"]);
    });

    it("draws around and behind what is there", () => {
        const dot = sprite("...", ".a.", "...");
        expect(rowsOf(outlineSprite(dot, colorOf("x")))).toEqual([".x.", "xax", ".x."]);
        expect(rowsOf(shadeSprite(dot, colorOf("x")))).toEqual(["...", ".a.", "..x"]);
        expect(rowsOf(coverSprite(sprite("bbb", "bbb", "b.."), dot))).toEqual([
            "bbb",
            "bab",
            "b..",
        ]);
    });
});
