import type { Camera } from "../vendor/mapviewer/Camera";
import type { Recording } from "../vendor/mapviewer/replay/Recording";
import { ReplayPlayer } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { Library } from "./Library";
import type { ExportContext } from "./context";
import type { GameCache } from "./gameCache";

export function createContext(
    cache: GameCache,
    { meshes, rigs, pictures, sounds, out }: Library,
    recording: Recording,
): ExportContext {
    // It only moves a camera when it is told to update.
    const camera = { pos: [0, 0, 0] } as unknown as Camera;
    const player = new ReplayPlayer(recording, cache.npcTypes, camera);
    return { meshes, rigs, pictures, sounds, out, cache, recording, player };
}
