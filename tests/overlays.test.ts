import { describe, expect, it } from "vitest";

import { BinaryWriter } from "../exporter/src/BinaryWriter";
import { OverlayTrack } from "../exporter/src/OverlayTrack";
import { Overheads } from "../exporter/src/Overheads";
import { PictureStore, textParts } from "../exporter/src/PictureStore";
import type { GameCache } from "../exporter/src/gameCache";
import { HitsplatType, resolveHitsplat } from "../exporter/src/overheadTypes";
import { Font, Sprite, readSprites } from "../exporter/src/sprites";
import { Hit, Recording } from "../exporter/vendor/mapviewer/replay/Recording";
import type { VisibleActor } from "../exporter/vendor/mapviewer/replay/ReplayPlayer";

const sprite = (width: number, height: number): Sprite => ({
    width,
    height,
    left: 0,
    top: 0,
    pixelWidth: width,
    pixelHeight: height,
    pixels: new Uint8Array(width * height * 4).fill(255),
});
const font: Font = {
    ascent: 10,
    advances: new Array(256).fill(6),
    letters: Array.from({ length: 256 }, () => sprite(5, 10)),
};
const splat = (background: number): HitsplatType => ({
    background,
    font: -1,
    color: 0xffffff,
    text: "%1",
    textOffset: 0,
});

describe("readSprites", () => {
    it("reads pixels by column, with alpha", () => {
        const file = Int8Array.from([
            // By column with alpha; two columns of colours, then of alpha.
            ...[3, 1, 0, 1, 1, 100, 0, 50, 25],
            // The palette.
            ...[10, 20, 30],
            // Size, colours, left, top, width and height, count.
            ...[0, 4, 0, 4, 1, 0, 1, 0, 2, 0, 2, 0, 2, 0, 1],
        ]);
        const [found] = readSprites(file);
        expect(found).toMatchObject({ width: 4, height: 4, left: 1, top: 2, pixelWidth: 2 });
        const color = [10, 20, 30];
        expect([...found.pixels]).toEqual([
            ...[...color, 100, ...color, 50],
            ...[0, 0, 0, 0, ...color, 25],
        ]);
    });
});

describe("resolveHitsplat", () => {
    const types = new Map<number, HitsplatType>([
        [16, { ...splat(-1), variants: { varbit: 10236, types: [28, 29, 28] } }],
        [43, { ...splat(-1), variants: { varbit: 14196, types: [48, 28, 28] } }],
        [28, splat(1359)],
        [29, splat(1631)],
        [48, splat(3571)],
    ]);
    it.each([
        [16, 0, 0, 1359],
        [16, 1, 0, 1631],
        [16, 9, 0, 1359],
        [43, 1, 0, 3571],
        [43, 0, 1, 1359],
    ])("type %i with settings %i and %i", (id, tintDisabled, maxHitDisabled, background) => {
        const type = resolveHitsplat(types, id, { tintDisabled, maxHitDisabled });
        expect(type?.background).toBe(background);
    });
});

it("centres text, with its shadow behind it", () => {
    const parts = textParts(font, "123", 0, 4, 0xffffff, 2);
    expect(parts.filter(({ layer }) => layer === 2).map(({ x, y }) => [x, y])).toEqual([
        [-9, -6],
        [-3, -6],
        [3, -6],
    ]);
    expect(parts[0]).toMatchObject({ x: -8, y: -5, layer: 1, color: 0 });
});

describe("Overheads", () => {
    const hit = (start: number, amount: number, end = start + 1): Hit => ({
        start,
        end,
        target: "npc",
        amount,
        type: 28,
        tintDisabled: 0,
        maxHitDisabled: 0,
    });

    /** Place of each hitsplat by its name, at each of some times. */
    function placesAt(hits: Hit[], times: number[]) {
        const recording = new Recording();
        hits.forEach((h) => recording.hits.add(h));
        const cache = {
            hitsplats: new Map([[28, splat(1)]]),
            healthBars: new Map(),
            sprites: { get: (id: number) => (id === 1 ? background : undefined) },
            fonts: { get: () => font },
        } as unknown as GameCache;
        const background = sprite(24, 23);
        const overheads = new Overheads(cache, recording, new PictureStore(new BinaryWriter()));
        const visible = {
            actor: { id: "npc", headIcons: { at: () => undefined } },
            sample: { pose: { height: 200, healthRatio: -1, healthScale: -1 } },
            size: 1,
        } as unknown as VisibleActor;
        return times.map((time) => {
            const track = new OverlayTrack();
            overheads.add(track, Math.round(time * 50), time, visible);
            return Object.fromEntries(track.overlays.map(({ name, offset }) => [name, offset]));
        });
    }

    it("keeps a hitsplat in its place when an earlier one goes", () => {
        expect(placesAt([hit(0, 1), hit(0.5, 2), hit(1.2, 3)], [0, 0.6, 1.1, 1.3])).toEqual([
            { "Hitsplat 1": [0, 0] },
            { "Hitsplat 1": [0, 0], "Hitsplat 2": [0, 20] },
            { "Hitsplat 2": [0, 20] },
            { "Hitsplat 2": [0, 20], "Hitsplat 3": [0, 0] },
        ]);
    });

    it("replaces the hitsplat that would go first when there are too many", () => {
        const hits = [1, 2, 3, 4, 5].map((amount) => hit(amount / 10, amount));
        const [found] = placesAt(hits, [0.1, 0.2, 0.3, 0.4, 0.5]).slice(-1);
        expect(found).toEqual({
            "Hitsplat 5": [0, 0],
            "Hitsplat 2": [0, 20],
            "Hitsplat 3": [-15, 10],
            "Hitsplat 4": [15, 10],
        });
    });
});
