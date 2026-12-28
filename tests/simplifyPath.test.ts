import { expect, it } from "vitest";

import { simplifyPath } from "../exporter/src/Mover";

type Keys = Parameters<typeof simplifyPath>[0];

it("keeps only the ends of a straight walk", () => {
    const keys: Keys = [0, 1, 2, 3, 4].map((tick) => [tick, tick / 10, 0, 0, 0, 0]);
    expect(simplifyPath(keys)).toEqual([keys[0], keys[4]]);
});

it("keeps corners", () => {
    const keys: Keys = [0, 1, 2, 2, 2].map((x, tick) => [tick, x, 0, 0, 0, 0]);
    expect(simplifyPath(keys).map(([tick]) => tick)).toEqual([0, 2, 4]);
});

it("doesn't glide through the time something was away", () => {
    const keys: Keys = [0, 1, 2, 10, 11, 12].map((tick) => [tick, tick, 0, 0, 0, 0]);
    expect(simplifyPath(keys).map(([tick]) => tick)).toEqual([0, 2, 10, 12]);
});

it("turns the short way round", () => {
    const keys: Keys = [
        [0, 0, 0, 0, 3, 0],
        [1, 0, 0, 0, -3, 0],
    ];
    expect(simplifyPath(keys)[1][4]).toBeCloseTo(2 * Math.PI - 3);
});
