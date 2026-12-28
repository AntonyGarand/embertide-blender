/** Of the client's coordinates and heights. */
export const UNITS_PER_TILE = 128;
/** Of the client's angles: 2048 are a turn, clockwise. */
export const RADIANS_PER_UNIT = Math.PI / 1024;
/** Client ticks, which animations are timed in. A frame in Blender is one of these. */
export const TICKS_PER_SECOND = 50;
/** The server moves everyone once in this many, which players call a tick. */
export const CLIENT_TICKS_PER_GAME_TICK = 30;

/** The first tick at or after a time; a little early is still in time. */
export function firstTickAt(seconds: number): number {
    return Math.max(0, Math.ceil(seconds * TICKS_PER_SECOND - 1e-6));
}
