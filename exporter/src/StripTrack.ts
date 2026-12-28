import { LayeredTiming, type Timing } from "./SeqTiming";

/** No animation: the model as it was made. */
export const STILL = -1;

/**
 * An animation playing on a rig: [rig, seq, first tick, tick after the last, start within it].
 * One that is held stays at its start.
 */
export type Strip = [
    rig: number,
    seqId: number,
    start: number,
    end: number,
    offset: number,
    isHeld?: true,
];

/**
 * Turns the frame shown at every tick into as few stretches of ordinary playback
 * as possible. A stretch ends wherever playing on would have shown another frame,
 * so what they show together is exactly what was given.
 */
export class StripTrack {
    readonly strips: Strip[] = [];
    private current?: Strip;
    /** Tick within the animation that was shown last, and its frame. */
    private position = 0;
    private frame = 0;

    /** Without timing the model is still. */
    show(tick: number, rig: number, frame: number, timing?: Timing): void {
        const seqId = timing?.id ?? STILL;
        const strip = this.current;
        if (strip && strip[0] === rig && strip[1] === seqId && strip[3] === tick) {
            const next = strip[5] ? undefined : this.next(strip, frame, timing);
            if (next !== undefined) {
                this.position = next;
                this.frame = frame;
                strip[3] = tick + 1;
                return;
            }
            // It stays in a frame for longer than it would by itself.
            if (timing && frame === this.frame) {
                if (strip[5]) {
                    strip[3] = tick + 1;
                } else {
                    this.current = [rig, seqId, tick, tick + 1, timing.starts[frame], true];
                    this.strips.push(this.current);
                }
                return;
            }
        }

        // The client holds the first frame for a tick more, but not after a loop.
        const looped = strip?.[1] === seqId && strip[3] === tick;
        const isExact = !timing || timing instanceof LayeredTiming || looped;
        this.position = timing && frame > 0 ? timing.starts[frame] : isExact ? 0 : -1;
        this.frame = frame;
        this.current = [rig, seqId, tick, tick + 1, this.position];
        this.strips.push(this.current);
    }

    /** Plays an animation over and over. */
    loop(start: number, end: number, rig: number, timing: Timing): void {
        this.strips.push([rig, timing.id, start, end, 0]);
    }

    private next(strip: Strip, frame: number, timing?: Timing): number | undefined {
        if (!timing) {
            return 0;
        }
        const position = this.position + 1;
        if (position < timing.length) {
            return timing.frameAt(position) === frame ? position : undefined;
        }
        // A repeated strip starts over from its beginning, so that has to be a whole pass.
        const startsOver = timing.loopStart === 0 && strip[4] === 0;
        return startsOver && frame === 0 ? 0 : undefined;
    }
}
