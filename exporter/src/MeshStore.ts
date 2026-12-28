import type { Model } from "../vendor/rs/model/Model";
import type { TextureLoader } from "../vendor/rs/texture/TextureLoader";
import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import { Rgb, WHITE, paletteColor, textureLight } from "./colors";

const UNITS_PER_TILE = 128;
const TEXTURE_SIZE = 128;
/** In place of a face's third colour: the first one counts for all corners. */
const FLAT_SHADED = -1;
/** In place of a face's third colour: the face isn't drawn. */
const HIDDEN = -2;

/** What a mesh is made from: a model, or terrain put together to look like one. */
export type MeshSource = Pick<
    Model,
    | "verticesCount"
    | "faceCount"
    | "faceTextures"
    | "faceAlphas"
    | "uvs"
    | "contourVerticesY"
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
}

export interface MeshOptions {
    /** Take colours without light from the corners rather than the face. */
    smoothColors?: boolean;
    /** Keep faces that start out invisible, as an animation can show them. */
    keepInvisible?: boolean;
}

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
    /** Which face of its model each face of a mesh is. */
    readonly sourceFaces: number[][] = [];
    private readonly usedTextures = new Set<number>();

    constructor(
        private readonly out: BinaryWriter,
        private readonly textures: TextureLoader,
    ) {}

    /** Index of the new mesh, or -1 if there is nothing to see. */
    add(name: string, source: MeshSource, options: MeshOptions = {}): number {
        const indices: number[] = [];
        const uvs: number[] = [];
        const albedo: number[] = [];
        const shaded: number[] = [];
        const faceTextures: number[] = [];
        const sourceFaces: number[] = [];

        for (let i = 0; i < source.faceCount; i++) {
            const corners = [source.indices1[i], source.indices2[i], source.indices3[i]];
            const third = source.faceColors3[i];
            if (third === HIDDEN || new Set(corners).size < 3) {
                continue;
            }
            const texture = source.faceTextures?.[i] ?? -1;
            const alpha =
                texture === -1 && source.faceAlphas ? 255 - (source.faceAlphas[i] & 0xff) : 255;
            if (alpha <= 1 && !options.keepInvisible) {
                continue;
            }
            indices.push(...corners);
            sourceFaces.push(i);
            faceTextures.push(texture);
            for (let k = 0; k < 6; k++) {
                uvs.push(source.uvs?.[i * 6 + k] ?? 0);
            }

            const lit = [source.faceColors1[i], source.faceColors2[i], third];
            for (let corner = 0; corner < 3; corner++) {
                const light = third === FLAT_SHADED ? lit[0] : lit[corner];
                let color: Rgb = WHITE;
                if (texture === -1) {
                    color = paletteColor(options.smoothColors ? light : source.faceColors[i]);
                }
                albedo.push(...color, alpha);
                shaded.push(
                    ...(texture === -1 ? paletteColor(light) : textureLight(light)),
                    alpha,
                );
            }
        }
        if (indices.length === 0) {
            return -1;
        }

        faceTextures.filter((id) => id !== -1).forEach((id) => this.usedTextures.add(id));
        this.sourceFaces.push(sourceFaces);
        return (
            this.meshes.push({
                name,
                vertices: this.out.floats(toBlenderVertices(source)),
                faces: this.out.ints(indices),
                uvs: faceTextures.some((id) => id !== -1) ? this.out.floats(uvs) : null,
                albedo: this.out.bytes(albedo),
                shaded: this.out.bytes(shaded),
                textures: this.out.ints(faceTextures),
            }) - 1
        );
    }

    writeTextures(): TextureData[] {
        return [...this.usedTextures].map((id) => {
            const argb = this.textures.getPixelsArgb(id, TEXTURE_SIZE, true, 1);
            const { animU, animV } = this.textures.getMaterial(id);
            return {
                id,
                size: TEXTURE_SIZE,
                pixels: this.out.bytes(
                    Array.from(argb).flatMap((c) => [
                        (c >> 16) & 0xff,
                        (c >> 8) & 0xff,
                        c & 0xff,
                        c >>> 24,
                    ]),
                ),
                transparent: this.textures.isTransparent(id),
                speed: [animU, animV],
            };
        });
    }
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
