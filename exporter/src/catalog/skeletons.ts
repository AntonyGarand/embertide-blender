import type { SeqType } from "../../vendor/rs/config/seqtype/SeqType";
import { IndexType } from "../../vendor/rs/cache/IndexType";
import type { FileStore } from "../FileStore";

/** Of the start of a skeletal animation: a version, then its skeleton. */
const HEADER_BYTES = 3;

/**
 * Finds the skeleton that each animation was made for. Animations with the same one fit
 * the same models. Reading all of an animation takes long, so this only reads its start.
 */
export function readSkeletons(store: FileStore, seqTypes: SeqType[]): Map<number, number> {
    const { animations } = IndexType.DAT2;
    const { animKeyFrames } = IndexType.OSRS;
    const skeletons = new Map<number, number>();
    for (const [index, isSkeletal] of [
        [animations, false],
        [animKeyFrames, true],
    ] as const) {
        for (const [archive, seqs] of groupByArchive(seqTypes, isSkeletal)) {
            const files = [...new Set(seqs.map(([, file]) => file))];
            const starts = readStarts(store, index, archive, files);
            for (const [seqId, file] of seqs) {
                const start = starts.get(file);
                if (start && start.length >= HEADER_BYTES) {
                    const [high, low] = isSkeletal ? start.subarray(1) : start;
                    skeletons.set(seqId, (high << 8) | low);
                }
            }
        }
    }
    return skeletons;
}

type FileOfSeq = [seqId: number, file: number];

function groupByArchive(seqTypes: SeqType[], isSkeletal: boolean): Map<number, FileOfSeq[]> {
    const archives = new Map<number, FileOfSeq[]>();
    for (const seqType of seqTypes) {
        const id = isSkeletal ? seqType.skeletalId : (seqType.frameIds?.[0] ?? -1);
        if (id >= 0 && seqType.isSkeletalSeq() === isSkeletal) {
            const files = archives.get(id >> 16) ?? [];
            files.push([seqType.id, id & 0xffff]);
            archives.set(id >> 16, files);
        }
    }
    return archives;
}

function readStarts(
    store: FileStore,
    index: number,
    archive: number,
    files: number[],
): Map<number, Uint8Array> {
    const starts = new Map<number, Uint8Array>();
    const cacheIndex = store.system.getIndex(index);
    if (!cacheIndex.archiveExists(archive)) {
        return starts;
    }
    if (cacheIndex.getFileCount(archive) === 1) {
        starts.set(files[0], store.readStart(index, archive, HEADER_BYTES));
        return starts;
    }
    const content = cacheIndex.getArchive(archive);
    for (const file of files) {
        const data = content.getFile(file)?.data.subarray(0, HEADER_BYTES);
        if (data) {
            starts.set(file, new Uint8Array(data));
        }
    }
    return starts;
}
