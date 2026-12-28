import { decompressBzip2 } from "../../../src/bzip2";

export class Bzip2 {
    static decompress(compressed: Uint8Array, actualSize: number): Int8Array {
        const { buffer } = decompressBzip2(compressed, actualSize);
        return new Int8Array(buffer as ArrayBuffer);
    }
}
