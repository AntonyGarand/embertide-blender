import type { CacheIndex } from "../../vendor/rs/cache/CacheIndex";
import { ByteBuffer } from "../../vendor/rs/io/ByteBuffer";

const FOOTER_BYTES = 16;
const PUSH_TEXT = 3;
const PUSH_LONG = 61;
/** Instructions under 100 that have a single byte with them, like all of those over it. */
const SHORT_INSTRUCTIONS = new Set([21, 38, 39, 62, 63]);

/** How many there are of each kind of value. */
export interface Counts {
    numbers: number;
    objects: number;
    longs: number;
}

/** One of the programs that fill interfaces. */
export interface Script {
    instructions: number[];
    /** What comes with each instruction. */
    operands: (number | string | bigint)[];
    arguments: Counts;
    /** For each switch: how far to jump for a value. */
    switches: Map<number, number>[];
}

export function readScript(scripts: CacheIndex, id: number): Script | undefined {
    const file = scripts.archiveExists(id) ? scripts.getFile(id, 0) : undefined;
    return file && decodeScript(file.data);
}

export function decodeScript(bytes: Int8Array): Script {
    const data = new ByteBuffer(bytes);
    data.offset = data.length - 2;
    data.offset = data.length - 2 - data.readUnsignedShort() - FOOTER_BYTES;
    const count = data.readInt();
    // How many variables there are.
    readCounts(data);
    const counts = readCounts(data);
    const switches = Array.from({ length: data.readUnsignedByte() }, () => {
        const cases = Array.from(
            { length: data.readUnsignedShort() },
            () => [data.readInt(), data.readInt()] as const,
        );
        return new Map(cases);
    });

    data.offset = 0;
    data.readNullString();
    const instructions: Script["instructions"] = [];
    const operands: Script["operands"] = [];
    while (instructions.length < count) {
        const instruction = data.readUnsignedShort();
        instructions.push(instruction);
        operands.push(readOperand(data, instruction));
    }
    return { instructions, operands, arguments: counts, switches };
}

function readCounts(data: ByteBuffer): Counts {
    const [numbers, objects, longs] = [0, 0, 0].map(() => data.readUnsignedShort());
    return { numbers, objects, longs };
}

function readOperand(data: ByteBuffer, instruction: number): number | string | bigint {
    if (instruction === PUSH_TEXT) {
        return data.readString();
    }
    if (instruction === PUSH_LONG) {
        return BigInt.asIntN(64, data.readLong());
    }
    return instruction >= 100 || SHORT_INSTRUCTIONS.has(instruction)
        ? data.readUnsignedByte()
        : data.readInt();
}
