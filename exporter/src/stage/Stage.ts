import {
    type HeadIcons,
    type Pose,
    type Projectile,
    Recording,
    ReplayActor,
    Timeline,
} from "../../vendor/mapviewer/replay/Recording";
import { SceneRegion } from "../../vendor/mapviewer/replay/SceneRegion";
import type { MapLoc } from "../AreaMap";
import type { Area } from "../areas";
import { TICKS_PER_SECOND, UNITS_PER_TILE } from "../units";
import type { ClientActor } from "./ClientActor";
import type { Look, StageMap, Tile } from "./scenario";

/** Client ticks that a hitsplat shows. */
const HITSPLAT_TICKS = 50;
/** Steps that a health bar has. */
const HEALTH_SCALE = 30;
/** There is only one stretch of time in one part of the world. */
const SCENE = 0;
const NO_ID = -1;

/** An effect on someone. */
export interface OwnEffect {
    id: number;
    /** Client ticks. */
    start: number;
    end: number;
    /** Over the ground, in units. */
    height: number;
}

/** What someone says in the box for that, and for which client ticks. */
export interface Dialogue {
    /** Of the actor who says it. */
    id: string;
    name: string;
    look: Look;
    text: string;
    start: number;
    end: number;
}

/** Someone as they are during one client tick. */
export interface Appearance {
    client: ClientActor;
    plane: number;
    /** NPC they look like, or -1. */
    npcId: number;
    /** Height of the model, in units. */
    height: number;
    effects: OwnEffect[];
    /** Client ticks that they are ahead in how they stand. */
    beat: number;
    /** Part of their health that is left while a bar shows it. */
    health?: number;
}

const secondsAt = (clientTick: number) => clientTick / TICKS_PER_SECOND;

/** Writes down what happens in a scenario, as if it had been recorded in the game. */
export class Stage {
    readonly recording = new Recording();
    /** What was said in the box for that. */
    readonly dialogues: Dialogue[] = [];
    private readonly items = new Map<string, { quantity: number; start: number }>();

    constructor(map: StageMap) {
        const regions = new Timeline<SceneRegion>();
        regions.push(0, new SceneRegion(map.x, map.y));
        this.recording.scenes.push({
            index: SCENE,
            start: 0,
            instance: false,
            regions,
            complete: [],
        });
    }

    addActor(id: string): ReplayActor {
        const { actors } = this.recording;
        const actor = new ReplayActor(id, actors.size);
        actors.set(id, actor);
        return actor;
    }

    show(actor: ReplayActor, clientTick: number, appearance: Appearance): void {
        const { client, plane, npcId, height, effects, beat, health } = appearance;
        const [effect, ...others] = effects;
        const t = secondsAt(clientTick);
        const [x, y] = [client.x / UNITS_PER_TILE, client.y / UNITS_PER_TILE];
        const seqId = client.action?.seq.id ?? NO_ID;
        const { actionFrame, orientation, pose: poseSeqId } = client;
        actor.setPresent(t, true);
        const lead = client.isIdle ? secondsAt(beat) : 0;
        const look = [orientation, seqId, actionFrame, poseSeqId] as const;
        actor.addMotion(t, SCENE, x, y, plane, ...look, lead);
        const { motion } = actor;
        const pose: Pose = {
            t,
            scene: SCENE,
            x,
            y,
            plane,
            orientation,
            seqId,
            seqFrame: actionFrame,
            seqFrameStart: motion.seqFrameStart[motion.seqFrameStart.length - 1],
            poseSeqId,
            poseStart: motion.poseStart[motion.poseStart.length - 1],
            npcId,
            spotAnimId: effect?.id ?? NO_ID,
            spotAnimHeight: effect?.height ?? 0,
            spotAnimStart: secondsAt(effect?.start ?? 0),
            otherSpotAnims: others.map(({ id, height, start }) => ({
                ...{ id, height },
                start: secondsAt(start),
            })),
            slot: actor.index,
            height,
            healthRatio: health === undefined ? NO_ID : Math.ceil(health * HEALTH_SCALE),
            healthScale: HEALTH_SCALE,
        };
        // Added as it is, or an effect that comes right after one like it wouldn't start over.
        actor.poses.push(pose);
        actor.poseTimes.push(t);
    }

    hide(actor: ReplayActor, clientTick: number): void {
        actor.setPresent(secondsAt(clientTick), false);
    }

    setIcons(actor: ReplayActor, clientTick: number, icons: Omit<HeadIcons, "others">): void {
        actor.headIcons.push(secondsAt(clientTick), { ...icons, others: [] });
    }

    say(actor: ReplayActor, clientTick: number, text: string, clientTicks: number): void {
        this.recording.speech.add({
            start: secondsAt(clientTick),
            end: secondsAt(clientTick + clientTicks),
            actor: actor.id,
            text,
        });
    }

    talk(dialogue: Dialogue): void {
        this.dialogues.push(dialogue);
    }

    hit(target: ReplayActor, clientTick: number, amount: number, type: number): void {
        this.recording.hits.add({
            start: secondsAt(clientTick),
            end: secondsAt(clientTick + HITSPLAT_TICKS),
            target: target.id,
            amount,
            type,
            tintDisabled: 0,
            maxHitDisabled: 0,
        });
    }

    addProjectile(
        projectile: Omit<Projectile, "scene" | "start" | "end">,
        start: number,
        end: number,
    ): void {
        this.recording.projectiles.add({
            ...projectile,
            scene: SCENE,
            start: secondsAt(start),
            end: secondsAt(end),
        });
    }

    addTileEffect(id: number, tile: Tile, height: number, start: number, end: number): void {
        this.recording.tileGraphics.add({
            start: secondsAt(start),
            end: secondsAt(end),
            scene: SCENE,
            spotAnimId: id,
            x: tile.x + 0.5,
            y: tile.y + 0.5,
            plane: tile.plane,
            height,
            seqFrame: 0,
            seqFrameStart: secondsAt(start),
        });
    }

    /** Sounds from a tile get quieter with every tile up to their range. */
    playSound(soundId: number, clientTick: number, from?: { tile: Tile; range: number }): void {
        this.recording.sounds.push({
            t: secondsAt(clientTick),
            soundId,
            from: from && { x: from.tile.x, y: from.tile.y, range: from.range },
        });
    }

    /** Something of the map that comes, or goes. */
    changeLoc([id, type, rotation, x, y, plane]: MapLoc, clientTick: number, comes: boolean): void {
        this.recording.scenery.push({
            t: secondsAt(clientTick),
            scene: SCENE,
            scope: comes ? "spawned" : "despawned",
            ...{ x, y, plane, id, shownId: id, type, rotation },
        });
    }

    dropItem(item: number, quantity: number, tile: Tile, clientTick: number): void {
        this.takeItem(item, tile, clientTick);
        this.items.set(itemKey(item, tile), { quantity, start: clientTick });
    }

    /** Whether it was there. */
    takeItem(item: number, tile: Tile, clientTick: number): boolean {
        const key = itemKey(item, tile);
        const dropped = this.items.get(key);
        if (!dropped) {
            return false;
        }
        this.items.delete(key);
        this.recording.groundItems.add({
            start: secondsAt(dropped.start),
            end: secondsAt(clientTick),
            scene: SCENE,
            itemId: item,
            quantity: dropped.quantity,
            ...tile,
        });
        return true;
    }

    /** Ends the recording, with `clientTicks` in it. */
    finish(clientTicks: number): void {
        for (const key of [...this.items.keys()]) {
            const [item, x, y, plane] = key.split(",").map(Number);
            this.takeItem(item, { x, y, plane }, clientTicks);
        }
        this.recording.duration = secondsAt(clientTicks - 1);
    }
}

const itemKey = (item: number, { x, y, plane }: Tile) => [item, x, y, plane].join();

/** The part of the world that a stage is, for some client ticks. */
export const areaOf = ({ x, y, size }: StageMap, clientTicks: number): Area => ({
    scene: SCENE,
    instance: false,
    firstTick: 0,
    lastTick: clientTicks - 1,
    baseX: x,
    baseY: y,
    sizeX: size,
    sizeY: size,
});
