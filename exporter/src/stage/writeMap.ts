import { LEVELS, type MapLoc } from "../AreaMap";
import type { ArrayRef } from "../BinaryWriter";
import type { AreaContext } from "../context";
import { getLocSize } from "../../vendor/rs/scene/RecordedScene";
import { Terrain } from "./Terrain";

/** What the add-on has to know about a map, to place things on it. */
export interface MapData {
    /** South-west tile, and tiles along each side. */
    x: number;
    y: number;
    size: number;
    /** Height of the middle of each tile: by plane, then from west to east, then north. */
    heights: ArrayRef;
    /** What is in the way on each tile: walls, as the game numbers them, and `BLOCKED`. */
    obstacles: ArrayRef;
    /** The objects that the faces of its meshes belong to: a `MapLoc`, width and depth. */
    locs: ArrayRef;
}

/** Nobody can stand there. */
const BLOCKED = 0x100;
const WALLS = 0xff;

export function writeMap({ area, cache, map, out }: AreaContext, locs: MapLoc[]): MapData {
    const { baseX, baseY, sizeX: size } = area;
    const terrain = Terrain.of(map, area);
    const heights: number[] = [];
    const obstacles: number[] = [];
    for (let plane = 0; plane < LEVELS; plane++) {
        for (let x = 0; x < size; x++) {
            for (let y = 0; y < size; y++) {
                const tile = { x: baseX + x, y: baseY + y, plane };
                heights.push(map.groundHeight(tile.x + 0.5, tile.y + 0.5, plane));
                const walls = map.collision(plane).getFlag(x, y) & WALLS;
                obstacles.push(walls | (terrain.canStand(tile) ? 0 : BLOCKED));
            }
        }
    }
    return {
        ...{ x: baseX, y: baseY, size },
        heights: out.floats(heights),
        obstacles: out.ints(obstacles),
        locs: out.ints(
            locs.flatMap((loc) => [...loc, ...getLocSize(cache.locTypes.load(loc[0]), loc[2])]),
        ),
    };
}
