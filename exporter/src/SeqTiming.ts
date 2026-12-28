import type { SeqType } from "../vendor/rs/config/seqtype/SeqType";

/** When each frame of an animation starts, in client ticks. */
export class SeqTiming {
    readonly starts: number[] = [];
    readonly length: number;
    /** Tick a repeating animation goes back to. */
    readonly loopStart: number;

    constructor(readonly seqType: SeqType) {
        const skeletal = seqType.isSkeletalSeq();
        const count = skeletal
            ? Math.max(0, seqType.getSkeletalDuration())
            : (seqType.frameIds?.length ?? 0);
        let time = 0;
        for (let i = 0; i < count; i++) {
            this.starts.push(time);
            time += skeletal ? 1 : Math.max(1, seqType.frameLengths?.[i] ?? 1);
        }
        this.length = time;
        const { frameStep } = seqType;
        this.loopStart = frameStep > 0 && frameStep <= count ? this.starts[count - frameStep] : 0;
    }

    /** Id of the animation. */
    get seqId(): number {
        return this.seqType.id;
    }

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
}
