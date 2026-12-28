import fs from "fs";

import type { LocType } from "../../vendor/rs/config/loctype/LocType";
import type { NpcType } from "../../vendor/rs/config/npctype/NpcType";
import type { SeqType } from "../../vendor/rs/config/seqtype/SeqType";
import type { GameCache } from "../gameCache";
import { isNamed } from "../models";
import { slotOf } from "../stage/playerLook";
import { Outcomes } from "./Outcomes";
import { type InternalNames, loadInternalNames } from "./names";
import { readPlaces } from "./places";
import { readSkeletons } from "./skeletons";

/** Goes up whenever what is written changes; the add-on checks it. */
export const CATALOG_VERSION = 3;

/** Its name is empty if players never see one. The animations are those it has by itself. */
type ModelEntry = [
    id: number,
    name: string,
    internalName: string,
    seqIds?: number[],
    actions?: Action[],
];
/** From the menu of something, and the ID of what it turns into: see `Outcomes`. */
type Action = [name: string, into: number];
type FileEntry = [id: number, name: string, internalName: string];
/** Animations with the same skeleton fit the same models; -1 if it isn't known. */
type AnimationEntry = [id: number, internalName: string, skeleton: number];

export interface Catalog {
    version: number;
    npc: ModelEntry[];
    scenery: ModelEntry[];
    item: ModelEntry[];
    effect: ModelEntry[];
    /** Called after what they are of, as they have no names. */
    model: FileEntry[];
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
    /** Where NPCs are: ID, x, y and plane. */
    spawns: [npc: number, x: number, y: number, plane: number][];
}

/** Writes a list of everything there is to import. */
export async function writeCatalog(cache: GameCache, output: string): Promise<void> {
    const { default: spawns } = await import("../../data/spawns.json");
    const catalog = createCatalog(cache, await loadInternalNames(), spawns);
    fs.writeFileSync(output, JSON.stringify(catalog));
}

function createCatalog(cache: GameCache, names: InternalNames, spawns: number[][]): Catalog {
    const { files, music, textures } = cache;
    const listFiles = (ids: Iterable<number>, internal: string[]) =>
        Array.from(ids, (id): FileEntry => [id, "", internal[id] ?? ""]);
    const npcs = listNpcs(cache, names.npc);
    return {
        version: CATALOG_VERSION,
        npc: npcs,
        scenery: listScenery(cache, names.scenery),
        item: listItems(cache),
        effect: listEffects(cache, names.effect),
        model: listFiles(files.models.getArchiveIds(), usersOfModels(cache)),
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
        spawns: listSpawns(spawns, new Set(npcs.map(([id]) => id))),
    };
}

/** Without those of NPCs that aren't in the game's files yet, or that have no model. */
function listSpawns(rows: number[][], npcs: Set<number>): Catalog["spawns"] {
    return rows
        .filter(([npc]) => npcs.has(npc))
        .flatMap(([npc, ...places]) =>
            Array.from({ length: places.length / 3 }, (_, i): Catalog["spawns"][number] => {
                const [x, y, plane] = places.slice(i * 3);
                return [npc, x, y, plane];
            }),
        );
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
        if (!shown?.modelIds) {
            return [];
        }
        const actions = actionsOf(shown).map((action): Action => [action, type.id]);
        const name = nameOf(shown.name);
        return [[type.id, name, names[type.id] ?? "", seqsOfNpc(shown), actions]];
    });
}

const actionsOf = ({ actions }: NpcType | LocType) => (actions ?? []).filter(Boolean);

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
    const types = loadAll(locTypes);
    const outcomes = new Outcomes(types, names);
    return types.flatMap((type): ModelEntry[] => {
        const shown = type.transforms ? type.transform(vars, locTypes) : type;
        if (!shown?.models) {
            return [];
        }
        const seqIds = distinct([shown.seqId, ...(shown.randomSeqIds ?? [])]);
        const actions = actionsOf(shown).map((action): Action => {
            const into = outcomes.of(shown, action);
            return [action, into === shown.id ? type.id : into];
        });
        return [[type.id, nameOf(shown.name), names[type.id] ?? "", seqIds, actions]];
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

/** By the number of a model: the first thing with a name that it is of. */
function usersOfModels({ npcTypes, objTypes, locTypes }: GameCache): string[] {
    const users: string[] = [];
    const note = (name: string | undefined, models: readonly (number | undefined)[] = []) => {
        for (const id of models) {
            if (id !== undefined && isNamed(name)) {
                users[id] ??= name;
            }
        }
    };
    for (const { name, modelIds, chatheadModelIds } of loadAll(npcTypes)) {
        note(name, modelIds);
        note(name && `${name}, head`, chatheadModelIds);
    }
    for (const item of loadAll(objTypes)) {
        const { name } = item;
        note(name, [item.model]);
        note(name && `${name}, worn`, [item.maleModel, item.maleModel1, item.maleModel2]);
        note(name && `${name}, worn`, [item.femaleModel, item.femaleModel1, item.femaleModel2]);
        note(name && `${name}, head`, [item.maleHeadModel, item.maleHeadModel2]);
        note(name && `${name}, head`, [item.femaleHeadModel, item.femaleHeadModel2]);
    }
    for (const { name, models } of loadAll(locTypes)) {
        note(name, models?.flat());
    }
    return users;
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
