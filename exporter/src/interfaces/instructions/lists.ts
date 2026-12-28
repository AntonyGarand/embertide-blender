import type { Instruction } from "../ScriptRunner";
import { ScriptArray } from "../ScriptArray";

export const LISTS: [number, Instruction][] = [
    [
        8000,
        (run) => {
            const other = run.object();
            run.array().sort(other instanceof ScriptArray ? other : null);
        },
    ],
    [8002, (run) => run.object() === null],
    [
        8003,
        (run) => {
            const array = run.object();
            return array instanceof ScriptArray ? array.values.length : 0;
        },
    ],
    [
        8005,
        (run) => {
            const [start, end, type] = run.take(3);
            const value = run.typed(type);
            const index = run.array().range(start, end).indexOf(value);
            return index === -1 ? -1 : index + start;
        },
    ],
    [
        8007,
        (run) => {
            const [start, end, type] = run.take(3);
            const value = run.typed(type);
            const array = run.object();
            return array instanceof ScriptArray
                ? array.range(start, end).filter((other) => other === value).length
                : 0;
        },
    ],
    [
        8009,
        (run) => {
            const { values, isText } = run.array();
            return values.length > 0
                ? values.reduce((highest, value) => (value > highest ? value : highest))
                : isText
                  ? ""
                  : -1;
        },
    ],
    [
        8010,
        (run) => {
            const [start, end, type] = run.take(3);
            const value = run.typed(type);
            run.array().values.fill(value, start, end === -1 ? undefined : end);
        },
    ],
    // What this does to a list is unknown.
    [
        8011,
        (run) => {
            run.take(3);
            run.array();
        },
    ],
    [
        8019,
        (run) => {
            const separator = run.text();
            return run.array().values.join(separator);
        },
    ],
    [
        8022,
        (run) => {
            const [typeCode, length] = run.take(3);
            return ScriptArray.ofLength(typeCode, length);
        },
    ],
    [
        8024,
        (run) => {
            const value = run.typed(run.number());
            run.array().values.push(value);
        },
    ],
    [
        8027,
        (run) => {
            const { values } = run.array();
            run.array().values.push(...values);
        },
    ],
];
