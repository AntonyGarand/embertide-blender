import { expect, it } from "vitest";

import { listAreas } from "../exporter/src/listAreas";
import type { Recording } from "../exporter/vendor/mapviewer/replay/Recording";

const npc = (name: string, scene: number, healthRatios: number[], npcId = 1) => ({
    npcId,
    name,
    poses: healthRatios.map((healthRatio, i) => ({ t: scene * 5 + i, scene, healthRatio })),
});

it("tells when areas are, and who was fought the longest", () => {
    const recording = {
        duration: 10,
        scenes: [0, 1].map((index) => ({
            index,
            start: index * 5,
            instance: false,
            regions: { times: [index * 5], values: [{ baseX: 0, baseY: 0 }] },
        })),
        actors: new Map(
            [
                npc("Player", 1, [30, 30, 30, 30], -1),
                npc("Bystander", 0, [-1, -1, -1]),
                npc("Dragon", 1, [30, 20, -1]),
                npc("Rat", 1, [30, -1, -1]),
                npc("Rat", 1, [30, 20, -1]),
            ].map((actor, i) => [String(i), actor]),
        ),
    } as unknown as Recording;

    expect(listAreas(recording)).toEqual([
        { start: 0, end: 5, opponent: null },
        { start: 5, end: 10.02, opponent: "Rat" },
    ]);
});
