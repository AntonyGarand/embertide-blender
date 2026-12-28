type NumberType = "f4" | "i4" | "u1";

/** Where an array is in the binary file: its numpy type, byte offset and length. */
export type ArrayRef = [type: NumberType, offset: number, length: number];

const ALIGNMENT = 8;

/** Collects the big arrays of a scene in one file, so its JSON stays small. */
export class BinaryWriter {
    private readonly chunks: Buffer[] = [];
    private offset = 0;

    floats(values: ArrayLike<number>): ArrayRef {
        return this.add("f4", Float32Array.from(values));
    }

    ints(values: ArrayLike<number>): ArrayRef {
        return this.add("i4", Int32Array.from(values));
    }

    bytes(values: ArrayLike<number>): ArrayRef {
        return this.add("u1", Uint8Array.from(values));
    }

    private add(type: NumberType, array: Float32Array | Int32Array | Uint8Array): ArrayRef {
        const ref: ArrayRef = [type, this.offset, array.length];
        const padding = (ALIGNMENT - (array.byteLength % ALIGNMENT)) % ALIGNMENT;
        this.chunks.push(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
        this.chunks.push(Buffer.alloc(padding));
        this.offset += array.byteLength + padding;
        return ref;
    }

    toBuffer(): Buffer {
        return Buffer.concat(this.chunks);
    }
}
