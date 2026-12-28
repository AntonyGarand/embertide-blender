import fs from "fs";

import { BinaryWriter } from "./BinaryWriter";
import { type MeshData, MeshStore, type TextureData } from "./MeshStore";
import { type AtlasData, type PictureData, PictureStore } from "./PictureStore";
import { type RigData, RigStore } from "./RigStore";
import { type SoundData, SoundStore } from "./audio/SoundStore";
import type { GameCache } from "./gameCache";
import { TICKS_PER_SECOND } from "./units";

/** Goes up whenever what is written changes; the add-on checks it. */
export const FORMAT_VERSION = 6;

export interface LibraryData {
    version: number;
    ticksPerSecond: number;
    meshes: MeshData[];
    textures: TextureData[];
    rigs: RigData[];
    /** What overlays and interfaces show, and the image their parts are in. */
    pictures: PictureData[];
    atlas: AtlasData | null;
    /** Their files are in a folder next to this one. */
    sounds: SoundData[];
}

/** Everything that is written once, however often it is used. */
export class Library {
    readonly out = new BinaryWriter();
    readonly meshes: MeshStore;
    readonly rigs: RigStore;
    readonly pictures: PictureStore;
    readonly sounds: SoundStore;

    /** @param output Path of the files to write, without extension. */
    constructor(
        cache: GameCache,
        private readonly output: string,
    ) {
        this.meshes = new MeshStore(this.out, cache.textures);
        this.rigs = new RigStore(cache, this.meshes, this.out);
        this.pictures = new PictureStore(this.out);
        this.sounds = new SoundStore(cache, `${output}.sounds`);
    }

    /** Writes the files, with what uses all of this. */
    save<T extends object>(content: T): T & LibraryData {
        const file = {
            version: FORMAT_VERSION,
            ticksPerSecond: TICKS_PER_SECOND,
            ...content,
            rigs: this.rigs.write(),
            meshes: this.meshes.meshes,
            textures: this.meshes.writeTextures(),
            pictures: this.pictures.pictures,
            atlas: this.pictures.writeAtlas(),
            sounds: this.sounds.sounds,
        };
        this.sounds.writeMusic();
        fs.writeFileSync(`${this.output}.bin`, this.out.toBuffer());
        fs.writeFileSync(`${this.output}.json`, JSON.stringify(file));
        return file;
    }
}
