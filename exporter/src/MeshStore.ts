import type { Model } from "../vendor/rs/model/Model";
import type { TextureLoader } from "../vendor/rs/texture/TextureLoader";
import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import { Rgb, WHITE, paletteColor, textureLight } from "./colors";
import { UNITS_PER_TILE } from "./units";

const TEXTURE_SIZE = 128;
const NO_TEXTURE = -1;
const LIGHTNESS = 0x7f;
/** In place of a face's third colour: the first one counts for all corners. */
const FLAT_SHADED = -1;
/** In place of a face's third colour: the face isn't drawn. */
const HIDDEN = -2;

/** What a mesh is made from: a model, or terrain put together to look like one. */
export type MeshSource = Pick<
    Model,
    "verticesCount" | "faceCount" | "faceTextures" | "faceAlphas" | "uvs" | "contourVerticesY"
> &
    Record<
        | "verticesX"
        | "verticesY"
        | "verticesZ"
        | "indices1"
        | "indices2"
        | "indices3"
        | "faceColors1"
        | "faceColors2"
        | "faceColors3"
        | "faceColors",
        ArrayLike<number>
    >;

/** A part of a mesh, moved by an offset in tiles. */
export interface Placed {
    source: MeshSource;
    offset?: number[];
    /** Which of the map's objects it is. */
    loc?: number;
}

export interface MeshData {
    name: string;
    vertices: ArrayRef;
    /** Three vertices a face. */
    faces: ArrayRef;
    uvs: ArrayRef | null;
    /** RGBA of every corner, without light. */
    albedo: ArrayRef;
    /** RGBA of every corner, lit as in the game. */
    shaded: ArrayRef;
    /** Texture of every face, or -1. */
    textures: ArrayRef;
    /** Which of the map's objects every face belongs to; null if it has none. */
    locs: ArrayRef | null;
}

export interface MeshOptions {
    /** Take colours without light from the corners rather than the face. */
    smoothColors?: boolean;
    /** Keep faces that start out invisible, as an animation can show them. */
    keepInvisible?: boolean;
    colors?: ColorChanges;
}

/** Colours that are replaced by others, in the game's numbers. */
export type ColorChanges = ReadonlyMap<number, number>;

export interface TextureData {
    id: number;
    size: number;
    pixels: ArrayRef;
    transparent: boolean;
    /** How far it slides in a client tick, in 1/128 of its size. */
    speed: [number, number];
}

/** Meshes and textures of a scene, each written once. */
export class MeshStore {
    readonly meshes: MeshData[] = [];
    private readonly usedTextures = new Set<number>();

    constructor(
        private readonly out: BinaryWriter,
        private readonly textures: TextureLoader,
    ) {}

    /** Index of a new mesh of all the parts, or -1 if there is nothing to see. */
    add(name: string, parts: Placed[], options: MeshOptions = {}): number {
        const builder = new MeshBuilder(options);
        parts.forEach((part) => builder.add(part));
        if (builder.faces.length === 0) {
            return -1;
        }
        const used = builder.textures.filter((id) => id !== NO_TEXTURE);
        used.forEach((id) => this.usedTextures.add(id));
        const { out } = this;
        const mesh: MeshData = {
            name,
            vertices: out.floats(builder.vertices),
            faces: out.ints(builder.faces),
            uvs: used.length > 0 ? out.floats(builder.uvs) : null,
            albedo: out.bytes(builder.albedo),
            shaded: out.bytes(builder.shaded),
            textures: out.ints(builder.textures),
            locs: parts.some(({ loc }) => loc !== undefined) ? out.ints(builder.locs) : null,
        };
        return this.meshes.push(mesh) - 1;
    }

    writeTextures(): TextureData[] {
        return [...this.usedTextures].map((id) => {
            const argb = this.textures.getPixelsArgb(id, TEXTURE_SIZE, true, 1);
            const { animU, animV } = this.textures.getMaterial(id);
            const rgba = Array.from(argb).flatMap((c) => [c >> 16, c >> 8, c, c >>> 24]);
            return {
                id,
                size: TEXTURE_SIZE,
                pixels: this.out.bytes(rgba),
                transparent: this.textures.isTransparent(id),
                speed: [animU, animV],
            };
        });
    }
}

class MeshBuilder {
    readonly vertices: number[] = [];
    readonly faces: number[] = [];
    readonly uvs: number[] = [];
    readonly albedo: number[] = [];
    readonly shaded: number[] = [];
    readonly textures: number[] = [];
    readonly locs: number[] = [];

    constructor(private readonly options: MeshOptions) {}

    add({ source, offset = [0, 0, 0], loc = -1 }: Placed): void {
        const drawn = drawnFaces(source, this.options);
        if (drawn.length === 0) {
            return;
        }
        const firstVertex = this.vertices.length / 3;
        toBlenderVertices(source).forEach((v, i) => this.vertices.push(v + offset[i % 3]));
        for (const face of drawn) {
            const corners = cornersOf(source, face);
            this.faces.push(...corners.map((vertex) => vertex + firstVertex));
            this.textures.push(textureOf(source, face));
            this.locs.push(loc);
            for (let k = 0; k < 6; k++) {
                this.uvs.push(source.uvs?.[face * 6 + k] ?? 0);
            }
            this.addColors(source, face);
        }
    }

    private addColors(source: MeshSource, face: number): void {
        const { smoothColors, colors } = this.options;
        const original = source.faceColors[face] & 0xffff;
        const isTextured = textureOf(source, face) !== NO_TEXTURE;
        const changed = isTextured ? undefined : colors?.get(original);
        const alpha = alphaOf(source, face);
        for (const own of lightsOf(source, face)) {
            const light = changed === undefined ? own : relight(own, original, changed);
            const color = smoothColors ? light : (changed ?? original);
            const albedo: Rgb = isTextured ? WHITE : paletteColor(color);
            const shaded: Rgb = isTextured ? textureLight(light) : paletteColor(light);
            this.albedo.push(...albedo, alpha);
            this.shaded.push(...shaded, alpha);
        }
    }
}

/** Lights another colour as much as the first. The lowest bits are how light it is. */
function relight(lit: number, original: number, changed: number): number {
    const part = (lit & LIGHTNESS) / Math.max(1, original & LIGHTNESS);
    const lightness = Math.round((changed & LIGHTNESS) * part);
    return (changed & ~LIGHTNESS) | Math.min(Math.max(lightness, 2), LIGHTNESS - 1);
}

/** The colours of a model without its textures, those of the most faces first. */
export function colorsOf(source: MeshSource): number[] {
    const counts = new Map<number, number>();
    for (const face of drawnFaces(source)) {
        if (textureOf(source, face) === NO_TEXTURE) {
            const color = source.faceColors[face] & 0xffff;
            counts.set(color, (counts.get(color) ?? 0) + 1);
        }
    }
    return [...counts].sort(([, a], [, b]) => b - a).map(([color]) => color);
}

/** The faces of a model that end up in its mesh, in order. */
export function drawnFaces(source: MeshSource, { keepInvisible }: MeshOptions = {}): number[] {
    const faces: number[] = [];
    for (let face = 0; face < source.faceCount; face++) {
        const isHidden = source.faceColors3[face] === HIDDEN;
        const hasArea = new Set(cornersOf(source, face)).size === 3;
        if (!isHidden && hasArea && (keepInvisible || alphaOf(source, face) > 1)) {
            faces.push(face);
        }
    }
    return faces;
}

/** Whether Blender has to mix any of a model with what is behind it. */
export const isSeeThrough = (source: MeshSource): boolean =>
    drawnFaces(source).some((face) => alphaOf(source, face) < 255);

/** How high a model is where it stands, in tiles. */
export function heightOf({ verticesY, verticesCount }: MeshSource): number {
    const heights = Array.from({ length: verticesCount }, (_, i) => verticesY[i]);
    return (Math.max(...heights) - Math.min(...heights)) / UNITS_PER_TILE;
}

export const cornersOf = ({ indices1, indices2, indices3 }: MeshSource, face: number) => [
    indices1[face],
    indices2[face],
    indices3[face],
];

export const textureOf = ({ faceTextures }: MeshSource, face: number) =>
    faceTextures?.[face] ?? NO_TEXTURE;

/** Lit colours of the corners. What else the game keeps in these numbers is left out. */
export function lightsOf(source: MeshSource, face: number): number[] {
    const { faceColors1, faceColors2, faceColors3 } = source;
    const isFlat = faceColors3[face] === FLAT_SHADED;
    return [faceColors1, faceColors2, faceColors3].map(
        (colors) => (isFlat ? faceColors1 : colors)[face] & 0xffff,
    );
}

/** 0 to 255; textured faces are never see-through. */
export function alphaOf(source: MeshSource, face: number): number {
    const { faceAlphas } = source;
    return faceAlphas && textureOf(source, face) === NO_TEXTURE
        ? 255 - (faceAlphas[face] & 0xff)
        : 255;
}

/** Vertices in Blender's axes (x east, y north, z up), in tiles. */
export function toBlenderVertices(
    model: Pick<
        MeshSource,
        "verticesCount" | "verticesX" | "verticesY" | "verticesZ" | "contourVerticesY"
    >,
): Float32Array {
    const heights = model.contourVerticesY ?? model.verticesY;
    const vertices = new Float32Array(model.verticesCount * 3);
    for (let i = 0; i < model.verticesCount; i++) {
        vertices[i * 3] = model.verticesX[i] / UNITS_PER_TILE;
        vertices[i * 3 + 1] = model.verticesZ[i] / UNITS_PER_TILE;
        vertices[i * 3 + 2] = -heights[i] / UNITS_PER_TILE;
    }
    return vertices;
}
