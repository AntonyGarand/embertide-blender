import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import type { Font, Sprite } from "./sprites";

/** The widest sprite of the game is 717 pixels. */
const ATLAS_WIDTH = 1024;
/** Keeps neighbours in the atlas from showing at the edges. */
const GAP = 1;
const WHITE = 0xffffff;

/** A white one, to stretch and colour. */
export const PIXEL: Sprite = {
    width: 1,
    height: 1,
    left: 0,
    top: 0,
    pixelWidth: 1,
    pixelHeight: 1,
    pixels: Uint8Array.of(255, 255, 255, 255),
};

/** From left and top to right and bottom, in pixels. */
export type Rectangle = readonly [left: number, top: number, right: number, bottom: number];

/** A sprite somewhere in a picture; x goes right and y down. */
export interface Part {
    sprite: Sprite;
    x: number;
    y: number;
    /** Higher ones are in front. */
    layer: number;
    /** Colour it is multiplied with. */
    color?: number;
    /** From 0, clear, to 255. */
    opacity?: number;
    /** What is outside of this doesn't show. */
    clip?: Rectangle;
    /** Stretches every pixel to this size. */
    stretch?: readonly [x: number, y: number];
}

export interface PictureData {
    /** Per part: left, top, right and bottom in pixels (y up), the same in the atlas, layer. */
    parts: ArrayRef;
    /** RGBA per part. */
    colors: ArrayRef;
}

export interface AtlasData {
    width: number;
    height: number;
    /** RGBA from the bottom row up. */
    pixels: ArrayRef;
}

/** Pictures put together from sprites, which share one image. */
export class PictureStore {
    readonly pictures: PictureData[] = [];
    private readonly ids = new Map<string, number>();
    private readonly places = new Map<Sprite, [x: number, y: number]>();
    private shelf = { x: 0, y: 0, height: 0 };

    constructor(private readonly out: BinaryWriter) {}

    /** Id of a picture; `create` is only called for a new key. */
    get(key: string, create: () => Part[]): number {
        let id = this.ids.get(key);
        if (id === undefined) {
            const parts = create().filter(isVisible);
            id = parts.length > 0 ? this.pictures.push(this.write(parts)) - 1 : -1;
            this.ids.set(key, id);
        }
        return id;
    }

    private write(parts: Part[]): PictureData {
        const numbers = parts.flatMap((part) => {
            const { sprite, stretch = NO_STRETCH, layer } = part;
            const [u, v] = this.place(sprite);
            const [left, top, right, bottom] = shownPart(part);
            const atlasX = (x: number) => u + (x - part.x) / stretch[0] - sprite.left;
            const atlasY = (y: number) => v + (y - part.y) / stretch[1] - sprite.top;
            return [
                ...[left, -top, right, -bottom],
                ...[atlasX(left), atlasY(top), atlasX(right), atlasY(bottom)],
                layer,
            ];
        });
        const colors = parts.flatMap(({ color = WHITE, opacity = 255 }) => [
            ...[color >> 16, color >> 8, color],
            opacity,
        ]);
        return { parts: this.out.floats(numbers), colors: this.out.bytes(colors) };
    }

    private place(sprite: Sprite): [number, number] {
        let place = this.places.get(sprite);
        if (!place) {
            const { shelf } = this;
            if (shelf.x + sprite.pixelWidth > ATLAS_WIDTH) {
                this.shelf = { x: 0, y: shelf.y + shelf.height + GAP, height: 0 };
            }
            place = [this.shelf.x, this.shelf.y];
            this.places.set(sprite, place);
            this.shelf.x += sprite.pixelWidth + GAP;
            this.shelf.height = Math.max(this.shelf.height, sprite.pixelHeight);
        }
        return place;
    }

    writeAtlas(): AtlasData | null {
        const height = this.shelf.y + this.shelf.height;
        if (height === 0) {
            return null;
        }
        const pixels = new Uint8Array(ATLAS_WIDTH * height * 4);
        for (const [sprite, [x, y]] of this.places) {
            const rowBytes = sprite.pixelWidth * 4;
            for (let row = 0; row < sprite.pixelHeight; row++) {
                pixels.set(
                    sprite.pixels.subarray(row * rowBytes, (row + 1) * rowBytes),
                    ((height - 1 - y - row) * ATLAS_WIDTH + x) * 4,
                );
            }
        }
        return { width: ATLAS_WIDTH, height, pixels: this.out.bytes(pixels) };
    }
}

const NO_STRETCH = [1, 1] as const;

/** Where the pixels of a part are, as far as they show. */
export function shownPart({ sprite, x, y, clip, stretch = NO_STRETCH }: Part): Rectangle {
    const left = x + sprite.left * stretch[0];
    const top = y + sprite.top * stretch[1];
    const right = left + sprite.pixelWidth * stretch[0];
    const bottom = top + sprite.pixelHeight * stretch[1];
    return clip ? intersect([left, top, right, bottom], clip) : [left, top, right, bottom];
}

export function movePart(part: Part, right: number, down: number): Part {
    const { x, y, clip } = part;
    return {
        ...part,
        x: x + right,
        y: y + down,
        clip: clip && [clip[0] + right, clip[1] + down, clip[2] + right, clip[3] + down],
    };
}

export function intersect(a: Rectangle, b: Rectangle): Rectangle {
    return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}

export const isEmpty = ([left, top, right, bottom]: Rectangle) => left >= right || top >= bottom;

const isVisible = (part: Part) => part.opacity !== 0 && !isEmpty(shownPart(part));

/** Text around the middle of `x`, with the bottom of its letters at `y`, and its shadow. */
export function textParts(
    font: Font,
    text: string,
    x: number,
    y: number,
    color: number,
    layer: number,
): Part[] {
    const codes = [...text].map((letter) => {
        const code = letter.charCodeAt(0);
        return code < 256 ? code : "?".charCodeAt(0);
    });
    const width = codes.reduce((sum, code) => sum + font.advances[code], 0);
    let left = x - Math.floor(width / 2);
    return codes.flatMap((code) => {
        const part = { sprite: font.letters[code], x: left, y: y - font.ascent, layer, color };
        left += font.advances[code];
        return [{ ...part, x: part.x + 1, y: part.y + 1, layer: layer - 1, color: 0 }, part];
    });
}
