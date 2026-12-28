import { describe, expect, it } from "vitest";

import type { LocType } from "../exporter/vendor/rs/config/loctype/LocType";
import { GONE, Outcomes } from "../exporter/src/catalog/Outcomes";

/** Objects with an ID, what their makers and players call them, and what can be done with them. */
const OBJECTS = [
    [1, "poordoor", "Door", "Open"],
    [2, "poordooropen", "Door", "Close"],
    [3, "chest_closed", "Chest", "Open"],
    [4, "chest_open", "Chest", "Shut"],
    [5, "lonely_door", "Door", "Open"],
    [6, "oak", "Oak tree", "Chop down"],
    [7, "flax", "Flax", "Pick"],
    [8, "locked_door", "Door", "Pick-lock"],
] as const;

describe("objects that are used", () => {
    const types = OBJECTS.map(
        ([id, , name, action]) =>
            ({
                id,
                name,
                actions: [action],
                sizeX: 1,
                sizeY: 1,
                models: [[id]],
            }) as unknown as LocType,
    );
    const names: string[] = [];
    OBJECTS.forEach(([id, name]) => (names[id] = name));
    const outcomes = new Outcomes(types, names);
    const use = (id: number) => {
        const [, , , action] = OBJECTS[id - 1];
        return outcomes.of(types[id - 1], action);
    };

    it("open and close, going by their names", () => {
        expect([1, 2, 3, 4].map(use)).toEqual([2, 1, 4, 3]);
    });

    it("stay the same if nothing is known", () => {
        expect(use(5)).toBe(5);
        expect(use(8)).toBe(8);
    });

    it("leave a stump, or nothing", () => {
        expect(use(6)).toBe(1356);
        expect(use(7)).toBe(GONE);
    });
});
