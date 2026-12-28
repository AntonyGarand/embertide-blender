import { LOCAL_PLAYER_ID } from "../vendor/mapviewer/replay/Recording";
import { getFrameAt } from "../vendor/mapviewer/replay/ReplayAnimation";
import type { ReplayFrame, VisibleActor } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { GraphicExporter } from "./GraphicExporter";
import type { Placement } from "./Mover";
import type { Overheads } from "./Overheads";
import type { RigSource } from "./RigStore";
import type { AreaContext } from "./context";
import { named, npcSource, playerSource } from "./models";
import { RADIANS_PER_UNIT } from "./units";

/** Exports players and NPCs, with what they have over and on them. */
export class ActorExporter {
    constructor(
        private readonly context: AreaContext,
        private readonly graphics: GraphicExporter,
        private readonly overheads: Overheads,
    ) {}

    addActors(tick: number, { actors, time }: ReplayFrame): void {
        for (const visible of actors) {
            // The client shows one of those standing on the same tile.
            if (!visible.covered) {
                const at = this.placementOf(visible);
                this.addActor(tick, time, visible, at);
                this.graphics.addActorGraphic(tick, time, visible, at);
            }
        }
    }

    private addActor(tick: number, time: number, visible: VisibleActor, at: Placement): void {
        const { rigs, movers } = this.context;
        const { actor, sample, npcId } = visible;

        // What it is doing goes before how it stands or walks.
        const isActing = sample.seqId >= 0;
        const seqId = isActing ? sample.seqId : sample.poseSeqId;
        const [startFrame, start] = isActing
            ? [sample.seqFrame, sample.seqFrameStart]
            : [0, sample.poseStart];
        const timing = rigs.timing(seqId);
        const frame = timing ? getFrameAt(timing.seqType, startFrame, time - start) : 0;

        const name = this.nameOf(visible);
        const source = this.sourceOf(visible, name, timing ? seqId : -1);
        const rig = source && rigs.use(source, seqId);
        if (rig === undefined) {
            return;
        }
        const mover = movers.get(`actor:${actor.id}`, name, npcId === -1 ? "Players" : "NPCs");
        mover.isLocalPlayer = actor.id === LOCAL_PLAYER_ID;
        mover.show(tick, at, rig, frame, timing);
        this.overheads.add(mover.overlays, tick, time, visible);
    }

    private placementOf({ x, y, sample }: VisibleActor): Placement {
        const { area, map } = this.context;
        return {
            x: x - area.baseX,
            y: y - area.baseY,
            z: map.groundHeight(x, y, sample.plane),
            yaw: -sample.orientation * RADIANS_PER_UNIT,
        };
    }

    private nameOf({ actor, npcId }: VisibleActor): string {
        if (npcId !== -1) {
            return named(this.context.cache.npcTypes.load(npcId).name, "NPC", npcId);
        }
        return actor.isLocal ? "Player" : `Other player ${actor.index}`;
    }

    private sourceOf(
        { npcId, appearance }: VisibleActor,
        name: string,
        seqId: number,
    ): RigSource | undefined {
        const { cache } = this.context;
        if (npcId !== -1) {
            return npcSource(cache, npcId);
        }
        return appearance && playerSource(cache, appearance, name, seqId);
    }
}
