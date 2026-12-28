import type { Recording } from "../vendor/mapviewer/replay/Recording";
import type { ReplayPlayer } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { AreaMap } from "./AreaMap";
import type { Library } from "./Library";
import type { ColorChanges } from "./MeshStore";
import type { MoverStore } from "./Mover";
import type { StillObjects } from "./StillObjects";
import type { Area } from "./areas";
import type { Dialogue } from "./stage/Stage";
import type { GameCache } from "./gameCache";

/** What all areas of a recording share. */
export interface ExportContext extends Pick<
    Library,
    "meshes" | "rigs" | "pictures" | "sounds" | "out"
> {
    cache: GameCache;
    recording: Recording;
    player: ReplayPlayer;
    /** By the actor whose colours are replaced. */
    colors?: ReadonlyMap<string, ColorChanges>;
    /** The game hides all but one of those who stand on the same tile. */
    showsEveryone?: boolean;
    /** Objects of the map that are there already, by the numbers of their `MapLoc`. */
    drawnLocs?: Set<string>;
    /** What is said in the box for that. */
    dialogues?: Dialogue[];
}

/** What the exporters of one area share. */
export interface AreaContext extends ExportContext {
    area: Area;
    map: AreaMap;
    still: StillObjects;
    movers: MoverStore;
}
