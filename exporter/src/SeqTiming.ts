import type { SeqType } from "../vendor/rs/config/seqtype/SeqType";

/** When each frame of something that plays starts, in client ticks. */
export abstract class Timing {
    readonly starts: number[] = [];
    length = 0;
    /** Tick a repeating animation goes back to. */
    loopStart = 0;

    /** @param id Tells apart what plays on a rig. */
    constructor(readonly id: number) {}

    get frameCount(): number {
        return this.starts.length;
    }

    /** Before its start an animation holds its first frame. */
    frameAt(tick: number): number {
        let frame = 0;
        while (frame < this.starts.length - 1 && this.starts[frame + 1] <= tick) {
            frame++;
        }
        return frame;
    }

    protected add(ticks: number): void {
        this.starts.push(this.length);
        this.length += ticks;
    }
}

/** Client ticks of a last frame that is there to be cut off, like that of a death. */
const HELD_TICKS = 100;

/** An animation of the game. */
export class SeqTiming extends Timing {
    constructor(readonly seqType: SeqType) {
        super(seqType.id);
        const skeletal = seqType.isSkeletalSeq();
        const count = skeletal
            ? Math.max(0, seqType.getSkeletalDuration())
            : (seqType.frameIds?.length ?? 0);
        for (let i = 0; i < count; i++) {
            this.add(skeletal ? 1 : Math.max(1, seqType.frameLengths?.[i] ?? 1));
        }
        const { frameStep } = seqType;
        if (frameStep > 0 && frameStep <= count) {
            this.loopStart = this.starts[count - frameStep];
        }
    }

    /** Client ticks that it takes. When it repeats, some skip their start. */
    playLength(times = 1): number {
        const lastFrame = this.length - (this.starts[this.frameCount - 1] ?? 0);
        const held = lastFrame > HELD_TICKS ? lastFrame - 1 : 0;
        return this.length - held + (times - 1) * (this.length - this.loopStart);
    }
}

/**
 * An animation played over another, like an attack while running. Each has a clock of
 * its own, so this holds what they showed together one time, and grows as that goes on.
 */
export class LayeredTiming extends Timing {
    /** The frame of either, for each frame of this. */
    readonly frames: [action: number, movement: number][] = [];

    constructor(
        id: number,
        readonly action: SeqType,
        readonly movement: SeqType,
    ) {
        super(id);
    }

    /** Shows two frames for the next tick, and returns which of its own that is. */
    show(action: number, movement: number): number {
        const last = this.frames[this.frames.length - 1];
        if (last?.[0] === action && last[1] === movement) {
            this.length++;
        } else {
            this.frames.push([action, movement]);
            this.add(1);
        }
        return this.frames.length - 1;
    }
}
