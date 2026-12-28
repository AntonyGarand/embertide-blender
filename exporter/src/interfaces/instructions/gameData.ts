import type { Params } from "../../GameData";
import { STRING_TYPE } from "../../dbRows";
import type { Instruction, ScriptRunner } from "../ScriptRunner";
import { ScriptArray } from "../ScriptArray";

type Cache = ScriptRunner["cache"];

const ofItem =
    (describe: (item: ReturnType<Cache["objTypes"]["load"]>) => string | number | boolean) =>
    (run: ScriptRunner) =>
        describe(run.cache.objTypes.load(run.number()));

/** One of the settings that things of a kind can have. */
const paramOf =
    (paramsOf: (cache: Cache, id: number) => Params | undefined): Instruction =>
    (run) => {
        const [id, param] = run.take(2);
        const params = id >= 0 ? paramsOf(run.cache, id) : undefined;
        return run.cache.data.param(params, param);
    };

const enumValue: Instruction = (run) => {
    const [id, key] = run.take(2);
    const { keys, values, empty } = run.cache.data.enum(id);
    return values[keys.indexOf(key)] ?? empty;
};

/** Columns are packed with their table, and which value of each group is wanted. */
const unpackColumn = (packed: number) => ({
    table: packed >>> 12,
    column: (packed >> 4) & 0xff,
    /** From 1, or 0 for all. */
    part: packed & 0xf,
});

/** The rows of a table in which a column has a value. */
const findRows = (isInLast: boolean, givesCount: boolean): Instruction => {
    return (run) => {
        const { data } = run.cache;
        const value = run.typed(run.number());
        const { table, column } = unpackColumn(run.number());
        const last = new Set(run.rows);
        run.rows = data
            .rowsOf(table)
            .filter((row) => !isInLast || last.has(row.id))
            .filter((row) => data.field(row, table, column).values.includes(value))
            .map(({ id }) => id);
        run.nextRow = 0;
        return givesCount ? run.rows.length : undefined;
    };
};

const allRows = (givesCount: boolean): Instruction => {
    return (run) => {
        run.rows = run.cache.data.rowsOf(run.number()).map(({ id }) => id);
        run.nextRow = 0;
        return givesCount ? run.rows.length : undefined;
    };
};

const field: Instruction = (run) => {
    const { data } = run.cache;
    const [id, packed, index] = run.take(3);
    const { table, column, part } = unpackColumn(packed);
    const { types, values } = data.field(data.row(id), table, column);
    const group = types.map(
        (type, i) =>
            values[index * types.length + i] ??
            (type === STRING_TYPE ? "" : NUMBER_TYPES.has(type) ? 0 : -1),
    );
    return part === 0 && group.length > 0 ? group : (group[part - 1] ?? -1);
};
/** Those of columns with amounts or yes and no, not the id of something. */
const NUMBER_TYPES = new Set([0, 1]);

export const GAME_DATA: [number, Instruction][] = [
    [1, (run, id) => run.cache.vars.getVarp(id) ?? 0],
    [2, (run, id) => void run.cache.vars.setVarp(id, run.number())],
    [25, (run, id) => run.cache.vars.getVarbit(id)],
    [27, (run, id) => void run.cache.vars.setVarbit(id, run.number())],
    [42, (run, id) => run.numbersKept.get(id) ?? 0],
    [43, (run, id) => void run.numbersKept.set(id, run.number())],
    [49, (run, id) => run.textsKept.get(id) ?? ""],
    [50, (run, id) => void run.textsKept.set(id, run.text())],
    [3304, (run) => run.cache.data.inventorySize(run.number())],
    [3400, enumValue],
    [
        3408,
        (run, operand) => {
            const [, , id, key] = run.take(4);
            run.push(id);
            run.push(key);
            return enumValue(run, operand);
        },
    ],
    [3411, (run) => run.cache.data.enum(run.number()).keys.length],
    [4200, ofItem(({ name }) => name ?? "null")],
    [4203, ofItem(({ price }) => price)],
    [4204, ofItem(({ stackability }) => stackability === 1)],
    [4205, ofItem(({ id, noteTemplate, note }) => (noteTemplate === -1 && note >= 0 ? note : id))],
    [4206, ofItem(({ id, noteTemplate, note }) => (noteTemplate >= 0 && note >= 0 ? note : id))],
    [4207, ofItem(({ isMembers }) => isMembers)],
    [4208, (run) => run.number()],
    [4209, (run) => run.number()],
    [6513, paramOf((cache, id) => cache.npcTypes.load(id).params)],
    [6514, paramOf((cache, id) => cache.locTypes.load(id).params)],
    [6515, paramOf((cache, id) => cache.objTypes.load(id).params)],
    [6516, paramOf((cache, id) => cache.data.struct(id))],
    [6754, (run) => run.cache.npcTypes.load(run.number()).name],
    [6809, (run) => run.cache.locTypes.load(run.number()).name],
    [7500, findRows(false, true)],
    [7501, (run) => run.rows[run.nextRow++] ?? -1],
    [7502, field],
    [
        7503,
        (run) => {
            const { data } = run.cache;
            const [id, packed] = run.take(2);
            const { table, column } = unpackColumn(packed);
            const { types, values } = data.field(data.row(id), table, column);
            return values.length / (types.length || 1);
        },
    ],
    [7504, allRows(true)],
    [7505, (run) => run.cache.data.row(run.number())?.table ?? -1],
    [7506, (run) => run.rows[run.number()] ?? -1],
    [7507, findRows(true, true)],
    [7508, findRows(false, false)],
    [7509, findRows(true, false)],
    [7510, allRows(false)],
    ...[8020, 8021].map((instruction): [number, Instruction] => [
        instruction,
        (run) => {
            const { values, isText } = run.cache.data.enum(run.take(2)[1]);
            return new ScriptArray([...values], isText);
        },
    ]),
];
