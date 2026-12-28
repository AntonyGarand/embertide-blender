import type { Recording } from "../vendor/mapviewer/replay/Recording";
import type { ReplayPlayer } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { AreaMap } from "./AreaMap";
import type { BinaryWriter } from "./BinaryWriter";
import type { MeshStore } from "./MeshStore";
import type { MoverStore } from "./Mover";
import type { PictureStore } from "./PictureStore";
import type { RigStore } from "./RigStore";
import type { StillObjects } from "./StillObjects";
import type { Area } from "./areas";
import type { GameCache } from "./gameCache";

/** What all areas of a recording share. */
export interface ExportContext {
    cache: GameCache;
    recording: Recording;
    player: ReplayPlayer;
    meshes: MeshStore;
    rigs: RigStore;
    pictures: PictureStore;
    out: BinaryWriter;
}

/** What the exporters of one area share. */
export interface AreaContext extends ExportContext {
    area: Area;
    map: AreaMap;
    still: StillObjects;
    movers: MoverStore;
}
