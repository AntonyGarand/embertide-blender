import { expect, it } from "vitest";

import { splitAreas } from "../exporter/src/areas";
import type { Recording } from "../exporter/vendor/mapviewer/replay/Recording";

type Base = [time: number, baseX: number, baseY: number];

function recordingOf(duration: number, ...scenes: { start: number; bases: Base[] }[]): Recording {
    return {
        duration,
        scenes: scenes.map(({ start, bases }, index) => ({
            index,
            start,
            instance: false,
            regions: {
                times: bases.map(([time]) => time),
                values: bases.map(([, baseX, baseY]) => ({ baseX, baseY })),
            },
        })),
    } as unknown as Recording;
}

it("keeps parts of the map someone walks through together", () => {
    const [area, ...others] = splitAreas(
        recordingOf(10, {
            start: 0,
            bases: [
                [0, 3200, 3200],
                [4, 3240, 3192],
            ],
        }),
    );
    expect(others).toEqual([]);
    expect(area).toMatchObject({
        firstTick: 0,
        lastTick: 500,
        baseX: 3200,
        baseY: 3192,
        sizeX: 144,
        sizeY: 112,
    });
});

it("makes an area for each scene and for places far apart, without gaps or overlap", () => {
    const areas = splitAreas(
        recordingOf(
            10,
            {
                start: 0,
                bases: [
                    [0, 3200, 3200],
                    [4, 1600, 3200],
                ],
            },
            { start: 6, bases: [[6, 9000, 100]] },
        ),
    );
    expect(areas.map(({ firstTick, lastTick }) => [firstTick, lastTick])).toEqual([
        [0, 199],
        [200, 299],
        [300, 500],
    ]);
});
