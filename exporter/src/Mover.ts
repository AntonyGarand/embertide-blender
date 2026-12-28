import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import { OverlaySet, OverlayTrack } from "./OverlayTrack";
import type { Timing } from "./SeqTiming";
import { Spans } from "./Spans";
import { Strip, StripTrack } from "./StripTrack";

/** A place and the way something faces there, in tiles and radians. */
export interface Placement {
    x: number;
    y: number;
    z: number;
    yaw?: number;
    pitch?: number;
}

/** Tick, location, yaw and pitch. */
export type Key = [tick: number, x: number, y: number, z: number, yaw: number, pitch: number];

/** Farthest a left-out key may be from the line between its neighbours. */
const TOLERANCE = 1e-4;

export interface MoverData {
    name: string;
    collection: string;
    isLocalPlayer: boolean;
    /** Tells apart the characters of a scenario. */
    actor?: string;
    /** Which of the map's objects it is. */
    loc?: number;
    /** Keys of six numbers: tick, location, yaw and pitch. */
    path: ArrayRef;
    /** What it shows at each tick it is there. */
    strips: Strip[];
    /** Pictures over it, if it ever has any. */
    overlays: OverlaySet | null;
}

/** Something that moves or plays animations. */
export class Mover {
    isLocalPlayer = false;
    actor?: string;
    loc?: number;
    readonly overlays = new OverlayTrack();
    private readonly keys: Key[] = [];
    private readonly spans = new Spans();
    private readonly track = new StripTrack();

    constructor(
        readonly name: string,
        readonly collection: string,
    ) {}

    /** Shows it at a tick, in a frame of an animation; without timing the model is still. */
    show(tick: number, at: Placement, rig: number, frame: number, timing?: Timing): void {
        this.spans.add(tick, tick + 1);
        this.moveTo(tick, at);
        this.track.show(tick, rig, frame, timing);
    }

    /** Shows it in one place, playing an animation over and over. */
    loop(start: number, end: number, at: Placement, rig: number, timing: Timing): void {
        this.spans.add(start, end);
        if (this.keys.length === 0) {
            this.moveTo(start, at);
        }
        this.track.loop(start, end, rig, timing);
    }

    private moveTo(tick: number, { x, y, z, yaw = 0, pitch = 0 }: Placement): void {
        this.keys.push([tick, x, y, z, yaw, pitch]);
    }

    /** The tick after the last one it is there. */
    get shownUntil(): number {
        return this.spans.end;
    }

    write(out: BinaryWriter): MoverData {
        return {
            name: this.name,
            collection: this.collection,
            isLocalPlayer: this.isLocalPlayer,
            actor: this.actor,
            loc: this.loc,
            path: out.floats(simplifyPath(this.keys).flat()),
            strips: this.track.strips,
            overlays: this.overlays.write(out),
        };
    }
}

/** The movers of an area, by keys that tell them apart. */
export class MoverStore {
    private readonly movers = new Map<string, Mover>();

    get(key: string, name: string, collection: string): Mover {
        let mover = this.movers.get(key);
        if (!mover) {
            this.movers.set(key, (mover = new Mover(name, collection)));
        }
        return mover;
    }

    write(out: BinaryWriter): MoverData[] {
        return [...this.movers.values()].map((mover) => mover.write(out));
    }
}

/** Leaves out keys on a straight line between others, and turns the short way round. */
export function simplifyPath(keys: Key[]): Key[] {
    const path = unwindTurns(keys);
    const result: Key[] = [];
    path.forEach((key, i) => {
        const [previous, next] = [result[result.length - 1], path[i + 1]];
        // A gap in time is a jump, so its two sides both have to stay.
        const isContinuous =
            previous && next && path[i - 1][0] === key[0] - 1 && next[0] === key[0] + 1;
        if (!isContinuous || !isBetween(key, previous, next)) {
            result.push(key);
        }
    });
    return result;
}

function unwindTurns(keys: Key[]): Key[] {
    const fullTurn = 2 * Math.PI;
    let last = keys[0]?.[4] ?? 0;
    return keys.map(([tick, x, y, z, yaw, pitch]) => {
        last = yaw - Math.round((yaw - last) / fullTurn) * fullTurn;
        return [tick, x, y, z, last, pitch];
    });
}

function isBetween(key: Key, from: Key, to: Key): boolean {
    const part = (key[0] - from[0]) / (to[0] - from[0]);
    return key.every(
        (value, i) => Math.abs(from[i] + (to[i] - from[i]) * part - value) < TOLERANCE,
    );
}
