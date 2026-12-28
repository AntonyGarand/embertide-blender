import type { Terrain } from "./Terrain";
import type { Medium, Tile } from "./scenario";

/** The order in which the game looks around, which decides between paths as short. */
const DIRECTIONS: readonly (readonly [dx: number, dy: number])[] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
];
/** How far from an unreachable tile one still walks to, and how many steps for that. */
const MAX_MISS = 10;
const MAX_STEPS_TO_MISS = 100;
/** Steps after which a path is given up on. */
const MAX_STEPS = 400;

export interface Mover {
    size: number;
    medium: Medium;
}

export interface Path {
    /** Every tile on the way, without the first. */
    tiles: Tile[];
    /** Whether it ends where it should, and not just near it. */
    arrives: boolean;
}

/** The shortest way to a tile. Goes near it if there is none, like the game. */
export function findPath(terrain: Terrain, from: Tile, to: Tile, mover: Mover): Path {
    return search(terrain, from, mover, (x, y) => x === to.x && y === to.y, to);
}

/** The shortest way to any place that will do; `near` is what they are around. */
export function findPathWhere(
    terrain: Terrain,
    from: Tile,
    mover: Mover,
    isGoal: (x: number, y: number) => boolean,
    near: Tile,
): Path {
    return search(terrain, from, mover, isGoal, near);
}

interface Visit {
    x: number;
    y: number;
    steps: number;
    previous?: Visit;
}

function search(
    terrain: Terrain,
    from: Tile,
    { size, medium }: Mover,
    isGoal: (x: number, y: number) => boolean,
    near: Tile,
): Path {
    const { plane } = from;
    const start: Visit = { x: from.x, y: from.y, steps: 0 };
    const queue = [start];
    const seen = new Set([keyOf(start)]);
    let closest: { visit: Visit; miss: number } | undefined;
    for (const visit of queue) {
        const { x, y, steps } = visit;
        if (isGoal(x, y)) {
            return { tiles: trace(visit, plane), arrives: true };
        }
        const [dx, dy] = [Math.abs(x - near.x), Math.abs(y - near.y)];
        const miss = dx * dx + dy * dy;
        const isNear = Math.max(dx, dy) <= MAX_MISS && steps < MAX_STEPS_TO_MISS;
        if (isNear && (!closest || miss < closest.miss)) {
            closest = { visit, miss };
        }
        if (steps >= MAX_STEPS) {
            continue;
        }
        for (const [dx, dy] of DIRECTIONS) {
            const next: Visit = { x: x + dx, y: y + dy, steps: steps + 1, previous: visit };
            if (!seen.has(keyOf(next)) && terrain.canStep({ x, y, plane }, dx, dy, size, medium)) {
                seen.add(keyOf(next));
                queue.push(next);
            }
        }
    }
    return { tiles: closest ? trace(closest.visit, plane) : [], arrives: false };
}

/** Enough for all coordinates of the world, which have 14 bits. */
const keyOf = ({ x, y }: Visit) => (x << 14) | y;

function trace(last: Visit, plane: number): Tile[] {
    const tiles: Tile[] = [];
    for (let visit = last; visit.previous; visit = visit.previous) {
        tiles.push({ x: visit.x, y: visit.y, plane });
    }
    return tiles.reverse();
}

/**
 * The step an NPC takes to something it is after. It never looks for a way around what
 * is in its way, which is how players hide from them.
 */
export function stepTowards(
    terrain: Terrain,
    from: Tile,
    to: Tile,
    { size, medium }: Mover,
    isTaken: (x: number, y: number) => boolean,
): Tile | undefined {
    const [dx, dy] = [Math.sign(to.x - from.x), Math.sign(to.y - from.y)];
    for (const [stepX, stepY] of [
        [dx, dy],
        [dx, 0],
        [0, dy],
    ]) {
        const next = { x: from.x + stepX, y: from.y + stepY, plane: from.plane };
        const moves = stepX !== 0 || stepY !== 0;
        if (
            moves &&
            terrain.canStep(from, stepX, stepY, size, medium) &&
            !isTaken(next.x, next.y)
        ) {
            return next;
        }
    }
    return undefined;
}
