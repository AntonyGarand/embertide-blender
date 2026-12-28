import type { InstanceChunk, TileRect } from "../../rs/scene/RecordedScene";

/** Tiles along each side of the area the client loads. */
export const SCENE_SIZE = 104;

/** An area the client had loaded, given by its south-west tile. */
export class SceneRegion {
    constructor(
        readonly baseX: number,
        readonly baseY: number,
        /**
         * Pieces of the real map the area was put together from, by plane, x and
         * y; undefined outside instances.
         */
        readonly templateChunks?: number[][][],
    ) {}

    instanceChunks(): InstanceChunk[] {
        const chunks: InstanceChunk[] = [];
        this.templateChunks?.forEach((columns, level) =>
            columns.forEach((column, x) =>
                column.forEach((template, y) => {
                    if (template > 0) {
                        chunks.push({
                            chunkX: (this.baseX >> 3) + x,
                            chunkY: (this.baseY >> 3) + y,
                            level,
                            template,
                        });
                    }
                }),
            ),
        );
        return chunks;
    }

    /** The client puts no scenery on the outermost tiles. */
    sceneryBounds(): TileRect {
        return {
            minX: this.baseX + 1,
            minY: this.baseY + 1,
            maxX: this.baseX + SCENE_SIZE - 2,
            maxY: this.baseY + SCENE_SIZE - 2,
        };
    }
}
