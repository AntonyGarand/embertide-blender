import type { MapLoc } from "../AreaMap";
import type { RecordedLoc, RecordedScene } from "../../vendor/rs/scene/RecordedScene";
import type { StageMap, StepOf } from "./scenario";

/** What of the map to build, after what was changed in Blender and by the steps so far. */
export function sceneryOf(map: StageMap, changes: StepOf<"scenery">[] = []): RecordedScene {
    const locs = new Map<string, RecordedLoc>();
    const set = (loc: MapLoc | null, isThere: boolean) => {
        if (loc) {
            const [id, type, rotation, x, y, plane] = loc;
            const shownId = isThere ? id : -1;
            locs.set(loc.join(), { id, shownId, type, rotation, x, y, plane });
        }
    };
    map.removed.forEach((loc) => set(loc, false));
    map.placed.forEach((loc) => set(loc, true));
    for (const { before, after } of changes) {
        set(before, false);
        set(after, true);
    }
    return {
        locs: [...locs.values()],
        complete: [],
        // Put together from no pieces at all, there is nothing in the way.
        instanceChunks: map.isFlat ? [] : undefined,
    };
}
