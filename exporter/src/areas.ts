import type { Recording } from "../vendor/mapviewer/replay/Recording";
import { SCENE_SIZE } from "../vendor/mapviewer/replay/SceneRegion";

export const TICKS_PER_SECOND = 50;
/** Longest side of the map that is built at once, in tiles. */
const MAX_AREA_SIZE = 320;

/** A stretch of the recording in one part of the world. */
export interface Area {
    /** The recording's scene it is in. */
    scene: number;
    instance: boolean;
    /** Client ticks from the start of the recording; the last one is included. */
    firstTick: number;
    lastTick: number;
    /** South-west tile, and size in tiles. */
    baseX: number;
    baseY: number;
    sizeX: number;
    sizeY: number;
}

/** The first tick at or after a time. */
const firstTickAt = (seconds: number) =>
    Math.max(0, Math.ceil(seconds * TICKS_PER_SECOND - 1e-6));

/**
 * Divides a recording into areas. The client loads the map piece by piece while
 * someone walks; the pieces are one area until they get too far apart.
 */
export function splitAreas(recording: Recording): Area[] {
    const areas: Area[] = [];
    const { scenes, duration } = recording;
    scenes.forEach((scene, index) => {
        const { times, values } = scene.regions;
        const first = areas.length;
        values.forEach(({ baseX, baseY }, i) => {
            const current = areas.length > first ? areas[areas.length - 1] : undefined;
            if (current) {
                const minX = Math.min(current.baseX, baseX);
                const minY = Math.min(current.baseY, baseY);
                const sizeX = Math.max(current.baseX + current.sizeX, baseX + SCENE_SIZE) - minX;
                const sizeY = Math.max(current.baseY + current.sizeY, baseY + SCENE_SIZE) - minY;
                if (Math.max(sizeX, sizeY) <= MAX_AREA_SIZE) {
                    Object.assign(current, { baseX: minX, baseY: minY, sizeX, sizeY });
                    return;
                }
            }
            areas.push({
                scene: scene.index,
                instance: scene.instance,
                firstTick: firstTickAt(current ? times[i] : scene.start),
                lastTick: 0,
                baseX,
                baseY,
                sizeX: SCENE_SIZE,
                sizeY: SCENE_SIZE,
            });
        });
        // Until the next one starts.
        const end = scenes[index + 1]?.start;
        for (let i = first; i < areas.length; i++) {
            areas[i].lastTick =
                areas[i + 1] !== undefined
                    ? areas[i + 1].firstTick - 1
                    : end === undefined
                      ? Math.floor(duration * TICKS_PER_SECOND + 1e-6)
                      : firstTickAt(end) - 1;
        }
    });
    return areas.filter(({ firstTick, lastTick }) => lastTick >= firstTick);
}
