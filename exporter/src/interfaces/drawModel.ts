import { COSINE, SINE } from "../../vendor/rs/MathConstants";
import type { Model } from "../../vendor/rs/model/Model";
import type { TextureLoader } from "../../vendor/rs/texture/TextureLoader";
import { alphaOf, cornersOf, drawnFaces, lightsOf, textureOf } from "../MeshStore";
import type { Rectangle } from "../PictureStore";
import { type Rgb, paletteColor } from "../colors";
import type { Sprite } from "../sprites";

/** How a model is held in front of the camera; 2048 are a turn. */
export interface View {
    /** Moves it to the right, and down and away. */
    x: number;
    y: number;
    pitch: number;
    yaw: number;
    roll: number;
    /** How far away it is. */
    zoom: number;
    /** Moves it down before it is turned, for one that is held by its middle. */
    lift?: number;
    /** Without this, what is further away is smaller. */
    orthographic?: boolean;
}

interface Corner {
    x: number;
    y: number;
    depth: number;
}

/** Pixels that something takes up at a distance as long as itself. */
const SCALE = 512;
/** What is nearer isn't drawn. */
const NEAR = 50;
const TEXTURE_SIZE = 128;
/** The game's own setting for how bright models are; less is brighter. */
const BRIGHTNESS = 0.8;
/** Of a corner of a face with a texture. */
const FULL_LIGHT = 126;
/** Faces with these are drawn between others, depending on how far away they are. */
const FLOATING_PRIORITIES = [10, 11];
/** What floating faces are compared with, before the faces with a priority are drawn. */
const FLOATING_BEFORE = new Map([
    [0, [1, 2]],
    [3, [3, 4]],
    [5, [6, 8]],
]);

/**
 * Draws a model in the way the game does for its windows: from the back to the front,
 * and pixel by pixel. The room there is and the place of the pixels are from the middle.
 */
export function drawModel(
    model: Model,
    view: View,
    room: Rectangle,
    textures: TextureLoader,
): Sprite | undefined {
    const corners = project(model, view);
    const faces = drawnFaces(model)
        .map((face) => ({ face, corners: cornersOf(model, face).map((i) => corners[i]) }))
        .filter(({ corners }) => corners.every(isInFront) && doubleArea(corners) > 0);
    if (faces.length === 0) {
        return undefined;
    }
    const used = faces.flatMap(({ corners }) => corners);
    const left = Math.max(room[0], Math.min(...used.map(({ x }) => x)));
    const top = Math.max(room[1], Math.min(...used.map(({ y }) => y)));
    const right = Math.min(room[2], Math.max(...used.map(({ x }) => x)));
    const bottom = Math.min(room[3], Math.max(...used.map(({ y }) => y)));
    if (left >= right || top >= bottom) {
        return undefined;
    }
    const [width, height] = [right - left, bottom - top];
    const pixels = new Uint8Array(width * height * 4);
    const sprite = { width, height, left, top, pixelWidth: width, pixelHeight: height, pixels };
    for (const { face, corners } of inOrder(model, faces)) {
        fillFace(sprite, corners, colorsOf(model, face, textures), alphaOf(model, face) / 255);
    }
    return sprite;
}

const isInFront = ({ depth }: Corner) => depth > NEAR;

/** Above 0 for a face with its front to the camera. */
const doubleArea = ([a, b, c]: Corner[]) => (a.x - b.x) * (c.y - b.y) - (a.y - b.y) * (c.x - b.x);

/** Where the vertices are on the screen. */
function project(model: Model, view: View): Corner[] {
    const { pitch, yaw, roll, zoom, orthographic, lift = 0 } = view;
    const below = ((zoom * SINE[pitch & 2047]) >> 16) + view.y + lift;
    const away = ((zoom * COSINE[pitch & 2047]) >> 16) + view.y;
    return Array.from({ length: model.verticesCount }, (_, i) => {
        const [rolledX, rolledY] = turn(model.verticesX[i], model.verticesY[i], roll);
        const [turnedX, turnedZ] = turn(rolledX, model.verticesZ[i], yaw);
        const [down, depth] = turn(rolledY + below, turnedZ + away, -pitch);
        const distance = orthographic ? zoom : depth;
        return {
            x: Math.trunc(((turnedX + view.x) * SCALE) / distance),
            y: Math.trunc((down * SCALE) / distance),
            // Nothing is behind the camera if it has no place.
            depth: orthographic ? depth + zoom + NEAR : depth,
        };
    });
}

function turn(x: number, y: number, angle: number): [number, number] {
    const [sin, cos] = [SINE[angle & 2047], COSINE[angle & 2047]];
    return [(y * sin + x * cos) >> 16, (y * cos - x * sin) >> 16];
}

interface Face {
    face: number;
    corners: Corner[];
}

/** From the back to the front, but first by the priority that faces have. */
function inOrder({ faceRenderPriorities, priority }: Model, faces: Face[]): Face[] {
    const depthOf = ({ corners: [a, b, c] }: Face) => Math.trunc((a.depth + b.depth + c.depth) / 3);
    const sorted = [...faces].sort((a, b) => depthOf(b) - depthOf(a));
    if (!faceRenderPriorities) {
        return sorted;
    }
    const withPriority = (wanted: number) =>
        sorted.filter(({ face }) => (faceRenderPriorities[face] ?? priority) === wanted);
    const floating = FLOATING_PRIORITIES.flatMap(withPriority);
    let drawn = 0;
    const ordered: Face[] = [];
    for (let i = 0; i < FLOATING_PRIORITIES[0]; i++) {
        const compared = FLOATING_BEFORE.get(i)?.flatMap(withPriority);
        if (compared) {
            const sum = compared.reduce((sum, face) => sum + depthOf(face), 0);
            const average = compared.length > 0 ? sum / compared.length : 0;
            while (drawn < floating.length && depthOf(floating[drawn]) > average) {
                ordered.push(floating[drawn++]);
            }
        }
        ordered.push(...withPriority(i));
    }
    return [...ordered, ...floating.slice(drawn)];
}

/** Gives the colour at a place in a face, by how much of each corner is in it. */
type ColorAt = (parts: number[], corners: Corner[]) => Rgb | undefined;

function colorsOf(model: Model, face: number, textures: TextureLoader): ColorAt {
    const lights = lightsOf(model, face);
    const texture = textureOf(model, face);
    const { uvs } = model;
    if (texture < 0 || !uvs) {
        return (parts) => brighten(paletteColor(Math.trunc(mix(lights, parts))));
    }
    const texels = textures.getPixelsArgb(texture, TEXTURE_SIZE, true, BRIGHTNESS);
    const [us, vs] = [0, 1].map((k) => [0, 1, 2].map((i) => uvs[face * 6 + i * 2 + k]));
    return (parts, corners) => {
        // Straight lines in the texture stay straight when seen from the side.
        const shares = parts.map((part, i) => part / corners[i].depth);
        const whole = shares[0] + shares[1] + shares[2];
        const [column, row] = [us, vs].map((values) => {
            const place = mix(values, shares) / whole;
            return Math.trunc((place - Math.floor(place)) * TEXTURE_SIZE) % TEXTURE_SIZE;
        });
        const texel = texels[row * TEXTURE_SIZE + column];
        const light = Math.min(1, mix(lights, parts) / FULL_LIGHT);
        return texel >>> 24 === 0
            ? undefined
            : [((texel >> 16) & 255) * light, ((texel >> 8) & 255) * light, (texel & 255) * light];
    };
}

const mix = (values: number[], parts: number[]) =>
    values[0] * parts[0] + values[1] * parts[1] + values[2] * parts[2];

const brighten = ([red, green, blue]: Rgb): Rgb => [LIT[red], LIT[green], LIT[blue]];
const LIT = Array.from({ length: 256 }, (_, i) => 255 * (i / 255) ** BRIGHTNESS);

function fillFace(sprite: Sprite, corners: Corner[], colorAt: ColorAt, opacity: number): void {
    const { left, top, width, height, pixels } = sprite;
    const [a, b, c] = corners;
    const area = doubleArea(corners);
    const [xs, ys] = [corners.map(({ x }) => x), corners.map(({ y }) => y)];
    const firstX = Math.max(left, Math.min(...xs));
    const lastX = Math.min(left + width, Math.max(...xs));
    const lastY = Math.min(top + height, Math.max(...ys));
    for (let y = Math.max(top, Math.min(...ys)); y < lastY; y++) {
        for (let x = firstX; x < lastX; x++) {
            const distances = [side(b, c, x, y), side(c, a, x, y), side(a, b, x, y)];
            if (distances.includes(OUTSIDE)) {
                continue;
            }
            // How much of each corner is in the middle of the pixel.
            const color = colorAt(
                distances.map((distance) => distance / area),
                corners,
            );
            if (color) {
                blend(pixels, ((y - top) * width + x - left) * 4, color, opacity);
            }
        }
    }
}

const OUTSIDE = -1;

/** How far the middle of a pixel is on the side of a line that is in the face. */
function side(from: Corner, to: Corner, x: number, y: number): number {
    const [right, down] = [to.x - from.x, to.y - from.y];
    const distance = (x + 0.5 - from.x) * down - (y + 0.5 - from.y) * right;
    // What is on the line between two faces is only in one of them.
    const isInside = distance > 0 || (distance === 0 && (down > 0 || (down === 0 && right > 0)));
    return isInside ? distance : OUTSIDE;
}

function blend(pixels: Uint8Array, at: number, color: Rgb, opacity: number): void {
    const behind = (pixels[at + 3] / 255) * (1 - opacity);
    const total = opacity + behind;
    for (let k = 0; k < 3; k++) {
        pixels[at + k] = Math.round((color[k] * opacity + pixels[at + k] * behind) / total);
    }
    pixels[at + 3] = Math.round(total * 255);
}
