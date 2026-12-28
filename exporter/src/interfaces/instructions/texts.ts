import type { Instruction } from "../ScriptRunner";
import { compare } from "../ScriptArray";
import { breakLines, widthOf, withoutTags } from "../text";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** Dates count the days from 27 February 2002. */
const FIRST_DAY = 11745;
const DAY_MS = 86_400_000;

const ofText =
    (change: (text: string) => string | number | boolean): Instruction =>
    (run) =>
        change(run.text());

/** For what follows on a text and a number. */
const ofTextAndNumber =
    (change: (text: string, number: number) => string | number): Instruction =>
    (run) =>
        change(run.text(), run.number());

const matches = (pattern: RegExp) => (run: Parameters<Instruction>[0]) =>
    pattern.test(String.fromCharCode(run.number()));

export const TEXTS: [number, Instruction][] = [
    [
        37,
        (run, count) =>
            Array.from({ length: count }, () => run.text())
                .reverse()
                .join(""),
    ],
    [4100, ofTextAndNumber((text, number) => text + number)],
    [
        4101,
        (run) => {
            const end = run.text();
            return run.text() + end;
        },
    ],
    [4102, ofTextAndNumber((text, number) => text + (number < 0 ? "" : "+") + number)],
    [4103, ofText((text) => text.toLowerCase())],
    [
        4104,
        (run) => {
            const date = new Date((FIRST_DAY + run.number()) * DAY_MS);
            return `${date.getUTCDate()}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
        },
    ],
    [4106, (run) => String(run.number())],
    [
        4107,
        (run) => {
            const second = run.text();
            return compare(run.text(), second);
        },
    ],
    [
        4108,
        (run) => {
            const [width, id] = run.take(2);
            const text = run.text();
            const font = run.cache.fonts.get(id);
            return font && text ? breakLines(font, text, width).length : 0;
        },
    ],
    [
        4109,
        (run) => {
            const [width, id] = run.take(2);
            const text = run.text();
            const font = run.cache.fonts.get(id);
            const lines = font ? breakLines(font, text, width) : [];
            return Math.max(0, ...lines.map((line) => widthOf(font!, line)));
        },
    ],
    [
        4110,
        (run) => {
            const second = run.text();
            const first = run.text();
            return run.number() === 1 ? first : second;
        },
    ],
    [4111, ofText((text) => text.replaceAll("<", "<lt>"))],
    [4112, ofTextAndNumber((text, code) => text + String.fromCharCode(code))],
    [4113, matches(/[ -~\u00a0-\u00ff\u20ac\u0152\u2014\u0153\u0178]/)],
    [4114, matches(/[a-z0-9]/i)],
    [4115, matches(/[a-z]/i)],
    [4116, matches(/[0-9]/)],
    [4117, ofText((text) => text.length)],
    [
        4118,
        (run) => {
            const [start, end] = run.take(2);
            return run.text().slice(start, end);
        },
    ],
    [4119, ofText(withoutTags)],
    [4120, ofTextAndNumber((text, code) => text.indexOf(String.fromCharCode(code)))],
    [
        4121,
        (run) => {
            const searched = run.text();
            return run.text().indexOf(searched, run.number());
        },
    ],
    [4122, ofText((text) => text.toUpperCase())],
    [4036, ofText((text) => parseInt(text, 10) || (text.startsWith("0") ? 0 : -1))],
    [4125, (run) => String(run.long())],
];
