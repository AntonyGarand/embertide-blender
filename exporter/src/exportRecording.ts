import fs from "fs";

import type { Camera } from "../vendor/mapviewer/Camera";
import type { Recording } from "../vendor/mapviewer/replay/Recording";
import { readRecording } from "../vendor/mapviewer/replay/RecordingReader";
import { ReplayPlayer } from "../vendor/mapviewer/replay/ReplayPlayer";
import { type AreaData, AreaExporter } from "./AreaExporter";
import { Library, type LibraryData } from "./Library";
import { splitAreas } from "./areas";
import type { ExportContext } from "./context";
import { openGameCache } from "./gameCache";
import { TICKS_PER_SECOND } from "./units";

export interface SceneFile extends LibraryData {
    title: string;
    /** The recording ended in the middle of being written. */
    truncated: boolean;
    areas: AreaData[];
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
    const library = new Library(cache, options.output);
    const context: ExportContext = {
        ...library,
        cache,
        recording,
        // It only moves a camera when it is told to update.
        player: new ReplayPlayer(recording, cache.npcTypes, {
            pos: [0, 0, 0],
        } as unknown as Camera),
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
    return library.save({
        title: recording.title || "Replay",
        truncated: recording.truncated,
        areas: exported,
    });
}

function clock(tick: number): string {
    const seconds = Math.floor(tick / TICKS_PER_SECOND);
    return `${Math.floor(seconds / 60)}.${String(seconds % 60).padStart(2, "0")}`;
}
