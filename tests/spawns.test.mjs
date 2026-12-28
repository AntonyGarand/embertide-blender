import { describe, expect, it } from "vitest";

import { listSpawns } from "../scripts/spawns.mjs";

describe("places of NPCs", () => {
    it("are divided among the variants that are there", () => {
        const locations = [
            { location: "Field", levels: "2", plane: 0, coordinates: [{ x: 10, y: 20 }] },
            { location: "Deadman arena", levels: "2", plane: 0, coordinates: [{ x: 1, y: 1 }] },
        ];
        const goblins = [
            { id: 1, name: "Goblin", combatLevel: 2, locations },
            { id: 2, name: "Goblin", combatLevel: 5, locations },
        ];
        expect(listSpawns(goblins, [], [])).toEqual([[1, 10, 20, 0]]);
    });

    it("come from the maps on the wiki's pages for others", () => {
        const people = [
            { id: 7, name: "Hans", position: { x: 5, y: 6 } },
            { id: 8, name: "Duke" },
            { id: 9, name: "Ghost", historical: true, position: { x: 1, y: 1 } },
        ];
        const maps = [{ name: "Duke", x: 30, y: 40, plane: 1, mtype: "pin" }];
        expect(listSpawns([], people, maps)).toEqual([
            [7, 5, 6, 0],
            [8, 30, 40, 1],
        ]);
    });
});
