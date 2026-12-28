import { describe, expect, it } from "vitest";

import type { ReplayActor } from "../exporter/vendor/mapviewer/replay/Recording";
import type { SeqBase } from "../exporter/vendor/rs/model/seq/SeqBase";
import { SeqFrame } from "../exporter/vendor/rs/model/seq/SeqFrame";
import { SeqTransformType } from "../exporter/vendor/rs/model/seq/SeqTransformType";
import { findIdleSeqs, layerFrames } from "../exporter/src/layers";

const { ORIGIN, ROTATE } = SeqTransformType;

describe("layerFrames", () => {
    const base = { types: [ORIGIN, ROTATE, ORIGIN, ROTATE] } as unknown as SeqBase;
    /** Turns of the groups by an amount that tells the frames apart. */
    const frameOf = (groups: number[], x: number) =>
        new SeqFrame(
            ...([1, base, groups.length, groups, groups.map(() => x)] as const),
            ...([groups.map(() => 0), groups.map(() => 0), groups.map(() => -1), false] as const),
        );

    it("takes what is in the masks from the movement, and every origin from both", () => {
        const [over, under] = layerFrames(frameOf([0, 1, 2, 3], 5), frameOf([1, 2, 3], 9), [3]);
        expect([over.transformGroups, over.transformX]).toEqual([
            [0, 1, 2],
            [5, 5, 5],
        ]);
        expect([under.transformGroups, under.transformX]).toEqual([
            [2, 3],
            [9, 9],
        ]);
        expect([over.transformCount, under.transformCount]).toEqual([3, 2]);
    });
});

describe("findIdleSeqs", () => {
    const [idle, turn, run] = [808, 823, 824];

    it("finds how someone stands, not how they turn or run", () => {
        const poses = [
            { t: 0, x: 0, y: 0, orientation: 0, poseSeqId: idle },
            { t: 5, x: 0, y: 0, orientation: 0, poseSeqId: turn },
            { t: 6, x: 0, y: 0, orientation: 512, poseSeqId: run },
            { t: 7, x: 2, y: 0, orientation: 512, poseSeqId: run },
            { t: 8, x: 4, y: 0, orientation: 512, poseSeqId: idle },
            { t: 9, x: 4, y: 0, orientation: 512, poseSeqId: idle },
        ];
        const actor = { motion: { t: [] }, poses } as unknown as ReplayActor;
        expect(findIdleSeqs(actor)).toEqual(new Set([idle]));
    });
});
