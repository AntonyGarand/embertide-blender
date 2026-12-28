import type { Sprite } from "../sprites";

type Rgba = readonly [number, number, number, number];

const CLEAR: Rgba = [0, 0, 0, 0];
const TURN = 65536;

const toRgba = (color: number, opacity = 255): Rgba => [
    (color >> 16) & 255,
    (color >> 8) & 255,
    color & 255,
    opacity,
];

/** Makes a sprite by asking for the colour of each pixel. */
function createSprite(
    width: number,
    height: number,
    colorAt: (x: number, y: number) => Rgba,
): Sprite {
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            pixels.set(colorAt(x, y), (y * width + x) * 4);
        }
    }
    return { width, height, left: 0, top: 0, pixelWidth: width, pixelHeight: height, pixels };
}

/** The colour at a place in the space that a sprite takes up. */
function pixelOf(sprite: Sprite, x: number, y: number): Rgba {
    const { left, top, pixelWidth, pixelHeight, pixels } = sprite;
    const [column, row] = [x - left, y - top];
    if (column < 0 || row < 0 || column >= pixelWidth || row >= pixelHeight) {
        return CLEAR;
    }
    const at = (row * pixelWidth + column) * 4;
    return [pixels[at], pixels[at + 1], pixels[at + 2], pixels[at + 3]];
}

export function flipSprite(sprite: Sprite, isAcross: boolean, isUpright: boolean): Sprite {
    const { width, height } = sprite;
    return createSprite(width, height, (x, y) =>
        pixelOf(sprite, isAcross ? width - 1 - x : x, isUpright ? height - 1 - y : y),
    );
}

/** Turns it around its middle, clockwise; 65536 are a turn. What gets outside is lost. */
export function turnSprite(sprite: Sprite, angle: number): Sprite {
    const { width, height } = sprite;
    const [sin, cos] = [Math.sin, Math.cos].map((of) => of((angle / TURN) * 2 * Math.PI));
    return createSprite(width, height, (column, row) => {
        const [x, y] = [column + 0.5 - width / 2, row + 0.5 - height / 2];
        return pixelOf(
            sprite,
            Math.floor(x * cos + y * sin + width / 2),
            Math.floor(y * cos - x * sin + height / 2),
        );
    });
}

/** Colours the clear pixels next to others. */
export function outlineSprite(sprite: Sprite, color: number): Sprite {
    const isSolid = (x: number, y: number) => pixelOf(sprite, x, y)[3] > 0;
    return createSprite(sprite.width, sprite.height, (x, y) => {
        const isNear =
            isSolid(x - 1, y) || isSolid(x + 1, y) || isSolid(x, y - 1) || isSolid(x, y + 1);
        return !isSolid(x, y) && isNear ? toRgba(color) : pixelOf(sprite, x, y);
    });
}

/** Colours the clear pixels to the lower right of others. */
export function shadeSprite(sprite: Sprite, color: number): Sprite {
    return createSprite(sprite.width, sprite.height, (x, y) =>
        pixelOf(sprite, x, y)[3] === 0 && pixelOf(sprite, x - 1, y - 1)[3] > 0
            ? toRgba(color)
            : pixelOf(sprite, x, y),
    );
}

/** Puts one in front of another of the same size; where it is clear, that one shows. */
export function coverSprite(behind: Sprite, front: Sprite): Sprite {
    return createSprite(front.width, front.height, (x, y) => {
        const color = pixelOf(front, x, y);
        return color[3] > 0 ? color : pixelOf(behind, x, y);
    });
}

/** A column of pixels that go from one colour to another. */
export function createGradient(
    height: number,
    [top, topOpacity]: readonly [color: number, opacity: number],
    [bottom, bottomOpacity]: readonly [color: number, opacity: number],
): Sprite {
    const [first, last] = [toRgba(top, topOpacity), toRgba(bottom, bottomOpacity)];
    return createSprite(1, height, (_, y) => {
        const part = height > 1 ? y / (height - 1) : 0;
        const mix = (i: number) => Math.round(first[i] + (last[i] - first[i]) * part);
        return [mix(0), mix(1), mix(2), mix(3)];
    });
}

/** A line from the upper to the lower end, or the other way if it rises. */
export function createLine(
    width: number,
    height: number,
    thickness: number,
    isRising: boolean,
): Sprite {
    const steps = Math.max(width, height) - 1;
    const reach = (thickness - 1) / 2;
    return createSprite(width, height, (x, y) => {
        const row = isRising ? height - 1 - y : y;
        const step = width >= height ? x : row;
        const middleX = (step * (width - 1)) / (steps || 1);
        const middleY = (step * (height - 1)) / (steps || 1);
        const distance = Math.abs(width >= height ? row - middleY : x - middleX);
        return distance <= reach + 0.5 ? [255, 255, 255, 255] : CLEAR;
    });
}
