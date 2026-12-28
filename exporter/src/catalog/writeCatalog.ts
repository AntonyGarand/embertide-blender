import fs from "fs";

import type { NpcType } from "../../vendor/rs/config/npctype/NpcType";
import type { SeqType } from "../../vendor/rs/config/seqtype/SeqType";
import type { GameCache } from "../gameCache";
import { isNamed } from "../models";
import { type InternalNames, loadInternalNames } from "./names";
import { slotOf } from "../stage/playerLook";
import { readPlaces } from "./places";
import { readSkeletons } from "./skeletons";

/** Goes up whenever what is written changes; the add-on checks it. */
export const CATALOG_VERSION = 2;

/** Its name is empty if players never see one. The animations are those it has by itself. */
type ModelEntry = [id: number, name: string, internalName: string, seqIds?: number[]];
type FileEntry = [id: number, name: string, internalName: string];
/** Animations with the same skeleton fit the same models; -1 if it isn't known. */
type AnimationEntry = [id: number, internalName: string, skeleton: number];

export interface Catalog {
    version: number;
    npc: ModelEntry[];
    scenery: ModelEntry[];
    item: ModelEntry[];
    effect: ModelEntry[];
    interface: FileEntry[];
    sprite: FileEntry[];
    texture: FileEntry[];
    sound: FileEntry[];
    music: FileEntry[];
    jingle: FileEntry[];
    /** Their number is the tile they are at: a plane, x and y of 2, 14 and 14 bits. */
    place: FileEntry[];
    animations: AnimationEntry[];
    /** The items that players can wear or hold. */
    wearable: number[];
}

/** Writes a list of everything there is to import. */
export async function writeCatalog(cache: GameCache, output: string): Promise<void> {
    const catalog = createCatalog(cache, await loadInternalNames());
    fs.writeFileSync(output, JSON.stringify(catalog));
}

function createCatalog(cache: GameCache, names: InternalNames): Catalog {
    const { files, music, textures } = cache;
    const listFiles = (ids: Iterable<number>, internal: string[]) =>
        Array.from(ids, (id): FileEntry => [id, "", internal[id] ?? ""]);
    return {
        version: CATALOG_VERSION,
        npc: listNpcs(cache, names.npc),
        scenery: listScenery(cache, names.scenery),
        item: listItems(cache),
        effect: listEffects(cache, names.effect),
        interface: listFiles(files.interfaces.getArchiveIds(), names.interface),
        sprite: listFiles(files.sprites.getArchiveIds(), names.sprite),
        texture: listFiles(textures.getTextureIds(), []),
        sound: listFiles(files.soundEffects.getArchiveIds(), names.sound),
        music: listFiles(files.musicTracks.getArchiveIds(), names.music).map(
            ([id, , internalName]) => [id, music.names.get(id) ?? "", internalName],
        ),
        jingle: listFiles(files.musicJingles.getArchiveIds(), names.jingle),
        place: listPlaces(cache),
        animations: listAnimations(cache, names.animation),
        wearable: loadAll(cache.objTypes)
            .filter((type) => slotOf(type) !== -1)
            .map(({ id }) => id),
    };
}

/** All of a kind; those that can't be read are left out. */
function loadAll<T>(loader: { getCount(): number; load(id: number): T }): T[] {
    return Array.from({ length: loader.getCount() }, (_, id) => id).flatMap((id) => {
        try {
            const type = loader.load(id);
            return type ? [type] : [];
        } catch {
            return [];
        }
    });
}

const nameOf = (name: string | undefined) => (isNamed(name) ? name : "");

function listNpcs({ npcTypes, vars }: GameCache, names: string[]): ModelEntry[] {
    return loadAll(npcTypes).flatMap((type): ModelEntry[] => {
        const shown = type.transforms ? type.transform(vars, npcTypes) : type;
        return shown?.modelIds
            ? [[type.id, nameOf(shown.name), names[type.id] ?? "", seqsOfNpc(shown)]]
            : [];
    });
}

/** How it stands, walks and runs; the first one is what it does most. */
function seqsOfNpc(type: NpcType): number[] {
    const seqs = [
        type.idleSeqId,
        type.walkSeqId,
        type.walkBackSeqId,
        type.walkLeftSeqId,
        type.walkRightSeqId,
        type.turnLeftSeqId,
        type.turnRightSeqId,
        type.runSeqId,
        type.crawlSeqId,
    ];
    return distinct(seqs);
}

function listScenery({ locTypes, vars }: GameCache, names: string[]): ModelEntry[] {
    return loadAll(locTypes).flatMap((type): ModelEntry[] => {
        const shown = type.transforms ? type.transform(vars, locTypes) : type;
        const seqIds = shown ? distinct([shown.seqId, ...(shown.randomSeqIds ?? [])]) : [];
        return shown?.models ? [[type.id, nameOf(shown.name), names[type.id] ?? "", seqIds]] : [];
    });
}

/** Without the notes and placeholders of items. */
function listItems({ objTypes }: GameCache): ModelEntry[] {
    return loadAll(objTypes).flatMap(({ id, name, model, noteTemplate, placeholderTemplate }) =>
        model !== undefined && noteTemplate === -1 && placeholderTemplate === -1
            ? [[id, nameOf(name), ""] as ModelEntry]
            : [],
    );
}

function listEffects({ spotAnimTypes }: GameCache, names: string[]): ModelEntry[] {
    return loadAll(spotAnimTypes).map(({ id, sequenceId }) => [
        id,
        "",
        names[id] ?? "",
        distinct([sequenceId]),
    ]);
}

/** By name. A few are on several maps, at the same tile. */
function listPlaces(cache: GameCache): FileEntry[] {
    const places = new Map(
        readPlaces(cache).map(({ name, map, plane, x, y }): [number, FileEntry] => {
            const tile = (plane << 28) | (x << 14) | y;
            return [tile, [tile, name, map]];
        }),
    );
    return [...places.values()].sort(([, a], [, b]) => a.localeCompare(b));
}

function listAnimations({ files, seqTypes }: GameCache, names: string[]): AnimationEntry[] {
    const all: SeqType[] = loadAll(seqTypes);
    const skeletons = readSkeletons(files.store, all);
    return all.map(({ id }) => [id, names[id] ?? "", skeletons.get(id) ?? -1]);
}

const distinct = (seqIds: number[]) => [...new Set(seqIds)].filter((id) => id >= 0);
