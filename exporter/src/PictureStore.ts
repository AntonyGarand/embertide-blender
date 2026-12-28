import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import type { Font, Sprite } from "./sprites";

const ATLAS_WIDTH = 512;
/** Keeps neighbours in the atlas from showing at the edges. */
const GAP = 1;
const WHITE = 0xffffff;

/** A sprite somewhere in a picture; x goes right and y down. */
export interface Part {
    sprite: Sprite;
    x: number;
    y: number;
    /** Higher ones are in front. */
    layer: number;
    /** Colour it is multiplied with. */
    color?: number;
    /** Shows only this many pixels from the left. */
    cutWidth?: number;
    /** Stretches every pixel to this size. */
    stretch?: [x: number, y: number];
}

export interface PictureData {
    /** Per part: left, top, right and bottom in pixels (y up), the same in the atlas, layer. */
    parts: ArrayRef;
    /** RGB per part. */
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
            const parts = create().filter(
                ({ sprite }) => sprite.pixelWidth * sprite.pixelHeight > 0,
            );
            id = parts.length > 0 ? this.pictures.push(this.write(parts)) - 1 : -1;
            this.ids.set(key, id);
        }
        return id;
    }

    private write(parts: Part[]): PictureData {
        const numbers = parts.flatMap(({ sprite, x, y, layer, cutWidth, stretch = [1, 1] }) => {
            const [u, v] = this.place(sprite);
            const width = Math.min(sprite.pixelWidth, (cutWidth ?? Infinity) - sprite.left);
            const [left, top] = [x + sprite.left, y + sprite.top];
            return [
                ...[left, -top, left + width * stretch[0], -top - sprite.pixelHeight * stretch[1]],
                ...[u, v, u + width, v + sprite.pixelHeight],
                layer,
            ];
        });
        const colors = parts.flatMap(({ color = WHITE }) => [color >> 16, color >> 8, color]);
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
