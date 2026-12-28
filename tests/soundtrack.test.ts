import { describe, expect, it } from "vitest";

import { volumeAt } from "../exporter/src/SoundtrackExporter";
import { MusicPlan } from "../exporter/src/audio/MusicPlan";
import { isInside, musicAt } from "../exporter/src/audio/musicAreas";
import { readMidi } from "../exporter/src/audio/midi";
import { toWav } from "../exporter/src/audio/wav";

describe("MusicPlan", () => {
    const plan = () => new MusicPlan(() => 100);

    it("keeps playing while the track belongs to where they are", () => {
        const music = plan();
        music.addTick(0, [[1, 2]]);
        music.addTick(30, [[3], [1]]);
        music.addTick(60, []);
        expect(music.cues).toEqual([{ track: 1, tick: 0 }]);
    });

    it("changes to the most telling place", () => {
        const music = plan();
        music.addTick(0, [[1]]);
        music.addTick(30, [[3], [4]]);
        expect(music.cues).toEqual([
            { track: 1, tick: 0 },
            { track: 3, tick: 30 },
        ]);
    });

    it("lets the tracks of a place take turns", () => {
        const music = plan();
        for (const tick of [0, 90, 120, 240]) {
            music.addTick(tick, [[1, 2]]);
        }
        expect(music.cues.map(({ track }) => track)).toEqual([1, 2, 1]);
    });

    it("repeats a track on its own, also where there is no music", () => {
        const music = plan();
        music.addTick(0, [[1]]);
        music.addTick(120, []);
        expect(music.cues.map(({ track }) => track)).toEqual([1, 1]);
    });
});

describe("musicAt", () => {
    it("knows the music of places", () => {
        expect(musicAt(3222, 3218)[0]).toContain("Harmony");
        expect(musicAt(1952, 5664)[0]).toEqual(["The Gauntlet"]);
        expect(musicAt(0, 0)).toEqual([]);
    });

    it("tells what is inside a shape with a dent", () => {
        const shape = [0, 0, 10, 0, 10, 10, 5, 2, 0, 10];
        expect(isInside(shape, 1, 5)).toBe(true);
        expect(isInside(shape, 5, 5)).toBe(false);
    });
});

describe("volumeAt", () => {
    const from = { x: 10, y: 10, range: 10 };

    it("fades with the distance", () => {
        expect(volumeAt(from, { x: 10.5, y: 10.5 })).toBe(1);
        expect(volumeAt(from, { x: 11.5, y: 10.5 })).toBe(1);
        expect(volumeAt(from, { x: 16.5, y: 10.5 })).toBeCloseTo(0.5);
        expect(volumeAt(from, { x: 30, y: 10.5 })).toBe(0);
    });
});

describe("readMidi", () => {
    it("times notes by the tempo at that moment", () => {
        const track = [
            // A note at once, and its end after 96 ticks of the default half a second.
            ...[0, 0x90, 60, 100, 96, 0x80, 60, 0],
            // A quarter now takes a second.
            ...[0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40],
            ...[96, 0x90, 62, 100],
            ...[0, 0xff, 0x2f, 0],
        ];
        const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 0, 96];
        const chunk = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length];
        const events = readMidi(Uint8Array.from([...header, ...chunk, ...track]));
        expect(events.map(({ type, time }) => [type, time])).toEqual([
            ["note", 0],
            ["release", 0.5],
            ["note", 1.5],
        ]);
    });
});

describe("toWav", () => {
    it("writes the channels side by side, and cuts off what is too loud", () => {
        const channels = [Float32Array.of(0, 1), Float32Array.of(-1, 2)];
        const wav = toWav({ channels, sampleRate: 22050 });
        expect(wav.readUInt32LE(24)).toBe(22050);
        expect([0, 2, 4, 6].map((offset) => wav.readInt16LE(44 + offset))).toEqual([
            0, -32767, 32767, 32767,
        ]);
    });
});
