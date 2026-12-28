import { LocType } from "../config/loctype/LocType";

/** An 8x8 piece of the real map placed somewhere else, possibly turned. */
export interface InstanceChunk {
    /** Where it was placed, in chunks. */
    chunkX: number;
    chunkY: number;
    level: number;
    /** Where it was copied from, packed as the client does. */
    template: number;
}

/** A loc the client reported, placed like the ones in the map files. */
export interface RecordedLoc {
    x: number;
    y: number;
    /** Plane after the client lowered bridge decks onto the plane below. */
    plane: number;
    id: number;
    /** What was displayed instead of `id`; -1 when nothing should be. */
    shownId: number;
    type: number;
    rotation: number;
}

/** Inclusive tile bounds. */
export interface TileRect {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

/** What a recording says about a scene, where that differs from the map files. */
export interface RecordedScene {
    /** Builds the scene from these instead of the map at its own coordinates. */
    instanceChunks?: InstanceChunk[];
    locs: RecordedLoc[];
    /** Areas reported in full: a loc that isn't in `locs` wasn't there. */
    complete: TileRect[];
}

export interface PlacedLoc {
    level: number;
    x: number;
    y: number;
    id: number;
    type: number;
    rotation: number;
}

export const CHUNK_SIZE = 8;

export function unpackTemplateChunk(template: number) {
    return {
        level: (template >> 24) & 0x3,
        x: ((template >> 14) & 0x3ff) * CHUNK_SIZE,
        y: ((template >> 3) & 0x7ff) * CHUNK_SIZE,
        turns: (template >> 1) & 0x3,
    };
}

/**
 * Turns the south-west corner of a `sizeX` by `sizeY` rectangle clockwise inside
 * a chunk. The sizes are those before turning.
 */
export function turnInChunk(
    x: number,
    y: number,
    turns: number,
    sizeX = 1,
    sizeY = 1,
): [number, number] {
    switch (turns & 0x3) {
        case 1:
            return [y, CHUNK_SIZE - x - sizeX];
        case 2:
            return [CHUNK_SIZE - x - sizeX, CHUNK_SIZE - y - sizeY];
        case 3:
            return [CHUNK_SIZE - y - sizeY, x];
        default:
            return [x, y];
    }
}

/** Tiles a loc covers east and north of its corner. */
export function getLocSize(locType: LocType, rotation: number): [number, number] {
    return (rotation & 0x1) === 1 ? [locType.sizeY, locType.sizeX] : [locType.sizeX, locType.sizeY];
}

/** Below this share of agreement the recording was made on a different map. */
const MIN_MATCH_RATIO = 0.5;
const MIN_LOCS_TO_JUDGE = 20;

/**
 * Corrects the locs of the map files with the ones a recording reported.
 * Coordinates are world tiles throughout.
 */
export function applyRecordedLocs(
    placed: PlacedLoc[],
    recorded: RecordedScene,
    isBridge: (x: number, y: number) => boolean,
    getSize: (id: number, rotation: number) => [number, number],
): PlacedLoc[] {
    const byKey = new Map<string, { loc: RecordedLoc; level: number; matched: boolean }>();
    for (const loc of recorded.locs) {
        let level = loc.plane;
        if (isBridge(loc.x, loc.y)) {
            // The deck was lowered a plane, and the ground below it moved to the top.
            level = (level + 1) & 0x3;
        }
        byKey.set(locKey({ ...loc, level }), { loc, level, matched: false });
    }

    let covered = 0;
    let matched = 0;
    const result: PlacedLoc[] = [];
    for (const loc of placed) {
        const entry = byKey.get(locKey(loc));
        const isCovered = isComplete(loc, recorded.complete, getSize);
        if (isCovered) {
            covered++;
        }
        if (entry) {
            entry.matched = true;
            if (isCovered) {
                matched++;
            }
            if (entry.loc.shownId !== -1) {
                result.push({ ...loc, id: entry.loc.shownId });
            }
        } else if (!isCovered || (loc.level === 0 && isBridge(loc.x, loc.y))) {
            // Not every version of the recorder writes the ground below a bridge.
            result.push(loc);
        }
    }

    if (covered >= MIN_LOCS_TO_JUDGE && matched / covered < MIN_MATCH_RATIO) {
        console.warn(`Recorded scenery doesn't fit this map (${matched}/${covered}), ignoring it.`);
        return placed;
    }

    for (const { loc, level, matched } of byKey.values()) {
        if (!matched && loc.shownId !== -1) {
            result.push({
                level,
                x: loc.x,
                y: loc.y,
                id: loc.shownId,
                type: loc.type,
                rotation: loc.rotation,
            });
        }
    }
    return result;
}

function locKey(loc: PlacedLoc): string {
    return `${loc.level},${loc.x},${loc.y},${loc.type},${loc.rotation},${loc.id}`;
}

function isComplete(
    loc: PlacedLoc,
    areas: TileRect[],
    getSize: (id: number, rotation: number) => [number, number],
): boolean {
    for (const area of areas) {
        if (loc.x < area.minX || loc.y < area.minY || loc.x > area.maxX || loc.y > area.maxY) {
            continue;
        }
        // The client leaves out what sticks out of the area it loads.
        const [sizeX, sizeY] = getSize(loc.id, loc.rotation);
        if (loc.x + sizeX - 1 <= area.maxX && loc.y + sizeY - 1 <= area.maxY) {
            return true;
        }
    }
    return false;
}
