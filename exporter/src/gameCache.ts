import fs from "fs";
import path from "path";

import { CacheFiles } from "../vendor/rs/cache/CacheFiles";
import type { CacheInfo } from "../vendor/rs/cache/CacheInfo";
import { CacheSystem } from "../vendor/rs/cache/CacheSystem";
import { IndexType } from "../vendor/rs/cache/IndexType";
import { getCacheLoaderFactory } from "../vendor/rs/cache/loader/CacheLoaderFactory";
import { LocModelLoader } from "../vendor/rs/config/loctype/LocModelLoader";
import { NpcModelLoader } from "../vendor/rs/config/npctype/NpcModelLoader";
import { ObjModelLoader } from "../vendor/rs/config/objtype/ObjModelLoader";
import { VarManager } from "../vendor/rs/config/vartype/VarManager";
import { PlayerModelLoader } from "../vendor/rs/player/PlayerModelLoader";
import { SceneBuilder } from "../vendor/rs/scene/SceneBuilder";
import { readHealthBars, readHitsplats } from "./overheadTypes";
import { FontStore, SpriteStore } from "./sprites";

const FILE_PREFIX = "main_file_cache.";
/** An index entry; the client leaves shorter files for indices it doesn't use. */
const MIN_FILE_BYTES = 6;

export type GameCache = ReturnType<typeof openGameCache>;

/**
 * Opens the files the game client keeps on disk. They don't say which revision
 * of the game they are, so that has to come from the recording.
 */
export function openGameCache(directory: string, revision: number) {
    const files = new Map<string, ArrayBuffer>();
    const names = fs.existsSync(directory) ? fs.readdirSync(directory) : [];
    for (const name of names) {
        if (!name.startsWith(FILE_PREFIX)) {
            continue;
        }
        const data = fs.readFileSync(path.join(directory, name));
        if (data.byteLength >= MIN_FILE_BYTES) {
            const copy = new ArrayBuffer(data.byteLength);
            new Uint8Array(copy).set(data);
            files.set(name, copy);
        }
    }
    if (!files.has(FILE_PREFIX + "dat2")) {
        throw new Error(`No game cache in ${directory}: ${FILE_PREFIX}dat2 is missing`);
    }

    const info: CacheInfo = {
        name: path.basename(directory),
        game: "oldschool",
        environment: "live",
        revision,
        timestamp: "",
        size: 0,
    };
    const system = CacheSystem.fromFiles("dat2", new CacheFiles(files));
    const factory = getCacheLoaderFactory(info, system);

    const locTypes = factory.getLocTypeLoader();
    const npcTypes = factory.getNpcTypeLoader();
    const objTypes = factory.getObjTypeLoader();
    const seqTypes = factory.getSeqTypeLoader();
    const spotAnimTypes = factory.getSpotAnimTypeLoader();
    const models = factory.getModelLoader();
    const textures = factory.getTextureLoader();
    const seqFrames = factory.getSeqFrameLoader();
    const skeletalSeqs = factory.getSkeletalSeqLoader();
    const vars = new VarManager(factory.getVarBitTypeLoader());

    const configs = system.getIndex(IndexType.DAT2.configs);
    const sprites = new SpriteStore(system.getIndex(IndexType.DAT2.sprites));

    const locModels = new LocModelLoader(
        locTypes,
        models,
        textures,
        seqTypes,
        seqFrames,
        skeletalSeqs,
    );
    return {
        locTypes,
        npcTypes,
        objTypes,
        seqTypes,
        spotAnimTypes,
        textures,
        seqFrames,
        skeletalSeqs,
        vars,
        sprites,
        fonts: new FontStore(system.getIndex(IndexType.DAT2.fonts), sprites),
        hitsplats: readHitsplats(configs),
        healthBars: readHealthBars(configs),
        locModels,
        npcModels: new NpcModelLoader(
            npcTypes,
            models,
            textures,
            seqTypes,
            seqFrames,
            skeletalSeqs,
            vars,
        ),
        objModels: new ObjModelLoader(objTypes, models, textures),
        playerModels: new PlayerModelLoader(
            factory.getIdkTypeLoader(),
            objTypes,
            models,
            textures,
            seqTypes,
            seqFrames,
            skeletalSeqs,
            false,
        ),
        sceneBuilder: new SceneBuilder(
            info,
            factory.getMapFileLoader(),
            factory.getUnderlayTypeLoader(),
            factory.getOverlayTypeLoader(),
            locTypes,
            locModels,
            // Map files are no longer encrypted.
            new Map(),
        ),
    };
}
