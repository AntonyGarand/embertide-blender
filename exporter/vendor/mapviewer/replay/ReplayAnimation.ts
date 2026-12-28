import type { SeqType } from "../../rs/config/seqtype/SeqType";
import { CLIENT_TICKS_PER_SECOND } from "./Recording";

/**
 * Frame of an animation `elapsed` seconds after it was at `startFrame`, or -1
 * once an animation that doesn't repeat is over. Recordings have no clock of
 * their own for animations, so this follows the client's: a frame lasts its
 * length in client ticks, and only the end of a sequence loops.
 */
export function getFrameAt(
    seqType: SeqType,
    startFrame: number,
    elapsed: number,
    repeat = true,
): number {
    // The tolerance keeps a sample taken exactly on a tick from falling before it.
    let ticks = Math.floor(Math.max(0, elapsed) * CLIENT_TICKS_PER_SECOND + 1e-6);
    if (seqType.isSkeletalSeq()) {
        const duration = seqType.getSkeletalDuration();
        if (duration <= 0) {
            return 0;
        }
        const frame = clampFrame(startFrame, duration) + ticks;
        if (frame < duration) {
            return frame;
        }
        const loop = getLoopStart(duration, seqType.frameStep);
        return repeat ? loop + ((frame - duration) % (duration - loop)) : -1;
    }

    const lengths = seqType.frameLengths;
    const count = seqType.frameIds?.length ?? 0;
    if (!lengths || count === 0) {
        return 0;
    }
    const lengthOf = (frame: number) => Math.max(1, lengths[frame] ?? 1);
    let frame = clampFrame(startFrame, count);
    const loop = getLoopStart(count, seqType.frameStep);
    let remaining = 0;
    for (let i = frame; i < count; i++) {
        remaining += lengthOf(i);
    }
    if (ticks > remaining) {
        if (!repeat) {
            return -1;
        }
        let loopTicks = 0;
        for (let i = loop; i < count; i++) {
            loopTicks += lengthOf(i);
        }
        ticks = 1 + ((ticks - remaining - 1) % loopTicks);
        frame = loop;
    }
    // The client moves on once a frame has been shown for longer than its length.
    while (frame < count - 1 && ticks > lengthOf(frame)) {
        ticks -= lengthOf(frame);
        frame++;
    }
    return frame;
}

function clampFrame(frame: number, count: number): number {
    return Math.max(0, Math.min(count - 1, frame));
}

function getLoopStart(count: number, frameStep: number): number {
    return frameStep > 0 && frameStep <= count ? count - frameStep : 0;
}
