import type { MapLoc } from "../AreaMap";
import type { RecordedLoc, RecordedScene } from "../../vendor/rs/scene/RecordedScene";
import type { MapChange, StageMap } from "./scenario";

/** What of the map to build, after what was changed in Blender and by the steps so far. */
export function sceneryOf(map: StageMap, changes: MapChange[] = []): RecordedScene {
    const locs = new Map<string, RecordedLoc>();
    const set = (loc: MapLoc | null, isThere: boolean) => {
        if (loc) {
            const [id, type, rotation, x, y, plane] = loc;
            const shownId = isThere ? id : -1;
            locs.set(loc.join(), { id, shownId, type, rotation, x, y, plane });
        }
    };
    const { x, y, size, recorded } = map;
    recorded?.locs.forEach((loc) => set(loc, true));
    map.removed.forEach((loc) => set(loc, false));
    map.placed.forEach((loc) => set(loc, true));
    for (const { before, after } of changes) {
        set(before, false);
        set(after, true);
    }
    return {
        locs: [...locs.values()],
        complete: recorded ? [{ minX: x, minY: y, maxX: x + size - 1, maxY: y + size - 1 }] : [],
        // Put together from no pieces at all, there is nothing in the way.
        instanceChunks: map.isFlat ? [] : (recorded?.chunks ?? undefined),
    };
}
