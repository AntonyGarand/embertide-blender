import type { Recording } from "../vendor/mapviewer/replay/Recording";
import { Area, splitAreas } from "./areas";
import { TICKS_PER_SECOND } from "./units";

/** What helps to choose an area, without the game's files. */
export interface AreaSummary {
    /** In seconds. */
    start: number;
    end: number;
    /** NPC that was fought the longest; null if there wasn't any. */
    opponent: string | null;
}

export function listAreas(recording: Recording): AreaSummary[] {
    return splitAreas(recording).map((area) => ({
        start: area.firstTick / TICKS_PER_SECOND,
        end: (area.lastTick + 1) / TICKS_PER_SECOND,
        opponent: opponentIn(recording, area),
    }));
}

/** Going by how long the health bars of NPCs were shown. */
function opponentIn(recording: Recording, { scene, firstTick, lastTick }: Area): string | null {
    const times = new Map<string, number>();
    for (const { npcId, name, poses } of recording.actors.values()) {
        if (npcId === -1 || !name) {
            continue;
        }
        const count = poses.filter(
            (pose) =>
                pose.healthRatio !== -1 &&
                pose.scene === scene &&
                pose.t * TICKS_PER_SECOND >= firstTick &&
                pose.t * TICKS_PER_SECOND < lastTick + 1,
        ).length;
        if (count > 0) {
            times.set(name, (times.get(name) ?? 0) + count);
        }
    }
    const [longest] = [...times].sort(([, a], [, b]) => b - a);
    return longest?.[0] ?? null;
}
