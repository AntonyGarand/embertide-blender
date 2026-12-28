import { LocModelType } from "../../vendor/rs/config/loctype/LocModelType";
import { getLocSize } from "../../vendor/rs/scene/RecordedScene";
import type { MeshSource } from "../MeshStore";
import type { RigSource } from "../RigStore";
import { Library, type LibraryData } from "../Library";
import { movePart, shownPart } from "../PictureStore";
import { type GameCache, openGameCache } from "../gameCache";
import { paintInterface } from "../interfaces/paintInterface";
import { UNITS_PER_TILE } from "../units";
import { itemSource, locShape, modelSource, npcSource, spotAnimSource } from "../models";
import { type InternalNames, loadInternalNames } from "./names";

export const ASSET_KINDS = [
    "npc",
    "scenery",
    "item",
    "effect",
    "model",
    "interface",
    "sprite",
    "texture",
    "sound",
    "music",
    "jingle",
] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export interface AssetOptions {
    kind: AssetKind;
    id: number;
    /** What a model should be able to play. */
    seqIds: number[];
    cache: string;
    /** Path of the files to write, without extension. */
    output: string;
}

export interface AssetFile extends LibraryData {
    parts: AssetPart[];
    animations: AssetAnimation[];
    /** Of an object of the map: its shape, as the game numbers those, and its tiles. */
    loc: { type: LocModelType; width: number; depth: number } | null;
}

/** Something to look at: a model that can move, one that can't, or a flat picture. */
export interface AssetPart {
    name: string;
    rig?: number;
    mesh?: number;
    picture?: number;
    /** Of a picture: pixels to the right, down and to the front. */
    offset?: [number, number, number];
}

interface AssetAnimation {
    seqId: number;
    name: string;
    sounds: { sound: number; tick: number }[];
}

/** Pixels between the pictures of a set. */
const SPRITE_GAP = 4;
/** The first that an object has is the one to show. */
const PREFERRED_SHAPES = [
    LocModelType.NORMAL,
    LocModelType.NORMAL_DIAGIONAL,
    LocModelType.WALL,
    LocModelType.WALL_DECORATION_INSIDE,
    LocModelType.FLOOR_DECORATION,
];

/** Writes one thing from the catalogue. */
export async function exportAsset({
    kind,
    id,
    seqIds,
    cache: directory,
    output,
}: AssetOptions): Promise<AssetFile> {
    const cache = openGameCache(directory);
    const library = new Library(cache, output);
    const names = await loadInternalNames();
    const parts = exportParts(cache, library, names, { kind, id, seqIds });
    if (parts.length === 0 && library.sounds.sounds.length === 0) {
        const reason = kind === "interface" ? "waits for the server to fill it" : "is empty";
        throw new Error(`There is nothing to import: ${kind} ${id} ${reason}`);
    }
    return library.save({
        parts,
        animations: describeAnimations(cache, library, names, seqIds),
        loc: kind === "scenery" ? describeLoc(cache, id) : null,
    });
}

function exportParts(
    cache: GameCache,
    library: Library,
    names: InternalNames,
    { kind, id, seqIds }: Pick<AssetOptions, "kind" | "id" | "seqIds">,
): AssetPart[] {
    switch (kind) {
        case "npc":
        case "scenery":
        case "item":
        case "effect":
        case "model": {
            const source = sourceOf(cache, kind, id, seqIds.length > 0);
            return source ? exportModel(library, source, seqIds) : [];
        }
        case "interface":
            return exportInterface(cache, library, names, id);
        case "sprite":
            return exportSprites(cache, library, id);
        case "texture": {
            const name = `Texture ${id}`;
            const mesh = library.meshes.add(name, [{ source: texturedSquare(id) }]);
            return [{ name, mesh }];
        }
        case "sound":
            library.sounds.effect(id, names.sound[id] || undefined);
            return [];
        case "music":
            library.sounds.track(id);
            return [];
        case "jingle":
            library.sounds.jingle(id, names.jingle[id] || `Jingle ${id}`);
            return [];
    }
}

function sourceOf(
    cache: GameCache,
    kind: "npc" | "scenery" | "item" | "effect" | "model",
    id: number,
    isAnimated: boolean,
): RigSource | undefined {
    switch (kind) {
        case "npc":
            return npcSource(cache, id);
        case "scenery": {
            return locShape(cache, id, shapeOf(cache, id), 0, () => isAnimated)?.source;
        }
        case "item":
            return itemSource(cache, id);
        case "effect":
            return spotAnimSource(cache, cache.spotAnimTypes.load(id));
        case "model":
            return modelSource(cache, id);
    }
}

function shapeOf({ locTypes, vars }: GameCache, id: number): LocModelType {
    const type = locTypes.load(id);
    const types = (type.transforms ? type.transform(vars, locTypes) : type)?.types;
    return (
        PREFERRED_SHAPES.find((shape) => !types || types.includes(shape)) ??
        types?.[0] ??
        LocModelType.NORMAL
    );
}

function describeLoc(cache: GameCache, id: number): AssetFile["loc"] {
    const [width, depth] = getLocSize(cache.locTypes.load(id), 0);
    return { type: shapeOf(cache, id), width, depth };
}

/** There are two if its animations are of both kinds, as those have different bones. */
function exportModel({ rigs }: Library, source: RigSource, seqIds: number[]): AssetPart[] {
    const used = (seqIds.length > 0 ? seqIds : [-1]).map((seqId) => rigs.use(source, seqId));
    return [...new Set(used)]
        .filter((rig) => rig !== undefined)
        .map((rig) => ({ name: source.name, rig }));
}

/** A picture for each of its components, in their places. */
function exportInterface(
    cache: GameCache,
    { pictures }: Library,
    names: InternalNames,
    id: number,
): AssetPart[] {
    return paintInterface(cache, id, names.interface[id] ?? "").map(({ component, parts }) => {
        const shown = parts.map(shownPart);
        const left = Math.min(...shown.map(([left]) => left));
        const top = Math.min(...shown.map(([, top]) => top));
        const number = component.id & 0xffff;
        return {
            name: names.component[id]?.[number] || `Component ${number}`,
            picture: pictures.get(`component:${component.id}`, () =>
                parts.map((part) => movePart(part, -left, -top)),
            ),
            offset: [left, top, 0],
        };
    });
}

/** All pictures of a set, next to each other. */
function exportSprites(cache: GameCache, { pictures }: Library, id: number): AssetPart[] {
    const sprites = cache.sprites.getAll(id);
    let left = 0;
    return sprites.flatMap((sprite, frame) => {
        const picture = pictures.get(`sprite:${id}:${frame}`, () => [
            { sprite, x: 0, y: 0, layer: 0 },
        ]);
        if (picture === -1) {
            return [];
        }
        const name = sprites.length > 1 ? `Sprite ${id}, ${frame}` : `Sprite ${id}`;
        const part: AssetPart = { name, picture, offset: [left, 0, 0] };
        left += sprite.width + SPRITE_GAP;
        return [part];
    });
}

/** Upright and as big as a tile, with its front to the south. */
function texturedSquare(texture: number): MeshSource {
    const [half, size] = [UNITS_PER_TILE / 2, UNITS_PER_TILE];
    return {
        verticesCount: 4,
        verticesX: [-half, half, half, -half],
        verticesY: [0, 0, -size, -size],
        verticesZ: [0, 0, 0, 0],
        contourVerticesY: undefined,
        faceCount: 2,
        indices1: [0, 0],
        indices2: [1, 2],
        indices3: [2, 3],
        faceTextures: Int16Array.of(texture, texture),
        faceAlphas: new Int8Array(2),
        uvs: Float32Array.of(0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0),
        ...{ faceColors: WHITE, faceColors1: WHITE, faceColors2: WHITE, faceColors3: WHITE },
    };
}

/** The lightest that a textured face can be. */
const WHITE = [127, 127];

function describeAnimations(
    cache: GameCache,
    { rigs, sounds }: Library,
    names: InternalNames,
    seqIds: number[],
): AssetAnimation[] {
    return seqIds.map((seqId) => {
        const { frameSounds } = cache.seqTypes.load(seqId);
        const starts = rigs.timing(seqId)?.starts ?? [];
        return {
            seqId,
            name: names.animation[seqId] || `Animation ${seqId}`,
            sounds: [...(frameSounds ?? [])].flatMap(([frame, effects]) =>
                effects
                    .map(({ id }) => ({ sound: sounds.effect(id), tick: starts[frame] ?? 0 }))
                    .filter(({ sound }) => sound !== -1),
            ),
        };
    });
}
