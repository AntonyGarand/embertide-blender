import fs from "fs";

import type { Recording } from "../vendor/mapviewer/replay/Recording";
import { readRecording } from "../vendor/mapviewer/replay/RecordingReader";
import { ReplayPlayer } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { Camera } from "../vendor/mapviewer/Camera";
import { AreaData, AreaExporter } from "./AreaExporter";
import { BinaryWriter } from "./BinaryWriter";
import { MeshData, MeshStore, TextureData } from "./MeshStore";
import { AtlasData, PictureData, PictureStore } from "./PictureStore";
import { RigData, RigStore } from "./RigStore";
import { splitAreas } from "./areas";
import type { ExportContext } from "./context";
import { openGameCache } from "./gameCache";
import { TICKS_PER_SECOND } from "./units";

/** Goes up whenever what is written changes; the add-on checks it. */
export const FORMAT_VERSION = 3;

export interface SceneFile {
    version: number;
    title: string;
    revision: number;
    ticksPerSecond: number;
    /** The recording ended in the middle of being written. */
    truncated: boolean;
    areas: AreaData[];
    meshes: MeshData[];
    textures: TextureData[];
    rigs: RigData[];
    /** What overlays show, and the image their parts are in. */
    pictures: PictureData[];
    atlas: AtlasData | null;
}

export interface ExportOptions {
    recording: string;
    cache: string;
    /** Path of the files to write, without extension. */
    output: string;
    /** Only this area, counted from 1. */
    area?: number;
}

export const openRecording = (path: string): Promise<Recording> =>
    readRecording(new Blob([fs.readFileSync(path)]));

export async function exportRecording(options: ExportOptions): Promise<SceneFile> {
    const recording = await openRecording(options.recording);
    const cache = openGameCache(options.cache, recording.revision);

    const out = new BinaryWriter();
    const meshes = new MeshStore(out, cache.textures);
    const context: ExportContext = {
        cache,
        recording,
        // It only moves a camera when it is told to update.
        player: new ReplayPlayer(recording, cache.npcTypes, {
            pos: [0, 0, 0],
        } as unknown as Camera),
        meshes,
        rigs: new RigStore(cache, meshes, out),
        out,
        pictures: new PictureStore(out),
    };

    const areas = splitAreas(recording);
    if (options.area !== undefined && !areas[options.area - 1]) {
        throw new Error(`There is no area ${options.area}: the recording has ${areas.length}.`);
    }
    const exported = areas.flatMap((area, i) => {
        if (options.area !== undefined && options.area !== i + 1) {
            return [];
        }
        const name = areas.length > 1 ? `Area ${i + 1} (${clock(area.firstTick)})` : "Replay";
        return [new AreaExporter(context, area).export(name)];
    });

    const scene: SceneFile = {
        version: FORMAT_VERSION,
        title: titleOf(recording),
        revision: recording.revision,
        ticksPerSecond: TICKS_PER_SECOND,
        truncated: recording.truncated,
        areas: exported,
        rigs: context.rigs.write(),
        meshes: meshes.meshes,
        textures: meshes.writeTextures(),
        pictures: context.pictures.pictures,
        atlas: context.pictures.writeAtlas(),
    };
    fs.writeFileSync(`${options.output}.bin`, out.toBuffer());
    fs.writeFileSync(`${options.output}.json`, JSON.stringify(scene));
    return scene;
}

function titleOf({ title }: Recording): string {
    return title || "Replay";
}

function clock(tick: number): string {
    const seconds = Math.floor(tick / TICKS_PER_SECOND);
    return `${Math.floor(seconds / 60)}.${String(seconds % 60).padStart(2, "0")}`;
}
