import path from "path";

import type { CacheInfo } from "../vendor/rs/cache/CacheInfo";
import { IndexType } from "../vendor/rs/cache/IndexType";
import { getCacheLoaderFactory } from "../vendor/rs/cache/loader/CacheLoaderFactory";
import { LocModelLoader } from "../vendor/rs/config/loctype/LocModelLoader";
import { NpcModelLoader } from "../vendor/rs/config/npctype/NpcModelLoader";
import { ObjModelLoader } from "../vendor/rs/config/objtype/ObjModelLoader";
import { VarManager } from "../vendor/rs/config/vartype/VarManager";
import { PlayerModelLoader } from "../vendor/rs/player/PlayerModelLoader";
import { SceneBuilder } from "../vendor/rs/scene/SceneBuilder";
import { FileStore } from "./FileStore";
import { GameData } from "./GameData";
import { MusicLibrary } from "./audio/MusicLibrary";
import { MusicSynth } from "./audio/MusicSynth";
import { Scores } from "./audio/Scores";
import { SoundLoader } from "./audio/SoundLoader";
import { readHealthBars, readHitsplats } from "./overheadTypes";
import { FontStore, SpriteStore } from "./sprites";

export type GameCache = ReturnType<typeof openGameCache>;

/** The newest revision of the game that the readers were made for. */
const LATEST_REVISION = 243;

/**
 * Opens the files the game client keeps on disk. They don't say which revision
 * of the game they are, so that has to come from the recording if there is one.
 */
export function openGameCache(directory: string, revision = LATEST_REVISION) {
    const info: CacheInfo = {
        name: path.basename(directory),
        game: "oldschool",
        environment: "live",
        revision,
        timestamp: "",
        size: 0,
    };
    const store = new FileStore(directory);
    const { system } = store;
    const factory = getCacheLoaderFactory(info, system);

    const locTypes = factory.getLocTypeLoader();
    const npcTypes = factory.getNpcTypeLoader();
    const objTypes = factory.getObjTypeLoader();
    const seqTypes = factory.getSeqTypeLoader();
    const idkTypes = factory.getIdkTypeLoader();
    const spotAnimTypes = factory.getSpotAnimTypeLoader();
    const models = factory.getModelLoader();
    const textures = factory.getTextureLoader();
    const seqFrames = factory.getSeqFrameLoader();
    const skeletalSeqs = factory.getSkeletalSeqLoader();
    const vars = new VarManager(factory.getVarBitTypeLoader());

    const configs = system.getIndex(IndexType.DAT2.configs);
    const indexOf = (name: keyof typeof IndexType.DAT2) => system.getIndex(IndexType.DAT2[name]);
    const files = {
        store,
        models: indexOf("models"),
        interfaces: indexOf("interfaces"),
        scripts: indexOf("clientScript"),
        sprites: indexOf("sprites"),
        soundEffects: indexOf("soundEffects"),
        musicTracks: indexOf("musicTracks"),
        musicJingles: indexOf("musicJingles"),
    };
    const data = new GameData(configs);
    const sprites = new SpriteStore(files.sprites);
    const sounds = new SoundLoader(files.soundEffects, indexOf("musicSamples"));
    const synth = new MusicSynth(indexOf("musicPatches"), sounds);

    const locModels = new LocModelLoader(
        locTypes,
        models,
        textures,
        seqTypes,
        seqFrames,
        skeletalSeqs,
    );
    return {
        /** To read what there is no loader for. */
        files,
        data,
        locTypes,
        npcTypes,
        objTypes,
        seqTypes,
        idkTypes,
        spotAnimTypes,
        models,
        textures,
        seqFrames,
        skeletalSeqs,
        vars,
        sprites,
        fonts: new FontStore(indexOf("fonts"), sprites),
        sounds,
        music: new MusicLibrary(files.musicTracks, synth, data),
        jingles: new Scores(files.musicJingles, synth),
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
            idkTypes,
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
