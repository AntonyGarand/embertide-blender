/** How something flies: client ticks before it does and for each tile, and its heights. */
export interface Flight {
    delay: number;
    extra: number;
    ticksPerTile: number;
    startHeight: number;
    endHeight: number;
    slope: number;
    startOffset: number;
}

/** The first and last height of what is thrown, shot or cast, in units. */
const flight = (
    delay: number,
    extra: number,
    ticksPerTile: number,
    slope: number,
    [startHeight, endHeight]: [number, number],
    startOffset: number,
): Flight => ({ delay, extra, ticksPerTile, slope, startHeight, endHeight, startOffset });

export const FLIGHTS = {
    arrow: flight(41, 5, 5, 15, [160, 144], 11),
    bolt: flight(41, 5, 5, 5, [152, 144], 11),
    thrown: flight(32, 5, 5, 15, [160, 144], 11),
    magic: flight(51, -5, 10, 16, [172, 124], 64),
} as const;
