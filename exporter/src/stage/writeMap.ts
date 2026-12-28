import { LEVELS, type MapLoc } from "../AreaMap";
import type { ArrayRef } from "../BinaryWriter";
import type { AreaContext } from "../context";
import { type InstanceChunk, getLocSize } from "../../vendor/rs/scene/RecordedScene";
import { Terrain } from "./Terrain";

/** What the add-on has to know about a map, to place things on it. */
export interface MapData {
    /** South-west tile, and tiles along the longest side: beyond the others is nothing. */
    x: number;
    y: number;
    size: number;
    /** Height of the middle of each tile: by plane, then from west to east, then north. */
    heights: ArrayRef;
    /** What is in the way on each tile: walls, as the game numbers them, and `BLOCKED`. */
    obstacles: ArrayRef;
    /** The objects that the faces of its meshes belong to: a `MapLoc`, width and depth. */
    locs: ArrayRef;
    chunks: InstanceChunk[] | null;
}

/** Nobody can stand there. */
const BLOCKED = 0x100;
const WALLS = 0xff;

export function writeMap({ area, cache, map, out }: AreaContext, locs: MapLoc[]): MapData {
    const { baseX, baseY, sizeX, sizeY } = area;
    const size = Math.max(sizeX, sizeY);
    const terrain = Terrain.of(map, area);
    const heights: number[] = [];
    const obstacles: number[] = [];
    for (let plane = 0; plane < LEVELS; plane++) {
        for (let x = 0; x < size; x++) {
            for (let y = 0; y < size; y++) {
                const tile = { x: baseX + x, y: baseY + y, plane };
                heights.push(map.groundHeight(tile.x + 0.5, tile.y + 0.5, plane));
                const walls = terrain.contains(tile.x, tile.y)
                    ? map.collision(plane).getFlag(x, y) & WALLS
                    : 0;
                obstacles.push(walls | (terrain.canStand(tile) ? 0 : BLOCKED));
            }
        }
    }
    return {
        ...{ x: baseX, y: baseY, size },
        heights: out.floats(heights),
        obstacles: out.ints(obstacles),
        chunks: map.chunks ?? null,
        locs: out.ints(
            locs.flatMap((loc) => [...loc, ...getLocSize(cache.locTypes.load(loc[0]), loc[2])]),
        ),
    };
}
