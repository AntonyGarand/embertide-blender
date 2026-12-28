import { describe, expect, it } from "vitest";

import type { SeqType } from "../exporter/vendor/rs/config/seqtype/SeqType";
import { LayeredTiming, type SeqTiming } from "../exporter/src/SeqTiming";
import { StripTrack } from "../exporter/src/StripTrack";

function timingOf(starts: number[], length: number, loopStart = 0): SeqTiming {
    return {
        id: 7,
        starts,
        length,
        loopStart,
        frameAt: (tick: number) =>
            Math.max(
                0,
                starts.findLastIndex((start) => start <= tick),
            ),
    } as unknown as SeqTiming;
}

/** What Blender shows: repeats a strip that is longer than its animation. */
function playBack(track: StripTrack, timing: SeqTiming): number[] {
    return track.strips.flatMap(([, , start, end, offset, isHeld]) =>
        Array.from({ length: end - start }, (_, i) =>
            timing.frameAt(isHeld ? offset : offset === 0 ? i % timing.length : offset + i),
        ),
    );
}

function record(frames: number[], timing: SeqTiming): StripTrack {
    const track = new StripTrack();
    frames.forEach((frame, tick) => track.show(tick, 0, frame, timing));
    return track;
}

describe("StripTrack", () => {
    const timing = timingOf([0, 2, 5], 6);

    it.each([
        ["whole passes", [0, 0, 1, 1, 1, 2, 0, 0, 1, 1, 1, 2, 0, 0]],
        ["a first frame that is held a tick longer", [0, 0, 0, 1, 1, 1, 2, 0, 0, 1]],
        ["a start halfway", [1, 1, 1, 2, 0, 0, 1]],
        ["an animation that starts again", [0, 0, 1, 0, 0, 0, 1, 1]],
        ["frames that are skipped or held", [0, 2, 2, 2, 1, 1, 1, 1, 1]],
        ["a frame that is held in between", [0, 0, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1]],
    ])("plays back %s", (_, frames) => {
        expect(playBack(record(frames, timing), timing)).toEqual(frames);
    });

    it("plays back an animation that loops to its middle", () => {
        const loops = timingOf([0, 2, 4], 6, 2);
        const frames = [0, 0, 1, 1, 2, 2, 1, 1, 2, 2, 1, 1];
        expect(playBack(record(frames, loops), loops)).toEqual(frames);
    });

    it("uses one strip for as long as an animation repeats", () => {
        const pass = [0, 0, 1, 1, 1, 2];
        const track = record([0, ...pass, ...pass, ...pass, ...pass], timing);
        expect(track.strips.length).toBeLessThanOrEqual(2);
    });

    it("starts a new strip for another animation, another rig, and after a gap", () => {
        const track = new StripTrack();
        track.show(0, 0, 0);
        track.show(1, 0, 0);
        track.show(2, 1, 0);
        track.show(9, 1, 0);
        track.show(10, 1, 0, timing);
        expect(track.strips.map(([rig, seqId, start, end]) => [rig, seqId, start, end])).toEqual([
            [0, -1, 0, 2],
            [1, -1, 2, 3],
            [1, -1, 9, 10],
            [1, 7, 10, 11],
        ]);
    });

    it("plays back animations over each other in one strip", () => {
        const layered = new LayeredTiming(-2, {} as SeqType, {} as SeqType);
        const track = new StripTrack();
        const shown: [number, number][] = [
            [0, 3],
            [0, 3],
            [0, 0],
            [1, 0],
            [1, 1],
            [1, 1],
        ];
        shown.forEach((frames, tick) => track.show(tick, 0, layered.show(...frames), layered));
        expect(track.strips).toEqual([[0, -2, 0, 6, 0]]);
        expect(shown.map((_, tick) => layered.frames[layered.frameAt(tick)])).toEqual(shown);
    });

    it("writes a frame that is held once", () => {
        const held = record(
            Array.from({ length: 100 }, () => 1),
            timing,
        );
        expect(held.strips).toEqual([
            [0, 7, 0, 3, 2],
            [0, 7, 3, 100, 2, true],
        ]);
    });
});
