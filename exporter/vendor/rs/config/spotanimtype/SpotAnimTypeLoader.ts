import { Archive } from "../../cache/Archive";
import { CacheIndex } from "../../cache/CacheIndex";
import { CacheInfo } from "../../cache/CacheInfo";
import { ArchiveTypeLoader, DatTypeLoader, IndexTypeLoader, TypeLoader } from "../TypeLoader";
import { SpotAnimType } from "./SpotAnimType";

export type SpotAnimTypeLoader = TypeLoader<SpotAnimType>;

export class DatSpotAnimTypeLoader {
    static load(cacheInfo: CacheInfo, configArchive: Archive): SpotAnimTypeLoader {
        return DatTypeLoader.load(SpotAnimType, cacheInfo, configArchive, "spotanim");
    }
}

export class ArchiveSpotAnimTypeLoader
    extends ArchiveTypeLoader<SpotAnimType>
    implements SpotAnimTypeLoader
{
    constructor(cacheInfo: CacheInfo, archive: Archive) {
        super(SpotAnimType, cacheInfo, archive);
    }
}

export class IndexSpotAnimTypeLoader
    extends IndexTypeLoader<SpotAnimType>
    implements SpotAnimTypeLoader
{
    constructor(cacheInfo: CacheInfo, index: CacheIndex) {
        super(SpotAnimType, cacheInfo, index, 14);
    }
}
