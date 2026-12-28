import type { MapLoc } from "../AreaMap";
import { LocModelType } from "../../vendor/rs/config/loctype/LocModelType";

/** A door, or half of a double one, with what the game's makers call it. */
export interface Door {
    loc: MapLoc;
    name: string;
}

/** Where the wall of a tile is by its rotation: west, north, east, south. */
const SIDES = [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0, -1],
] as const;
/** Ways to turn, from a side to the next one of the list. */
const RIGHT = 1;
const LEFT = 3;

/** Both halves of these turn on the same post, as if they were a single long gate. */
const FOLDS = /fence_?gate|access_gate/;
/** What the name of a left half has in it: "_l", "doorl", "closedl2" and the like. */
const IS_LEFT = /left|(_|door|gate|open|closed)l(\d|_|$)/;

/** Whether it is a wall, so that opening it moves it. */
export const isDoor = ([, type]: MapLoc) => type === LocModelType.WALL;

/** The tile that the wall of a door is in between of, with the door's own. */
export function tileBehind([, , rotation, x, y]: MapLoc): [x: number, y: number] {
    const [dx, dy] = SIDES[rotation];
    return [x + dx, y + dy];
}

/**
 * Where doors go when they are opened. Each turns on its hinge, and is then on the edge of
 * the tile on its other side. Those of a double door turn away from each other.
 */
export function opened(doors: Door[]): MapLoc[] {
    return doors.map(({ loc, name }, i) => {
        const { loc: other } = doors[1 - i] ?? {};
        const [, , rotation] = loc;
        const isLeft = other !== undefined && isTowards(loc, other, rotation + RIGHT);
        if (FOLDS.test(name)) {
            const post = other && !isLeft ? moved(loc, rotation + LEFT) : loc;
            const open = moved(post, rotation);
            return turned(post === loc ? open : moved(open, rotation), LEFT);
        }
        return turned(moved(loc, rotation), isLeft ? LEFT : RIGHT);
    });
}

/** The same for those that are open. */
export function closed(doors: Door[]): MapLoc[] {
    const left = Math.max(
        doors.findIndex(({ name }) => IS_LEFT.test(name)),
        0,
    );
    return doors.map(({ loc, name }, i) => {
        const { loc: other } = doors[1 - i] ?? {};
        const [, , rotation] = loc;
        if (FOLDS.test(name) || other?.[2] === rotation) {
            // Back to where they came from, which is away from the side their walls will be on.
            const back = rotation + RIGHT + 2;
            const isPost = !other || !isTowards(loc, other, back);
            const half = isPost ? loc : moved(moved(loc, back), rotation + 2);
            return turned(moved(half, back), RIGHT);
        }
        const way = other && i === left ? RIGHT : LEFT;
        return moved(turned(loc, way), rotation + way + 2);
    });
}

/** Whether another half is on that side of one. */
function isTowards([, , , x, y]: MapLoc, other: MapLoc, side: number): boolean {
    const [dx, dy] = SIDES[side & 3];
    return Math.sign(other[3] - x) === dx && Math.sign(other[4] - y) === dy;
}

function moved([id, type, rotation, x, y, plane]: MapLoc, side: number): MapLoc {
    const [dx, dy] = SIDES[side & 3];
    return [id, type, rotation, x + dx, y + dy, plane];
}

function turned([id, type, rotation, x, y, plane]: MapLoc, way: number): MapLoc {
    return [id, type, (rotation + way) & 3, x, y, plane];
}
