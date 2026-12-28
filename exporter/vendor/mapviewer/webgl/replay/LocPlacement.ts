import { LocModelType } from "../../../rs/config/loctype/LocModelType";
import { LocType } from "../../../rs/config/loctype/LocType";

export interface LocPart {
    type: LocModelType;
    /** 0..7; the models of the upper half are diagonal or mirrored. */
    rotation: number;
    /** From the loc's centre, in 1/128 tiles. */
    offsetX: number;
    offsetY: number;
}

const { WALL_CORNER, WALL_DECORATION_INSIDE, NORMAL } = LocModelType;

/** Models a loc is made of, placed as the scene builder does for the map's own. */
export function getLocParts(type: LocModelType, rotation: number): LocPart[] {
    const part = (type: LocModelType, rotation: number, offsetX = 0, offsetY = 0): LocPart => ({
        type,
        rotation,
        offsetX,
        offsetY,
    });
    const outside = LocType.DEFAULT_DECOR_DISPLACEMENT;
    const diagonal = outside / 2;
    const [diagonalX, diagonalY] = [
        [1, -1],
        [-1, -1],
        [-1, 1],
        [1, 1],
    ][rotation];
    switch (type) {
        case LocModelType.WALL_CORNER:
            return [part(WALL_CORNER, rotation + 4), part(WALL_CORNER, (rotation + 1) & 3)];
        case LocModelType.NORMAL_DIAGIONAL:
            return [part(NORMAL, rotation + 4)];
        case LocModelType.WALL_DECORATION_OUTSIDE: {
            const [x, y] = [
                [1, 0],
                [0, -1],
                [-1, 0],
                [0, 1],
            ][rotation];
            return [part(WALL_DECORATION_INSIDE, rotation, x * outside, y * outside)];
        }
        case LocModelType.WALL_DECORATION_DIAGONAL_OUTSIDE:
            return [
                part(
                    WALL_DECORATION_INSIDE,
                    rotation + 4,
                    diagonalX * diagonal,
                    diagonalY * diagonal,
                ),
            ];
        case LocModelType.WALL_DECORATION_DIAGONAL_INSIDE:
            return [part(WALL_DECORATION_INSIDE, ((rotation + 2) & 3) + 4)];
        case LocModelType.WALL_DECORATION_DIAGONAL_DOUBLE:
            return [
                part(
                    WALL_DECORATION_INSIDE,
                    rotation + 4,
                    diagonalX * diagonal,
                    diagonalY * diagonal,
                ),
                part(WALL_DECORATION_INSIDE, ((rotation + 2) & 3) + 4),
            ];
        default:
            return [part(type, rotation)];
    }
}
