import type { CacheIndex } from "../vendor/rs/cache/CacheIndex";

/** A picture of the game's interface. It can be smaller than the space it takes up. */
export interface Sprite {
    /** The space it takes up. */
    width: number;
    height: number;
    /** Where in that space the pixels are. */
    left: number;
    top: number;
    pixelWidth: number;
    pixelHeight: number;
    /** RGBA, row by row from the top. */
    pixels: Uint8Array;
}

const IS_COLUMN_BY_COLUMN = 1;
const HAS_ALPHA = 2;

/** Reads a file of sprites. What they look like is at its end, their pixels at its start. */
export function readSprites(file: Int8Array): Sprite[] {
    const data = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const count = data.getUint16(data.byteLength - 2);
    let at = data.byteLength - 7 - count * 8;
    const width = data.getUint16(at);
    const height = data.getUint16(at + 2);
    const colorCount = data.getUint8(at + 4);
    const colorsAt = at - colorCount * 3;
    at += 5;
    const shorts = () =>
        Array.from({ length: count }, () => {
            at += 2;
            return data.getUint16(at - 2);
        });
    const [lefts, tops, widths, heights] = [shorts(), shorts(), shorts(), shorts()];

    at = 0;
    return widths.map((pixelWidth, s) => {
        const pixelHeight = heights[s];
        const size = pixelWidth * pixelHeight;
        const pixels = new Uint8Array(size * 4);
        const flags = data.getUint8(at++);
        const place = (i: number) =>
            flags & IS_COLUMN_BY_COLUMN
                ? Math.floor(i / pixelHeight) + (i % pixelHeight) * pixelWidth
                : i;
        for (let i = 0; i < size; i++) {
            const color = data.getUint8(at++);
            if (color !== 0) {
                const from = colorsAt + (color - 1) * 3;
                const to = place(i) * 4;
                for (let k = 0; k < 3; k++) {
                    pixels[to + k] = data.getUint8(from + k);
                }
                pixels[to + 3] = 255;
            }
        }
        if (flags & HAS_ALPHA) {
            for (let i = 0; i < size; i++) {
                pixels[place(i) * 4 + 3] = data.getUint8(at++);
            }
        }
        return { width, height, left: lefts[s], top: tops[s], pixelWidth, pixelHeight, pixels };
    });
}

/** Letters by their code in the game's (Windows-1252) text. */
export interface Font {
    /** From the top of a line to the bottom of its letters. */
    ascent: number;
    advances: number[];
    letters: Sprite[];
}

export class FontStore {
    private readonly loaded = new Map<number, Font | undefined>();

    constructor(
        private readonly index: CacheIndex,
        private readonly sprites: SpriteStore,
    ) {}

    get(id: number): Font | undefined {
        if (!this.loaded.has(id)) {
            const file = id >= 0 ? this.index.getFile(id, 0) : undefined;
            const letters = this.sprites.getAll(id);
            const sizes = file && [...new Uint8Array(file.data.buffer, file.data.byteOffset, 257)];
            this.loaded.set(
                id,
                sizes && letters.length > 0
                    ? { ascent: sizes[256], advances: sizes.slice(0, 256), letters }
                    : undefined,
            );
        }
        return this.loaded.get(id);
    }
}

export class SpriteStore {
    private readonly loaded = new Map<number, Sprite[]>();

    constructor(private readonly index: CacheIndex) {}

    get(id: number, frame = 0): Sprite | undefined {
        return this.getAll(id)[frame];
    }

    getAll(id: number): Sprite[] {
        let sprites = this.loaded.get(id);
        if (!sprites) {
            const file = id >= 0 ? this.index.getFile(id, 0) : undefined;
            sprites = file ? readSprites(file.data) : [];
            this.loaded.set(id, sprites);
        }
        return sprites;
    }
}
