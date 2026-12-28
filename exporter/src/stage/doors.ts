import type { MapLoc } from "../AreaMap";
import { LocModelType } from "../../vendor/rs/config/loctype/LocModelType";

/** Where the wall of a tile is by its rotation: west, north, east, south. */
const SIDES = [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0, -1],
] as const;

/** Whether it is a wall, so that opening it moves it. */
export const isDoor = ([, type]: MapLoc) => type === LocModelType.WALL;

/**
 * Where a door goes when it is opened: it turns on its hinge, and is then on the edge of
 * the tile on its other side. Those of a double door turn away from each other.
 */
export function opened([id, type, rotation, x, y, plane]: MapLoc, isMirrored: boolean): MapLoc {
    const [dx, dy] = SIDES[rotation];
    return [id, type, (rotation + (isMirrored ? 3 : 1)) & 3, x + dx, y + dy, plane];
}

/** The same for one that is open. */
export function closed([id, type, rotation, x, y, plane]: MapLoc, isMirrored: boolean): MapLoc {
    const before = (rotation + (isMirrored ? 1 : 3)) & 3;
    const [dx, dy] = SIDES[before];
    return [id, type, before, x - dx, y - dy, plane];
}

/** Whether the hinge of the first of two halves is on the other end than usual. */
export function isMirroredHalf(half: MapLoc, other: MapLoc | undefined): boolean {
    if (!other) {
        return false;
    }
    // A door on its own has its hinge on the end that its turned wall is at.
    const [dx, dy] = SIDES[(half[2] + 1) & 3];
    return Math.sign(other[3] - half[3]) === dx && Math.sign(other[4] - half[4]) === dy;
}
