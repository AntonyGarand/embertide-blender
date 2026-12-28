import { Terrain } from "../exporter/src/stage/Terrain";

const OBJECT = 0x100;
const WALL_EAST = 8;
const WALL_WEST = 128;
const WATER = 1;

/** A map of text, with its north at the top: `#` is in the way, `~` is water, `|` has a wall to its east. */
export function terrainOf(rows: string[]): Terrain {
    const at = (x: number, y: number) => rows[rows.length - 1 - y]?.[x];
    return new Terrain(
        { x: 0, y: 0 },
        {
            width: Math.max(...rows.map((row) => row.length)),
            depth: rows.length,
            flags: (x, y) =>
                (at(x, y) === "#" ? OBJECT : 0) |
                (at(x, y) === "|" ? WALL_EAST : 0) |
                (at(x - 1, y) === "|" ? WALL_WEST : 0),
            texture: (x, y) => (at(x, y) === "~" ? WATER : -1),
        },
    );
}
