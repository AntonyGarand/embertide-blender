import type { Archive } from "../vendor/rs/cache/Archive";
import type { CacheIndex } from "../vendor/rs/cache/CacheIndex";
import { ConfigType } from "../vendor/rs/cache/ConfigType";
import { Type } from "../vendor/rs/config/Type";
import { ByteBuffer } from "../vendor/rs/io/ByteBuffer";
import { type DbColumn, type DbRow, STRING_TYPE, readDbRows, readTableColumns } from "./dbRows";

export type Params = ReadonlyMap<number, number | string | bigint>;

/** Pairs of numbers and what they stand for. */
export interface EnumType {
    isText: boolean;
    keys: number[];
    values: (number | string)[];
    empty: number | string;
}

const STRING_CODE = "s".charCodeAt(0);

/** The tables and settings of the game that its scripts look things up in. */
export class GameData {
    private readonly enums = new Map<number, EnumType>();
    private readonly paramDefaults = new Map<number, number | string>();
    private readonly structs = new Map<number, Params>();
    private readonly columns = new Map<number, Map<number, DbColumn>>();
    private readonly archives = new Map<number, Archive>();
    private rows?: Map<number, DbRow>;
    private readonly tables = new Map<number, DbRow[]>();

    constructor(private readonly configs: CacheIndex) {}

    enum(id: number): EnumType {
        return cached(this.enums, id, () => readEnum(this.open(ConfigType.DAT2.enums, id)));
    }

    /** One of the settings of an item, npc or other thing. */
    param(params: Params | undefined, id: number): number | string {
        const value = params?.get(id);
        return typeof value === "number" || typeof value === "string"
            ? value
            : cached(this.paramDefaults, id, () =>
                  readParamDefault(this.open(ConfigType.DAT2.params, id)),
              );
    }

    struct(id: number): Params {
        return cached(this.structs, id, () => readStruct(this.open(ConfigType.OSRS.struct, id)));
    }

    inventorySize(id: number): number {
        const data = this.open(ConfigType.DAT2.inv, id);
        return data?.readUnsignedByte() === 2 ? data.readUnsignedShort() : 0;
    }

    row(id: number): DbRow | undefined {
        return this.allRows().get(id);
    }

    rowsOf(table: number): DbRow[] {
        return cached(this.tables, table, () =>
            [...this.allRows().values()].filter((row) => row.table === table),
        );
    }

    /** What a column of a row holds, and how many values belong together. */
    field(row: DbRow | undefined, table: number, column: number): DbColumn {
        const { types, values } = cached(this.columns, table, () =>
            readTableColumns(this.open(ConfigType.OSRS.dbTable, table)),
        ).get(column) ?? { types: [], values: [] };
        return { types, values: row?.columns.get(column) ?? values };
    }

    private allRows(): Map<number, DbRow> {
        return (this.rows ??= new Map(readDbRows(this.configs).map((row) => [row.id, row])));
    }

    private open(group: number, id: number): ByteBuffer | undefined {
        const archive = cached(this.archives, group, () => this.configs.getArchive(group));
        const file = archive.getFile(id);
        return file && new ByteBuffer(file.data);
    }
}

function cached<T>(known: Map<number, T>, id: number, create: () => T): T {
    let value = known.get(id);
    if (value === undefined) {
        value = create();
        known.set(id, value);
    }
    return value;
}

/** Calls `read` with each of the settings, which come after their number. */
function readSettings(
    data: ByteBuffer | undefined,
    read: (setting: number, data: ByteBuffer) => void,
): void {
    for (let setting; data && (setting = data.readUnsignedByte()) !== 0;) {
        read(setting, data);
    }
}

function readEnum(file?: ByteBuffer): EnumType {
    const keys: number[] = [];
    const values: (number | string)[] = [];
    let isText = false;
    let empty = 0;
    let emptyText = "null";
    readSettings(file, (setting, data) => {
        switch (setting) {
            case 1:
                data.readUnsignedByte();
                break;
            case 2:
                isText = data.readUnsignedByte() === STRING_CODE;
                break;
            case 3:
                emptyText = data.readString();
                break;
            case 4:
                empty = data.readInt();
                break;
            case 5:
            case 6:
                for (let count = data.readUnsignedShort(); count > 0; count--) {
                    keys.push(data.readInt());
                    values.push(setting === 5 ? data.readString() : data.readInt());
                }
                break;
        }
    });
    return { isText, keys, values, empty: isText ? emptyText : empty };
}

function readParamDefault(file?: ByteBuffer): number | string {
    let isText = false;
    let number = 0;
    let text = "";
    readSettings(file, (setting, data) => {
        switch (setting) {
            case 1:
                isText = data.readUnsignedByte() === STRING_CODE;
                break;
            case 2:
                number = data.readInt();
                break;
            case 5:
                text = data.readString();
                break;
            case 7:
                data.readLong();
                break;
            case 8:
                isText = data.readUnsignedByte() === STRING_TYPE;
                break;
        }
    });
    return isText ? text : number;
}

function readStruct(file?: ByteBuffer): Params {
    let params: Params = new Map();
    readSettings(file, (_, data) => (params = Type.readParamsMap(data)));
    return params;
}
