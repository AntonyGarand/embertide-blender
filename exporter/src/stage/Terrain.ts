import type { AreaMap } from "../AreaMap";
import type { Area } from "../areas";
import type { Medium, Tile } from "./scenario";

/** Flags of a tile that keep one from coming in, by the way one moves. */
const OBJECT = 0x100;
const DECORATION = 0x40000;
const FLOOR = 0x200000;
const BLOCKED = OBJECT | DECORATION | FLOOR;
const WALL = {
    northWest: 1,
    north: 2,
    northEast: 4,
    east: 8,
    southEast: 16,
    south: 32,
    southWest: 64,
    west: 128,
};

/** The walls that arrows can't pass have the same flags, this much higher. */
const SIGHT_SHIFT = 9;
const SIGHT_OBJECT = 0x20000;

const SWAMP = 25;
const PLAIN_WATER = 1;
/** Each part of the sea has some of its own. */
const FIRST_SEA = 130;
const LAST_SEA = 179;

export interface TileFlags {
    width: number;
    depth: number;
    /** What is in the way at a tile from the corner. */
    flags(x: number, y: number, plane: number): number;
    /** Texture of its ground, or -1. */
    texture(x: number, y: number, plane: number): number;
}

/** Where one can go and see, by the tiles of the world. */
export class Terrain {
    constructor(
        private readonly corner: { x: number; y: number },
        private readonly tiles: TileFlags,
    ) {}

    static of(map: AreaMap, { baseX, baseY, sizeX, sizeY }: Area): Terrain {
        return new Terrain(
            { x: baseX, y: baseY },
            {
                width: sizeX,
                depth: sizeY,
                flags: (x, y, plane) => map.collision(plane).getFlag(x, y),
                texture: (x, y, plane) => map.groundTexture(x, y, plane),
            },
        );
    }

    contains(x: number, y: number): boolean {
        const { width, depth } = this.tiles;
        const { x: left, y: bottom } = this.corner;
        return x >= left && y >= bottom && x < left + width && y < bottom + depth;
    }

    /** Whether something as big as `size` tiles can move one tile over. */
    canStep(from: Tile, dx: number, dy: number, size = 1, medium: Medium = "land"): boolean {
        const { x, y, plane } = from;
        const last = size - 1;
        if (!this.contains(x + dx, y + dy) || !this.contains(x + dx + last, y + dy + last)) {
            return false;
        }
        if (medium === "ghost") {
            return true;
        }
        // Only its front matters: it is already over what is behind that.
        for (let i = 0; i < size; i++) {
            for (let j = 0; j < size; j++) {
                const isFront =
                    (dx !== 0 && i === (dx > 0 ? last : 0)) ||
                    (dy !== 0 && j === (dy > 0 ? last : 0));
                if (isFront && !this.canPass(x + i, y + j, plane, dx, dy, medium)) {
                    return false;
                }
            }
        }
        return true;
    }

    /** Whether someone could stand on a tile. */
    canStand({ x, y, plane }: Tile, medium: Medium = "land"): boolean {
        return this.contains(x, y) && !this.isBlocked(x, y, plane, medium, 0);
    }

    private canPass(
        x: number,
        y: number,
        plane: number,
        dx: number,
        dy: number,
        medium: Medium,
    ): boolean {
        const isFree = (dx: number, dy: number) =>
            !this.isBlocked(x + dx, y + dy, plane, medium, wallsAgainst(dx, dy));
        // Nobody cuts corners.
        return isFree(dx, dy) && (dx === 0 || dy === 0 || (isFree(dx, 0) && isFree(0, dy)));
    }

    private isBlocked(x: number, y: number, plane: number, medium: Medium, walls: number): boolean {
        const [column, row] = [x - this.corner.x, y - this.corner.y];
        const flags = this.tiles.flags(column, row, plane);
        const texture = this.tiles.texture(column, row, plane);
        if (medium === "water") {
            return !(isSea(texture) || texture === SWAMP) || (flags & (OBJECT | walls)) !== 0;
        }
        return isSea(texture) || (flags & (BLOCKED | walls)) !== 0;
    }

    /** Whether there is a wall on the side of a tile that someone would move to. */
    hasWall({ x, y, plane }: Tile, dx: number, dy: number): boolean {
        const [column, row] = [x + dx - this.corner.x, y + dy - this.corner.y];
        return (
            this.contains(x + dx, y + dy) &&
            (this.tiles.flags(column, row, plane) & wallsAgainst(dx, dy)) !== 0
        );
    }

    /** Whether an arrow can fly from a tile to another. */
    sees(from: Tile, to: Tile): boolean {
        const [width, height] = [to.x - from.x, to.y - from.y];
        const [stepX, stepY] = [Math.sign(width), Math.sign(height)];
        const isWide = Math.abs(width) > Math.abs(height);
        // It goes tile by tile along the longer side, and over the other as a line would.
        const length = Math.max(Math.abs(width), Math.abs(height));
        const slope = Math.min(Math.abs(width), Math.abs(height)) / length;
        const place = (along: number, over: number) =>
            isWide ? [along * stepX, over * stepY] : [over * stepX, along * stepY];
        const isOpen = (along: number, over: number, isAlong: boolean) => {
            const [dx, dy] = place(along, over);
            const walls = isWide === isAlong ? wallsAgainst(stepX, 0) : wallsAgainst(0, stepY);
            return !this.stopsArrows(from.x + dx, from.y + dy, from.plane, walls);
        };
        let over = 0;
        for (let along = 1; along <= length; along++) {
            if (!isOpen(along, over, true)) {
                return false;
            }
            const next = Math.floor(along * slope + 0.5);
            if (next !== over && !isOpen(along, next, false)) {
                return false;
            }
            over = next;
        }
        return true;
    }

    private stopsArrows(x: number, y: number, plane: number, walls: number): boolean {
        const flags = this.tiles.flags(x - this.corner.x, y - this.corner.y, plane);
        return (flags & (SIGHT_OBJECT | (walls << SIGHT_SHIFT))) !== 0;
    }
}

/** The walls of a tile that keep one from coming in that way. */
function wallsAgainst(dx: number, dy: number): number {
    const sideways = dx === 0 ? 0 : dx < 0 ? WALL.east : WALL.west;
    const upright = dy === 0 ? 0 : dy < 0 ? WALL.north : WALL.south;
    if (!sideways || !upright) {
        return sideways | upright;
    }
    const corner =
        dx < 0
            ? dy < 0
                ? WALL.northEast
                : WALL.southEast
            : dy < 0
              ? WALL.northWest
              : WALL.southWest;
    return sideways | upright | corner;
}

const isSea = (texture: number) =>
    texture === PLAIN_WATER || (texture >= FIRST_SEA && texture <= LAST_SEA);
