import { getMapSquareId } from "../../rs/map/MapFileIndex";
import { InstanceChunk, RecordedLoc, RecordedScene, TileRect } from "../../rs/scene/RecordedScene";
import { Scene } from "../../rs/scene/Scene";
import { Recording, ReplayScene, Timeline } from "./Recording";

/** Map squares are built with some of their neighbours' tiles around them. */
const MAP_SQUARE_BORDER = 6;
/** Largest loc, so one reaching into a square is found from its corner. */
const MAX_LOC_SIZE = 16;

/** A loc that came, went or changed while its scene was loaded. */
export interface DynamicLoc {
    x: number;
    y: number;
    plane: number;
    type: number;
    rotation: number;
    /** Loc shown; -1 while there is none. */
    shownId: Timeline<number>;
}

interface SceneScenery {
    fixed: RecordedLoc[];
    dynamic: DynamicLoc[];
    complete: TileRect[];
    instanceChunks?: InstanceChunk[];
    instanceMapIds: Set<number>;
}

/**
 * Splits recorded scenery into what stays put for a whole scene, which is built
 * into the map, and what changes, which is drawn at its own time.
 */
export class SceneryTimeline {
    private readonly scenes: SceneScenery[];

    constructor(recording: Recording) {
        this.scenes = recording.scenes.map((scene) => ({
            fixed: [],
            dynamic: [],
            complete: scene.complete.map((region) => region.sceneryBounds()),
            ...collectInstance(scene),
        }));

        const tracks = new Map<string, { loc: RecordedLoc; shownId: Timeline<number> }>();
        const finish = (scene: number) => {
            for (const { loc, shownId } of tracks.values()) {
                if (shownId.length === 1) {
                    this.scenes[scene].fixed.push({ ...loc, shownId: shownId.values[0] });
                } else {
                    // Kept out of the map; `dynamic` has it.
                    this.scenes[scene].fixed.push({ ...loc, shownId: -1 });
                    this.scenes[scene].dynamic.push({ ...loc, shownId });
                }
            }
            tracks.clear();
        };

        let current = 0;
        for (const change of recording.scenery) {
            if (change.scene !== current) {
                finish(current);
                current = change.scene;
            }
            const { x, y, plane, id, type, rotation } = change;
            const key = `${plane},${x},${y},${type},${rotation},${id}`;
            let track = tracks.get(key);
            if (!track) {
                track = { loc: change, shownId: new Timeline() };
                tracks.set(key, track);
                // What the first sighting says about before it.
                const before =
                    change.scope === "baseline"
                        ? change.shownId
                        : change.scope === "spawned"
                          ? -1
                          : id;
                track.shownId.push(-Infinity, before);
            }
            const shown = change.scope === "despawned" ? -1 : change.shownId;
            const { times, values } = track.shownId;
            if (times[times.length - 1] === change.t) {
                values[values.length - 1] = shown;
            } else if (track.shownId.last() !== shown) {
                track.shownId.push(change.t, shown);
            }
        }
        finish(current);
    }

    dynamicLocs(scene: number): readonly DynamicLoc[] {
        return this.scenes[scene].dynamic;
    }

    /** Map squares an instance occupies; empty for the ordinary world. */
    instanceMapIds(scene: number): ReadonlySet<number> {
        return this.scenes[scene].instanceMapIds;
    }

    /** What to build a map square from while a scene is shown. */
    forMapSquare(scene: number, mapX: number, mapY: number): RecordedScene {
        const { fixed, complete, instanceChunks } = this.scenes[scene];
        const minX = mapX * Scene.MAP_SQUARE_SIZE - MAP_SQUARE_BORDER;
        const minY = mapY * Scene.MAP_SQUARE_SIZE - MAP_SQUARE_BORDER;
        const maxX = minX + Scene.MAP_SQUARE_SIZE + 2 * MAP_SQUARE_BORDER;
        const maxY = minY + Scene.MAP_SQUARE_SIZE + 2 * MAP_SQUARE_BORDER;
        return {
            instanceChunks: instanceChunks?.filter(
                ({ chunkX, chunkY }) =>
                    chunkX * 8 + 8 > minX &&
                    chunkX * 8 < maxX &&
                    chunkY * 8 + 8 > minY &&
                    chunkY * 8 < maxY,
            ),
            locs: fixed.filter(
                ({ x, y }) =>
                    x > minX - MAX_LOC_SIZE && x < maxX && y > minY - MAX_LOC_SIZE && y < maxY,
            ),
            complete: complete.filter(
                (area) =>
                    area.maxX >= minX && area.minX < maxX && area.maxY >= minY && area.minY < maxY,
            ),
        };
    }
}

/** Areas loaded one after another in an instance are parts of the same one. */
function collectInstance(
    scene: ReplayScene,
): Pick<SceneScenery, "instanceChunks" | "instanceMapIds"> {
    const chunks = new Map<string, InstanceChunk>();
    const instanceMapIds = new Set<number>();
    let isInstance = false;
    for (const region of scene.regions.values) {
        isInstance ||= region.templateChunks !== undefined;
        for (const chunk of region.instanceChunks()) {
            chunks.set(`${chunk.level},${chunk.chunkX},${chunk.chunkY}`, chunk);
            instanceMapIds.add(getMapSquareId(chunk.chunkX >> 3, chunk.chunkY >> 3));
        }
    }
    return { instanceChunks: isInstance ? [...chunks.values()] : undefined, instanceMapIds };
}
