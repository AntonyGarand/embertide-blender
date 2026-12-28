import areas from "../../data/musicAreas.json";

interface MusicArea {
    /** Names of the tracks that take turns there. */
    tracks: string[];
    /** Corners: x and y in turns. */
    polygon: number[];
}

// The smallest first: it says most about a place that is in several.
const bySize: MusicArea[] = areas
    .map((area) => ({ area, size: sizeOf(area.polygon) }))
    .sort((a, b) => a.size - b.size)
    .map(({ area }) => area);

/** The music of a place on the real map: what plays in each area it is in. */
export function musicAt(x: number, y: number): string[][] {
    // The middle of the tile, as edges are between tiles.
    return bySize
        .filter(({ polygon }) => isInside(polygon, x + 0.5, y + 0.5))
        .map(({ tracks }) => tracks);
}

function sizeOf(polygon: number[]): number {
    let twice = 0;
    forEachEdge(polygon, (x0, y0, x1, y1) => (twice += x0 * y1 - x1 * y0));
    return Math.abs(twice) / 2;
}

export function isInside(polygon: number[], x: number, y: number): boolean {
    let inside = false;
    forEachEdge(polygon, (x0, y0, x1, y1) => {
        if (y0 > y !== y1 > y && x < x0 + ((x1 - x0) * (y - y0)) / (y1 - y0)) {
            inside = !inside;
        }
    });
    return inside;
}

function forEachEdge(
    polygon: number[],
    visit: (x0: number, y0: number, x1: number, y1: number) => void,
): void {
    for (let i = 0; i < polygon.length; i += 2) {
        const next = (i + 2) % polygon.length;
        visit(polygon[i], polygon[i + 1], polygon[next], polygon[next + 1]);
    }
}
