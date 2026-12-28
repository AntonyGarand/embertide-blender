import { LOCAL_PLAYER_ID, ReplayActor } from "../vendor/mapviewer/replay/Recording";
import { getFrameAt } from "../vendor/mapviewer/replay/ReplayAnimation";
import type { ReplayFrame, VisibleActor } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { GraphicExporter } from "./GraphicExporter";
import type { Placement } from "./Mover";
import type { Overheads } from "./Overheads";
import type { RigSource } from "./RigStore";
import type { LayeredTiming, SeqTiming } from "./SeqTiming";
import type { AreaContext } from "./context";
import { findIdleSeqs, isLayered } from "./layers";
import { named, npcSource, playerSource, withColors } from "./models";
import { RADIANS_PER_UNIT } from "./units";

/** An action over a movement that is going on. */
interface Layered {
    timing: LayeredTiming;
    rig: number;
    /** Last tick it was shown. */
    tick: number;
}

/** Exports players and NPCs, with what they have over and on them. */
export class ActorExporter {
    private readonly layered = new Map<ReplayActor, Layered>();
    private readonly idleSeqs = new Map<ReplayActor, Set<number>>();

    constructor(
        private readonly context: AreaContext,
        private readonly graphics: GraphicExporter,
        private readonly overheads: Overheads,
    ) {}

    addActors(tick: number, { actors, time }: ReplayFrame): void {
        for (const visible of actors) {
            // The client shows one of those standing on the same tile.
            if (!visible.covered || this.context.showsEveryone) {
                const at = this.placementOf(visible);
                this.addActor(tick, time, visible, at);
                this.graphics.addActorGraphics(tick, time, visible, at);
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
        mover.actor = actor.id;
        const layered = timing && isActing && this.layer(tick, visible, rig, timing);
        if (layered) {
            const movement = getFrameAt(layered.movement, 0, time - sample.poseStart);
            mover.show(tick, at, rig, layered.show(frame, movement), layered);
        } else {
            mover.show(tick, at, rig, frame, timing);
        }
        this.overheads.add(mover.overlays, tick, time, visible);
    }

    /** Of an action that leaves parts of the body to a movement that is going on, if it is. */
    private layer(
        tick: number,
        { actor, sample }: VisibleActor,
        rig: number,
        { seqType: action }: SeqTiming,
    ): LayeredTiming | undefined {
        const { rigs } = this.context;
        const movement = rigs.timing(sample.poseSeqId)?.seqType;
        if (!movement || !isLayered(action, movement) || this.isIdle(actor, movement.id)) {
            return undefined;
        }
        let layered = this.layered.get(actor);
        if (
            layered?.tick !== tick - 1 ||
            layered.rig !== rig ||
            layered.timing.action !== action ||
            layered.timing.movement !== movement
        ) {
            layered = { timing: rigs.layer(rig, action, movement), rig, tick };
            this.layered.set(actor, layered);
        }
        layered.tick = tick;
        return layered.timing;
    }

    private isIdle(actor: ReplayActor, seqId: number): boolean {
        let idle = this.idleSeqs.get(actor);
        if (!idle) {
            this.idleSeqs.set(actor, (idle = findIdleSeqs(actor)));
        }
        return idle.has(seqId);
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
        { actor, npcId, appearance }: VisibleActor,
        name: string,
        seqId: number,
    ): RigSource | undefined {
        const { cache, colors } = this.context;
        const source =
            npcId !== -1
                ? npcSource(cache, npcId)
                : appearance && playerSource(cache, appearance, name, seqId);
        const changes = colors?.get(actor.id);
        return source && changes ? withColors(source, changes) : source;
    }
}
