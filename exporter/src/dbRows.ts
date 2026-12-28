import { ByteBuffer } from "../vendor/rs/io/ByteBuffer";
import type { CacheIndex } from "../vendor/rs/cache/CacheIndex";
import { ConfigType } from "../vendor/rs/cache/ConfigType";

/** Number of the type of values that are text; all others are numbers. */
export const STRING_TYPE = 36;
const NO_MORE_COLUMNS = 255;
const HAS_VALUES = 0x80;

/** A row of one of the tables the game keeps lists in, with the values of each column. */
export interface DbRow {
    id: number;
    table: number;
    columns: Map<number, (number | string)[]>;
}

/** Values come in groups with one of each type. */
export interface DbColumn {
    types: number[];
    values: (number | string)[];
}

export function readDbRows(configs: CacheIndex): DbRow[] {
    const group = ConfigType.OSRS.dbRow;
    const archive = configs.getArchive(group);
    return [...(configs.getFileIds(group) ?? [])].flatMap((id) => {
        const file = archive.getFile(id);
        return file ? [readRow(id, new ByteBuffer(file.data))] : [];
    });
}

function readRow(id: number, data: ByteBuffer): DbRow {
    const row: DbRow = { id, table: -1, columns: new Map() };
    for (let opcode; (opcode = data.readUnsignedByte()) !== 0;) {
        if (opcode === 3) {
            data.readUnsignedByte();
            for (let column; (column = data.readUnsignedByte()) !== NO_MORE_COLUMNS;) {
                row.columns.set(column, readValues(data, readTypes(data)));
            }
        } else if (opcode === 4) {
            row.table = data.readVarInt2();
        } else {
            throw new Error(`Unknown opcode ${opcode} in a row of a table`);
        }
    }
    return row;
}

/** The columns of a table, with the values for rows that don't have their own. */
export function readTableColumns(data?: ByteBuffer): Map<number, DbColumn> {
    const columns = new Map<number, DbColumn>();
    if (data?.readUnsignedByte() !== 1) {
        return columns;
    }
    data.readUnsignedByte();
    for (let column; (column = data.readUnsignedByte()) !== NO_MORE_COLUMNS;) {
        const types = readTypes(data);
        const values = column & HAS_VALUES ? readValues(data, types) : [];
        columns.set(column & ~HAS_VALUES, { types, values });
    }
    return columns;
}

function readTypes(data: ByteBuffer): number[] {
    return Array.from({ length: data.readUnsignedByte() }, () => data.readUnsignedSmart());
}

function readValues(data: ByteBuffer, types: number[]): (number | string)[] {
    return Array.from({ length: data.readUnsignedSmart() * types.length }, (_, i) =>
        types[i % types.length] === STRING_TYPE ? data.readString() : data.readInt(),
    );
}
