import { describe, expect, it } from "vitest";

import type { GameCache } from "../exporter/src/gameCache";
import { Component, ComponentType } from "../exporter/src/interfaces/Component";
import type { InterfaceSet } from "../exporter/src/interfaces/InterfaceSet";
import { ScriptError, ScriptRunner } from "../exporter/src/interfaces/ScriptRunner";
import { boxOf } from "../exporter/src/interfaces/layout";
import { breakLines, fillIn } from "../exporter/src/interfaces/text";
import { windowFor } from "../exporter/src/interfaces/windows";
import type { Font } from "../exporter/src/sprites";

const WINDOW = { width: 512, height: 334 };

function component(values: Partial<Component>, parent?: Component): Component {
    return Object.assign(new Component(1 << 16, ComponentType.LAYER, parent), values);
}

describe("boxOf", () => {
    it("takes sizes and places from the parent", () => {
        const parent = component({ rawX: 10, rawWidth: 100, rawHeight: 50 });
        const minus = { rawWidth: 20, widthMode: 1, rawHeight: 1 << 13, heightMode: 2 };
        const child = component({ ...minus, xMode: 1, yMode: 2, rawY: 5 }, parent);
        expect(boxOf(child, WINDOW)).toEqual({ x: 10, y: 20, width: 80, height: 25 });
    });

    it("uses all of what scrolls", () => {
        const parent = component({ rawWidth: 100, rawHeight: 50, scrollHeight: 400 });
        const child = component({ widthMode: 1, heightMode: 1 }, parent);
        expect(boxOf(child, WINDOW)).toMatchObject({ width: 100, height: 400 });
    });
});

describe("windowFor", () => {
    it("knows side panels by their name or size", () => {
        expect(windowFor("friends", [])).toEqual({ width: 190, height: 261 });
        expect(windowFor("bankside", [])).toEqual({ width: 190, height: 261 });
        const tall = component({ rawWidth: 190, rawHeight: 261 });
        expect(windowFor("", [tall])).toEqual({ width: 190, height: 261 });
    });

    it("makes room for what is bigger than the usual window", () => {
        const wide = component({ rawWidth: 600, rawHeight: 100 });
        expect(windowFor("", [wide])).toEqual({ width: 600, height: 334 });
    });
});

describe("breakLines", () => {
    const font: Font = { ascent: 10, advances: new Array(256).fill(5), letters: [] };
    const linesOf = (text: string, width?: number) =>
        breakLines(font, text, width).map((line) =>
            String.fromCharCode(...line.map(({ code }) => code)),
        );

    it("breaks between words, and at tags", () => {
        expect(linesOf("one two three", 40)).toEqual(["one two", "three"]);
        expect(linesOf("one<br>two <lt>3<gt>")).toEqual(["one", "two <3>"]);
    });

    it("keeps a word that is too long whole", () => {
        expect(linesOf("abcdefghij", 20)).toEqual(["abcdefghij"]);
    });

    it("gives letters the colour of the tag they are in", () => {
        const [line] = breakLines(font, "a<col=ff0000>b</col>c");
        expect(line.map(({ color }) => color)).toEqual([undefined, 0xff0000, undefined]);
    });
});

describe("fillIn", () => {
    it("shows values and chooses by them", () => {
        const text = "<int_0=1234><int_0:spacer> <cond,int_0=1,coin,coins>";
        expect(fillIn(text)).toBe("1,234 coins");
    });

    it("leaves other tags for later", () => {
        expect(fillIn("<col=ffffff>x</col>")).toBe("<col=ffffff>x</col>");
    });
});

type Step = [instruction: number, operand: number | string];

const [PUSH, PUSH_TEXT, IF_LESS, JUMP, RETURN] = [0, 3, 9, 6, 21];
const [LOAD, STORE, CALL, ADD] = [33, 34, 40, 4000];
const [CREATE, SET_TEXT] = [100, 1112];

/** Writes a script in the way the game does, with the numbers it takes. */
function assemble(steps: Step[], takes: number): Int8Array {
    const bytes: number[] = [0];
    const short = (value: number) => bytes.push((value >> 8) & 255, value & 255);
    for (const [instruction, operand] of steps) {
        short(instruction);
        if (typeof operand === "string") {
            bytes.push(...[...operand].map((letter) => letter.charCodeAt(0)), 0);
        } else if (instruction >= 100 || instruction === RETURN) {
            bytes.push(operand);
        } else {
            short(operand >> 16);
            short(operand);
        }
    }
    short(0);
    short(steps.length);
    [4, 0, 0, takes, 0, 0].forEach(short);
    bytes.push(0);
    short(1);
    return Int8Array.from(bytes);
}

function runScripts(scripts: Record<number, [Step[], takes?: number]>, component: Component) {
    const index = {
        archiveExists: (id: number) => id in scripts,
        getFile: (id: number) => ({ data: assemble(scripts[id][0], scripts[id][1] ?? 0) }),
    };
    const cache = { files: { scripts: index } } as unknown as GameCache;
    const interfaces = {
        find: (id: number) => (id === component.id ? component : undefined),
    } as InterfaceSet;
    const runner = new ScriptRunner(cache, interfaces);
    runner.handle([1], component);
    return runner;
}

describe("ScriptRunner", () => {
    it("lets scripts make components, in a loop and by calling others", () => {
        const layer = component({});
        const create: Step[] = [
            ...[layer.id, ComponentType.TEXT].map((value): Step => [PUSH, value]),
            [LOAD, 0],
            [PUSH, 0],
            [CREATE, 0],
            [PUSH_TEXT, "hello"],
            [SET_TEXT, 0],
            [RETURN, 0],
        ];
        const loop: Step[] = [
            [LOAD, 0],
            [PUSH, 3],
            [IF_LESS, 1],
            [JUMP, 7],
            [LOAD, 0],
            [CALL, 2],
            [LOAD, 0],
            [PUSH, 1],
            [ADD, 0],
            [STORE, 0],
            [JUMP, -11],
            [RETURN, 0],
        ];
        runScripts({ 1: [loop], 2: [create, 1] }, layer);
        expect(layer.children.map((child) => child?.text)).toEqual(["hello", "hello", "hello"]);
    });

    it("stops scripts that don't end or ask for too much", () => {
        const run = (steps: Step[]) => () => runScripts({ 1: [steps] }, component({}));
        expect(run([[JUMP, -1]])).toThrow(ScriptError);
        expect(run([[ADD, 0]])).toThrow(ScriptError);
        expect(run([[CALL, 7]])).toThrow("There is no script 7");
    });
});
