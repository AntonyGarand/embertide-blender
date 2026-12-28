const BLOCK_UNIT = 100_000;
const BLOCK_START = 0x314159265359;
const GROUP_LENGTH = 50;
const MAX_CODE_LENGTH = 20;
/** Codes up to this long are looked up at once. */
const FAST_BITS = 10;
/** Symbols that count how often the first byte repeats. */
const RUN_A = 0;
const RUN_B = 1;
/** The same byte this often in a row is followed by how often it goes on. */
const RUN_LENGTH = 4;

/**
 * Decompresses bzip2 without its file header, as the game leaves that out.
 * @param length Bytes to return, which can be less than all there is.
 */
export function decompressBzip2(data: Uint8Array, length: number): Uint8Array {
    const bits = new BitReader(data);
    const output = new Output(length);
    // The game's blocks are of the smallest size.
    const links = new Uint32Array(BLOCK_UNIT);
    while (!output.isFull && bits.read(24) * 0x1000000 + bits.read(24) === BLOCK_START) {
        // The checksum, which the game's own container makes up for.
        bits.read(16);
        bits.read(16);
        readBlock(bits, links, output);
    }
    if (!output.isFull) {
        throw new Error("bzip2: the data ends early");
    }
    return output.bytes;
}

function readBlock(bits: BitReader, links: Uint32Array, output: Output): void {
    if (bits.read(1)) {
        throw new Error("bzip2: randomized blocks aren't supported");
    }
    const origin = bits.read(24);
    const symbols = readSymbols(bits);
    const alphabetSize = symbols.length + 2;
    const tableCount = bits.read(3);
    const selectors = readSelectors(bits, tableCount);
    const tables = Array.from({ length: tableCount }, () => readTable(bits, alphabetSize));

    // Undoes the coding, into the last column of the sorted rotations of the block.
    const counts = new Uint32Array(256);
    const endOfBlock = alphabetSize - 1;
    let size = 0;
    let run = 0;
    let runBit = 1;
    for (let group = 0, left = 0, table = tables[0]; ; left--) {
        if (left === 0) {
            table = tables[selectors[group++]];
            left = GROUP_LENGTH;
        }
        const symbol = table.read(bits);
        if (symbol === RUN_A || symbol === RUN_B) {
            run += runBit << symbol;
            runBit <<= 1;
            continue;
        }
        if (run > 0) {
            const byte = symbols[0];
            counts[byte] += run;
            links.fill(byte, size, size + run);
            size += run;
            run = 0;
            runBit = 1;
        }
        if (symbol === endOfBlock) {
            break;
        }
        const index = symbol - 1;
        const byte = symbols[index];
        symbols.copyWithin(1, 0, index);
        symbols[0] = byte;
        counts[byte]++;
        links[size++] = byte;
    }

    // Each entry gets a link to the next one in its upper bits.
    let sum = 0;
    for (let byte = 0; byte < 256; byte++) {
        const count = counts[byte];
        counts[byte] = sum;
        sum += count;
    }
    for (let i = 0; i < size; i++) {
        links[counts[links[i] & 0xff]++] |= i << 8;
    }
    output.start();
    let entry = links[origin];
    for (let i = 0; i < size && !output.isFull; i++) {
        entry = links[entry >>> 8];
        output.add(entry & 0xff);
    }
}

/** The bytes that occur; it says which sixteenths of them do first. */
function readSymbols(bits: BitReader): Uint8Array {
    const ranges = bits.read(16);
    const symbols: number[] = [];
    for (let range = 0; range < 16; range++) {
        if (ranges & (0x8000 >> range)) {
            const used = bits.read(16);
            for (let i = 0; i < 16; i++) {
                if (used & (0x8000 >> i)) {
                    symbols.push(range * 16 + i);
                }
            }
        }
    }
    return Uint8Array.from(symbols);
}

/** Which table each group of symbols uses. */
function readSelectors(bits: BitReader, tableCount: number): Uint8Array {
    const order = Array.from({ length: tableCount }, (_, i) => i);
    const selectors = new Uint8Array(bits.read(15));
    for (let i = 0; i < selectors.length; i++) {
        let index = 0;
        while (bits.read(1)) {
            index++;
        }
        order.unshift(...order.splice(index, 1));
        selectors[i] = order[0];
    }
    return selectors;
}

function readTable(bits: BitReader, alphabetSize: number): HuffmanTable {
    const lengths = new Uint8Array(alphabetSize);
    let length = bits.read(5);
    for (let i = 0; i < alphabetSize; i++) {
        while (bits.read(1)) {
            length += bits.read(1) ? -1 : 1;
        }
        lengths[i] = length;
    }
    return new HuffmanTable(lengths);
}

class HuffmanTable {
    /** By the next bits: the symbol and the length of its code, or 0 if that is longer. */
    private readonly fast = new Uint16Array(1 << FAST_BITS);
    /** Symbols by code, the shortest first. */
    private readonly symbols: number[] = [];
    /** By length: the code after the last one, and how far codes are from their symbol. */
    private readonly ends = new Int32Array(MAX_CODE_LENGTH + 1);
    private readonly shifts = new Int32Array(MAX_CODE_LENGTH + 1);

    constructor(lengths: Uint8Array) {
        let code = 0;
        for (let length = 1; length <= MAX_CODE_LENGTH; length++) {
            this.shifts[length] = this.symbols.length - code;
            lengths.forEach((symbolLength, symbol) => {
                if (symbolLength === length) {
                    this.symbols.push(symbol);
                    if (length <= FAST_BITS) {
                        const first = code << (FAST_BITS - length);
                        const last = (code + 1) << (FAST_BITS - length);
                        this.fast.fill((symbol << 5) | length, first, last);
                    }
                    code++;
                }
            });
            this.ends[length] = code;
            code <<= 1;
        }
    }

    read(bits: BitReader): number {
        const next = bits.peek(MAX_CODE_LENGTH);
        const entry = this.fast[next >>> (MAX_CODE_LENGTH - FAST_BITS)];
        if (entry !== 0) {
            bits.skip(entry & 0x1f);
            return entry >>> 5;
        }
        for (let length = FAST_BITS + 1; length <= MAX_CODE_LENGTH; length++) {
            const code = next >>> (MAX_CODE_LENGTH - length);
            if (code < this.ends[length]) {
                bits.skip(length);
                return this.symbols[code + this.shifts[length]];
            }
        }
        throw new Error("bzip2: unknown code");
    }
}

/** Reads the highest bit of each byte first. */
class BitReader {
    private offset = 0;
    private buffer = 0;
    private count = 0;

    constructor(private readonly data: Uint8Array) {}

    /** Up to 24 bits, without going on. After the end there are zeros. */
    peek(count: number): number {
        while (this.count < count) {
            this.buffer = (this.buffer << 8) | (this.data[this.offset++] ?? 0);
            this.count += 8;
        }
        return (this.buffer >>> (this.count - count)) & ((1 << count) - 1);
    }

    skip(count: number): void {
        this.count -= count;
    }

    read(count: number): number {
        const value = this.peek(count);
        this.count -= count;
        return value;
    }
}

/** Writes out the runs that blocks were shortened by before anything else. */
class Output {
    readonly bytes: Uint8Array;
    private size = 0;
    private last = -1;
    private repeats = 0;

    constructor(length: number) {
        this.bytes = new Uint8Array(length);
    }

    get isFull(): boolean {
        return this.size >= this.bytes.length;
    }

    /** Runs don't go on in the next block. */
    start(): void {
        this.last = -1;
        this.repeats = 0;
    }

    add(byte: number): void {
        if (this.repeats === RUN_LENGTH) {
            this.bytes.fill(this.last, this.size, this.size + byte);
            this.size += byte;
            this.repeats = 0;
            this.last = -1;
            return;
        }
        this.repeats = byte === this.last ? this.repeats + 1 : 1;
        this.last = byte;
        this.bytes[this.size++] = byte;
    }
}
