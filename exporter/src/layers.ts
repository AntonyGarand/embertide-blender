import type { ReplayActor } from "../vendor/mapviewer/replay/Recording";
import type { SeqType } from "../vendor/rs/config/seqtype/SeqType";
import { SeqFrame } from "../vendor/rs/model/seq/SeqFrame";
import { SeqTransformType } from "../vendor/rs/model/seq/SeqTransformType";

/** Whether an animation leaves parts of the body to how someone moves. */
export function isLayered(action: SeqType, movement: SeqType): boolean {
    return !!action.masks && !action.isSkeletalSeq() && !movement.isSkeletalSeq();
}

/**
 * The parts of two frames that show when an animation plays over a movement: its masks
 * list what it leaves to the movement. They come one after the other, as in the game.
 */
export function layerFrames(action: SeqFrame, movement: SeqFrame, masks: number[]): SeqFrame[] {
    const left = new Set(masks);
    return [
        keepGroups(action, (group) => !left.has(group)),
        keepGroups(movement, (group) => left.has(group)),
    ];
}

function keepGroups(frame: SeqFrame, isKept: (group: number) => boolean): SeqFrame {
    const kept = frame.transformGroups.flatMap((group, i) =>
        i < frame.transformCount &&
        (isKept(group) || frame.base.types[group] === SeqTransformType.ORIGIN)
            ? [i]
            : [],
    );
    const pick = (values: number[]) => kept.map((i) => values[i]);
    return new SeqFrame(
        frame.frameLength,
        frame.base,
        kept.length,
        pick(frame.transformGroups),
        pick(frame.transformX),
        pick(frame.transformY),
        pick(frame.transformZ),
        pick(frame.resetOriginGroups),
        frame.hasAlphaTransform,
        frame.hasColorTransform,
    );
}

/**
 * How someone stands, which the game doesn't layer. Recordings don't say which of the
 * movements that is, so it is what they mostly do while they neither move nor turn.
 */
export function findIdleSeqs({ motion, poses }: ReplayActor): Set<number> {
    const { t, x, y, orientation, poseSeqId } =
        motion.t.length > 0
            ? motion
            : {
                  t: poses.map((pose) => pose.t),
                  x: poses.map((pose) => pose.x),
                  y: poses.map((pose) => pose.y),
                  orientation: poses.map((pose) => pose.orientation),
                  poseSeqId: poses.map((pose) => pose.poseSeqId),
              };
    const balance = new Map<number, number>();
    for (let i = 1; i < t.length; i++) {
        const isStill =
            x[i] === x[i - 1] && y[i] === y[i - 1] && orientation[i] === orientation[i - 1];
        const seconds = t[i] - t[i - 1];
        const seqId = poseSeqId[i - 1];
        balance.set(seqId, (balance.get(seqId) ?? 0) + (isStill ? seconds : -seconds));
    }
    return new Set([...balance].flatMap(([seqId, seconds]) => (seconds > 0 ? [seqId] : [])));
}
