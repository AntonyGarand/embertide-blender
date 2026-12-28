import { MeshSource, MeshStore, Placed, heightOf, isSeeThrough } from "./MeshStore";
import { Span, Spans } from "./Spans";

/** Something that never moves, though it can come and go. */
export interface StillObjectData {
    name: string;
    collection: string;
    mesh: number;
    location: number[];
    /** When it is there; null for always. */
    visible: Span[] | null;
}

export interface StillThing {
    name: string;
    collection: string;
    model: MeshSource | undefined;
    /** In tiles. */
    location: readonly [x: number, y: number, z: number];
    /** For ground, whose colours run into each other. */
    smoothColors?: boolean;
    /** Which of the map's objects it is. */
    loc?: number;
}

interface Entry {
    thing: StillThing;
    spans: Spans | null;
}

/** Size of the squares that see-through things are joined in, in tiles. */
const SQUARE_SIZE = 4;
/** Up to how high something is part of the floor, in tiles. */
const MAX_FLAT_HEIGHT = 0.25;
/** How far below the floor its origin is, in tiles. */
const FLOOR_DEPTH = 4;

interface Square {
    column: number;
    row: number;
    isFlat: boolean;
}

/**
 * Everything that keeps still. A map has thousands of these, and Blender goes through
 * all of its objects on every frame, so those with the same name that are there at the
 * same times become one object.
 *
 * What is see-through is joined by place instead. Blender draws such objects from far to
 * near, going by their origin, so one that is all over the map would cover what is on it.
 * For the same reason floors have their origin below them.
 */
export class StillObjects {
    private readonly entries = new Map<string, Entry>();

    constructor(private readonly meshes: MeshStore) {}

    /** Shows something all the time. */
    add(thing: StillThing): void {
        this.entries.set(`always:${this.entries.size}`, { thing, spans: null });
    }

    /** Shows something for a while. It is only described once for each key. */
    show(key: string, start: number, end: number, describe: () => StillThing): void {
        let entry = this.entries.get(key);
        if (!entry) {
            this.entries.set(key, (entry = { thing: describe(), spans: new Spans() }));
        }
        entry.spans?.add(start, end);
    }

    write(): StillObjectData[] {
        const groups = new Map<string, Entry[]>();
        for (const entry of this.entries.values()) {
            const { name, collection } = entry.thing;
            const alike = squareOf(entry.thing) ?? name;
            const key = JSON.stringify([collection, alike, entry.spans?.list]);
            const group = groups.get(key);
            if (group) {
                group.push(entry);
            } else {
                groups.set(key, [entry]);
            }
        }
        return [...groups.values()].flatMap((entries) => this.join(entries));
    }

    private join(entries: Entry[]): StillObjectData[] {
        const [{ thing, spans }] = entries;
        const { collection, smoothColors } = thing;
        const isAlike = entries.every((entry) => entry.thing.name === thing.name);
        const name = isAlike ? thing.name : "See-through objects";

        const origin = middleOf(entries.map((entry) => entry.thing.location));
        const square = squareOf(thing);
        if (square) {
            // The same for all that is in a square, or one would cover another.
            origin[0] = (square.column + 0.5) * SQUARE_SIZE;
            origin[1] = (square.row + 0.5) * SQUARE_SIZE;
            origin[2] -= square.isFlat ? FLOOR_DEPTH : 0;
        }
        const parts = entries.flatMap((entry): Placed[] => {
            const { model: source, location, loc } = entry.thing;
            const offset = location.map((value, axis) => value - origin[axis]);
            return source ? [{ source, offset, loc }] : [];
        });
        const mesh = this.meshes.add(name, parts, { smoothColors });
        if (mesh === -1) {
            return [];
        }
        return [{ name, collection, mesh, location: origin, visible: spans?.list ?? null }];
    }
}

/** Where something see-through belongs; undefined if it isn't. */
function squareOf({ model, location: [x, y] }: StillThing): Square | undefined {
    return model && isSeeThrough(model)
        ? {
              column: Math.floor(x / SQUARE_SIZE),
              row: Math.floor(y / SQUARE_SIZE),
              isFlat: heightOf(model) < MAX_FLAT_HEIGHT,
          }
        : undefined;
}

function middleOf(places: StillThing["location"][]): number[] {
    return [0, 1, 2].map(
        (axis) => places.reduce((sum, place) => sum + place[axis], 0) / places.length,
    );
}
