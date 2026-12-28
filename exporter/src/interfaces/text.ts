import type { Font } from "../sprites";

/** A letter as it is to be drawn. */
export interface Letter {
    /** In Windows-1252, which the fonts are in. */
    code: number;
    /** Instead of that of the whole text. */
    color?: number;
    underline?: number;
    strike?: number;
}

const SPACE = " ".charCodeAt(0);
const HYPHEN = "-".charCodeAt(0);
const STRIKE_COLOR = 0x800000;
/** Letters that would start a tag, or that are hard to type. */
const LETTER_TAGS: Record<string, string> = {
    lt: "<",
    gt: ">",
    nbsp: "\u00a0",
    shy: "\u00ad",
    times: "\u00d7",
    euro: "\u20ac",
    copy: "\u00a9",
    reg: "\u00ae",
};
/** Those of Windows-1252 that Unicode has elsewhere, from code 128. */
const WINDOWS_LETTERS =
    "\u20ac?\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152?\u017d?" +
    "?\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153?\u017e\u0178";

export function widthOf(font: Font, line: Letter[]): number {
    return line.reduce((sum, { code }) => sum + font.advances[code], 0);
}

/** The letters of each line, where words that don't fit go to the next. */
export function breakLines(font: Font, text: string, width = Infinity): Letter[][] {
    return readLines(fillIn(text)).flatMap((letters) => {
        const lines: Letter[][] = [];
        let [start, breakAt, used] = [0, -1, 0];
        for (let i = 0; i < letters.length; i++) {
            const { code } = letters[i];
            used += font.advances[code];
            if (used > width && breakAt > start && code !== SPACE) {
                lines.push(letters.slice(start, breakAt));
                start = breakAt;
                used = widthOf(font, letters.slice(start, i + 1));
            }
            if (code === SPACE || code === HYPHEN) {
                breakAt = i + 1;
            }
        }
        lines.push(letters.slice(start));
        return lines.map(withoutEndSpace);
    });
}

const withoutEndSpace = (line: Letter[]) =>
    line.at(-1)?.code === SPACE ? line.slice(0, -1) : line;

/** Reads the tags that are about how letters look. Unknown ones are left out. */
function readLines(text: string): Letter[][] {
    const lines: Letter[][] = [[]];
    const style: Omit<Letter, "code"> = {};
    for (const [, tag, letter] of text.matchAll(/<([^>]*)>|([^])/g)) {
        const [name, value] = (tag ?? "").split("=");
        const color = value ? parseInt(value, 16) : undefined;
        if (name === "br") {
            lines.push([]);
        } else if (name === "col" || name === "/col") {
            style.color = color;
        } else if (name === "u" || name === "/u") {
            style.underline = name === "u" ? (color ?? 0) : undefined;
        } else if (name === "str" || name === "/str") {
            style.strike = name === "str" ? (color ?? STRIKE_COLOR) : undefined;
        } else if (letter ?? LETTER_TAGS[name]) {
            lines.at(-1)!.push({ ...style, code: codeOf(letter ?? LETTER_TAGS[name]) });
        }
    }
    return lines;
}

function codeOf(letter: string): number {
    const code = letter.charCodeAt(0);
    const windows = WINDOWS_LETTERS.indexOf(letter);
    return windows >= 0 && letter !== "?" ? 128 + windows : code < 256 ? code : 63;
}

export const withoutTags = (text: string) => text.replaceAll(/<[^>]*>/g, "");

type Values = Map<string, string>;

/**
 * Fills in the values that a text brings along. `<int_0=1234>` gives one a name,
 * `<int_0:spacer>` shows it, and `<cond,int_0=1,item,items>` chooses by it.
 */
export function fillIn(text: string, values: Values = new Map()): string {
    let filled = "";
    for (let at = 0; at < text.length; at++) {
        const start = /^<(cond,[^,]*|switch|(int|long|bool|str)_\w+(?=[=:>]))/.exec(text.slice(at));
        if (!start) {
            filled += text[at];
            continue;
        }
        const [parts, end] = splitTag(text, at + start[0].length);
        const [kind, condition] = start[1].split(",");
        if (kind === "cond") {
            filled += fillIn(parts[holds(condition, values) ? 1 : 2] ?? "", values);
        } else if (kind === "switch") {
            const choice = Number(values.get(parts[1]) ?? 0);
            filled += fillIn(parts[2 + choice] ?? "", values);
        } else if (parts[0].startsWith("=")) {
            values.set(kind, parts.join().slice(1));
        } else {
            filled += format(values.get(kind) ?? "", parts[0].slice(1));
        }
        at = end;
    }
    return filled;
}

/** What is between the commas of a tag, except for tags in it, and where the tag ends. */
function splitTag(text: string, at: number): [parts: string[], end: number] {
    const parts = [""];
    for (let depth = 0; at < text.length; at++) {
        const letter = text[at];
        if (letter === ">" && depth === 0) {
            break;
        }
        depth += letter === "<" ? 1 : letter === ">" ? -1 : 0;
        if (letter === "," && depth === 0) {
            parts.push("");
        } else {
            parts[parts.length - 1] += letter;
        }
    }
    return [parts, at];
}

const MAX_INT = "2147483647";

function holds(condition: string, values: Values): boolean {
    const [, not, name, sign, other] = /^(!?)(\w+)(?:([<>=])(\w+))?$/.exec(condition) ?? [];
    const value = values.get(name) ?? "";
    if (!sign) {
        return (value !== "" && value !== "0") === (not === "");
    }
    const difference = Number(value) - Number(other === "max_int" ? MAX_INT : other);
    return sign === "=" ? difference === 0 : sign === "<" ? difference < 0 : difference > 0;
}

/** `spacer_1` puts a point before the last digit, and with `_z` only if one follows. */
function format(value: string, how: string): string {
    const [kind, first, second] = how.split("_");
    const number = Number(value);
    const digits = Number(first ?? 0) || 0;
    const point = (from: number, places: number) => {
        const [whole, rest] = (from / 10 ** places).toFixed(places).split(".");
        const shown = how.endsWith("_z") ? rest?.replace(/0+$/, "") : rest;
        return whole.replaceAll(/\B(?=(\d{3})+$)/g, ",") + (shown ? `.${shown}` : "");
    };
    switch (kind) {
        case "spacer":
            return point(number, digits);
        case "percent":
            return `${point(number, digits)}%`;
        case "zeropad":
            return value.padStart(digits, "0");
        case "scale": {
            const power = Math.max(0, Math.floor((String(Math.abs(number)).length - 1) / 3));
            const places = power > 0 ? Number(second ?? 0) || 0 : 0;
            const scaled = Math.trunc((number / 1000 ** power) * 10 ** places);
            return point(scaled, places) + ["", "K", "M", "B", "T"][power];
        }
        default:
            return value;
    }
}
