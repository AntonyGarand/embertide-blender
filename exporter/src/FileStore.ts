import fs from "fs";
import path from "path";
import { gunzipSync } from "zlib";

import { ByteBuffer } from "../vendor/rs/io/ByteBuffer";
import { CompressionType } from "../vendor/rs/compression/CompressionType";
import { CacheIndex, CacheIndexDat2 } from "../vendor/rs/cache/CacheIndex";
import { CacheSystem } from "../vendor/rs/cache/CacheSystem";
import type { ApiType } from "../vendor/rs/cache/ApiType";
import type { CacheStore } from "../vendor/rs/cache/store/CacheStore";
import { Sector } from "../vendor/rs/cache/store/Sector";
import { SectorCluster } from "../vendor/rs/cache/store/SectorCluster";
import { decompressBzip2 } from "./bzip2";

const FILE_PREFIX = "main_file_cache.";
/** Ids over this don't fit in the usual header of a sector. */
const MAX_SHORT_ID = 65535;
/** Of an archive: how it is compressed, and its size before and after that. */
const COMPRESSED_HEADER_BYTES = 9;
const HEADER_BYTES = 5;

/**
 * Reads archives from the game's files as they are needed. The client divides them over
 * sectors, which mostly follow each other, so this reads all of them at once and only
 * goes back for those that are somewhere else.
 */
export class FileStore implements CacheStore<ApiType.SYNC> {
    private readonly indices = new Map<number, Buffer>();
    private readonly data: number;
    /** Everything in the files; indices the client doesn't use are left out. */
    readonly system: CacheSystem;

    constructor(private readonly directory: string) {
        const dataPath = this.pathOf("dat2");
        if (!fs.existsSync(dataPath)) {
            throw new Error(`No game cache in ${directory}: ${path.basename(dataPath)} is missing`);
        }
        this.data = fs.openSync(dataPath, "r");
        const count = this.indexFile(CacheIndex.META_INDEX_ID).length / SectorCluster.SIZE;
        this.system = new CacheSystem(
            Array.from({ length: count }, (_, id) =>
                this.indexFile(id).length >= SectorCluster.SIZE
                    ? CacheIndexDat2.fromStore(id, this)
                    : undefined,
            ),
        );
    }

    read(indexId: number, archiveId: number): Int8Array {
        const entry = this.indexFile(indexId).subarray(archiveId * SectorCluster.SIZE);
        if (entry.length < SectorCluster.SIZE) {
            throw new Error(`The game cache has no archive ${archiveId} in index ${indexId}`);
        }
        const [size, first] = [entry.readUIntBE(0, 3), entry.readUIntBE(3, 3)];
        const isExtended = archiveId > MAX_SHORT_ID;
        const dataSize = isExtended ? Sector.EXTENDED_DATA_SIZE : Sector.DATA_SIZE;

        const result = new Int8Array(size);
        let run = this.readSectors(first, Math.ceil(size / dataSize));
        let runStart = first;
        let number = first;
        for (let done = 0, chunk = 0; done < size; done += dataSize, chunk++) {
            let start = (number - runStart) * Sector.SIZE;
            if (start < 0 || start >= run.length) {
                run = this.readSectors(number, Math.ceil((size - done) / dataSize));
                runStart = number;
                start = 0;
            }
            const buffer = new ByteBuffer(
                new Int8Array(run.buffer, run.byteOffset + start, run.length - start),
            );
            const length = Math.min(dataSize, size - done);
            const sector = isExtended
                ? Sector.decodeExtended(new Sector(), buffer, length)
                : Sector.decode(new Sector(), buffer, length);
            if (
                sector.indexId !== indexId ||
                sector.archiveId !== archiveId ||
                sector.chunk !== chunk
            ) {
                throw new Error(`Archive ${archiveId} of index ${indexId} is damaged`);
            }
            result.set(sector.data, done);
            number = sector.nextSector;
        }
        return result;
    }

    /** The first bytes of an archive, without the work of decompressing the rest. */
    readStart(indexId: number, archiveId: number, length: number): Uint8Array {
        const data = new Uint8Array(this.read(indexId, archiveId));
        const size = new DataView(data.buffer).getUint32(1);
        const content = data.subarray(COMPRESSED_HEADER_BYTES, COMPRESSED_HEADER_BYTES + size);
        switch (data[0]) {
            case CompressionType.Bzip2:
                return decompressBzip2(content, length);
            case CompressionType.Gzip:
                return gunzipSync(content);
            default:
                return data.subarray(HEADER_BYTES);
        }
    }

    private readSectors(first: number, count: number): Buffer {
        const sectors = Buffer.alloc(count * Sector.SIZE);
        const length = fs.readSync(this.data, sectors, 0, sectors.length, first * Sector.SIZE);
        return sectors.subarray(0, length);
    }

    private indexFile(id: number): Buffer {
        let file = this.indices.get(id);
        if (!file) {
            const name = this.pathOf(`idx${id}`);
            file = fs.existsSync(name) ? fs.readFileSync(name) : Buffer.alloc(0);
            this.indices.set(id, file);
        }
        return file;
    }

    private pathOf(name: string): string {
        return path.join(this.directory, FILE_PREFIX + name);
    }
}
