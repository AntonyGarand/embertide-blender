import { gunzipSync } from "zlib";

export class Gzip {
    static decompress(compressed: Uint8Array): Int8Array {
        return new Int8Array(gunzipSync(compressed));
    }
}
