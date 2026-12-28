import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import type { SeqTiming } from "./SeqTiming";
import { OverlaySet, OverlayTrack } from "./OverlayTrack";
import { Strip, StripTrack } from "./StripTrack";

/** Tick, location, yaw and pitch. */
type Key = [tick: number, x: number, y: number, z: number, yaw: number, pitch: number];

/** Farthest a left-out key may be from the line between its neighbours. */
const TOLERANCE = 1e-4;

export interface MoverData {
    name: string;
    collection: string;
    isLocalPlayer: boolean;
    /** Keys of six numbers: tick, location, yaw and pitch. */
    path: ArrayRef;
    /** Stretches of ticks it is there: first, and one after the last. */
    visible: [number, number][];
    strips: Strip[];
    /** Mesh it shows if it has no rig. */
    mesh: number | null;
    /** Pictures over it, if it ever has any. */
    overlays: OverlaySet | null;
}

/** Something that comes, goes, moves or plays animations. */
export class Mover {
    isLocalPlayer = false;
    mesh?: number;
    readonly overlays = new OverlayTrack();
    private readonly keys: Key[] = [];
    private readonly visible: [number, number][] = [];
    private readonly track = new StripTrack();

    constructor(
        readonly name: string,
        readonly collection: string,
    ) {}

    show(tick: number, until = tick + 1): void {
        const last = this.visible[this.visible.length - 1];
        if (last && last[1] >= tick) {
            last[1] = Math.max(last[1], until);
        } else {
            this.visible.push([tick, until]);
        }
    }

    moveTo(tick: number, x: number, y: number, z: number, yaw = 0, pitch = 0): void {
        this.keys.push([tick, x, y, z, yaw, pitch]);
    }

    play(tick: number, rig: number, seqId: number, frame: number, timing?: SeqTiming): void {
        this.track.show(tick, rig, seqId, frame, timing);
    }

    /** Plays an animation over and over. */
    loop(rig: number, seqId: number, start: number, end: number): void {
        this.track.strips.push([rig, seqId, start, end, 0]);
    }

    /** The tick after the last one it is there. */
    get shownUntil(): number {
        return this.visible[this.visible.length - 1]?.[1] ?? -Infinity;
    }

    get hasPath(): boolean {
        return this.keys.length > 0;
    }

    write(out: BinaryWriter): MoverData {
        return {
            name: this.name,
            collection: this.collection,
            isLocalPlayer: this.isLocalPlayer,
            path: out.floats(simplifyPath(this.keys).flat()),
            visible: this.visible,
            strips: this.track.strips,
            mesh: this.mesh ?? null,
            overlays: this.overlays.write(out),
        };
    }
}

/** Leaves out keys on a straight line between others, and turns the short way round. */
export function simplifyPath(keys: Key[]): Key[] {
    let yaw: number | undefined;
    const unwound = keys.map((key): Key => {
        let next = key[4];
        if (yaw !== undefined) {
            next -= Math.round((next - yaw) / (2 * Math.PI)) * 2 * Math.PI;
        }
        yaw = next;
        return [key[0], key[1], key[2], key[3], next, key[5]];
    });

    const result: Key[] = [];
    unwound.forEach((key, i) => {
        const [previous, next] = [result[result.length - 1], unwound[i + 1]];
        // A gap in time is a jump, so its two sides both have to stay.
        const isContinuous =
            previous && next && unwound[i - 1][0] === key[0] - 1 && next[0] === key[0] + 1;
        if (isContinuous) {
            const f = (key[0] - previous[0]) / (next[0] - previous[0]);
            const isOnLine = key.every(
                (value, k) =>
                    k === 0 || Math.abs(previous[k] + (next[k] - previous[k]) * f - value) < TOLERANCE,
            );
            if (isOnLine) {
                return;
            }
        }
        result.push(key);
    });
    return result;
}
