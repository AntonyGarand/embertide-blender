import type { SceneFile } from "../exportRecording";
import { AreaExporter } from "../AreaExporter";
import { AreaMap } from "../AreaMap";
import { Library } from "../Library";
import { openGameCache } from "../gameCache";
import { TICKS_PER_SECOND } from "../units";
import { Stage, areaOf } from "./Stage";
import { createContext } from "../createContext";
import { sceneryOf } from "./sceneryOf";
import type { StageMap } from "./scenario";

export interface PlaceOptions {
    title: string;
    map: StageMap;
    cache: string;
    /** Path of the files to write, without extension. */
    output: string;
}

/** For how long things on the map keep moving: longer than anyone makes a scene. */
const SECONDS = 1200;
/** Everything north of this is under the ground or somewhere else without a sky. */
const LAST_SKY_Y = 4160;
const SKY = 0x9dbcd8;
const DARKNESS = 0x0a0a0c;

/** Writes the map of a part of the world, without anyone in it. */
export function exportPlace({ title, map, cache: directory, output }: PlaceOptions): SceneFile {
    const cache = openGameCache(directory);
    const library = new Library(cache, output);
    const stage = new Stage(map);
    stage.recording.skyColor.push(0, map.y < LAST_SKY_Y ? SKY : DARKNESS);
    stage.finish(SECONDS * TICKS_PER_SECOND);
    const area = areaOf(map, SECONDS * TICKS_PER_SECOND);
    const exporter = new AreaExporter(
        createContext(cache, library, stage.recording),
        area,
        new AreaMap(cache, area, sceneryOf(map)),
        { map: true, events: false, music: false },
    );
    return library.save({ title, truncated: false, areas: [exporter.export(title)] });
}
