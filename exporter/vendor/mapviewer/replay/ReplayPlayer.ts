import type { NpcTypeLoader } from "../../rs/config/npctype/NpcTypeLoader";
import { getMapSquareId } from "../../rs/map/MapFileIndex";
import { DEFAULT_PLAYER_APPEARANCE } from "../../rs/player/PlayerComposition";
import type { RecordedScene } from "../../rs/scene/RecordedScene";
import { clamp } from "../../util/MathUtil";
import type { Camera } from "../Camera";
import {
    ActorSample,
    AppearanceChange,
    GroundItem,
    Projectile,
    Recording,
    ReplayActor,
    ReplayScene,
    TileGraphic,
} from "./Recording";
import { ReplayCamera, ReplayCameraMode } from "./ReplayCamera";
import { DynamicLoc, SceneryTimeline } from "./SceneryTimeline";

/** A frame that took longer than this didn't show the time it covers. */
const MAX_FRAME_SECONDS = 0.25;
/** Playback goes on without the map after waiting this long for it. */
const MAX_WAIT_SECONDS = 10;
const MAX_ITEMS_PER_TILE = 3;

/** What the replay needs to know about the map being shown. */
export interface ReplayTerrain {
    /** Ground height at a fractional tile (negative is up), if it is loaded. */
    getGroundHeight(x: number, y: number, plane: number): number | undefined;
    /** Whether the map around a tile shows the current scene. */
    isShown(x: number, y: number): boolean;
}

/** An actor as it is now. */
export interface VisibleActor {
    actor: ReplayActor;
    sample: ActorSample;
    /** Centre, in fractional tiles. */
    x: number;
    y: number;
    /** NPC to draw, or -1 for a player. */
    npcId: number;
    size: number;
    appearance?: AppearanceChange;
    /** Another actor on the same tile is drawn instead, as the client does. */
    covered: boolean;
}

export interface VisibleProjectile {
    projectile: Projectile;
    x: number;
    y: number;
    /** Ground heights under both ends are blended with this. */
    progress: number;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    plane: number;
    /** Client height units over the ground. */
    height: number;
    yaw: number;
    pitch: number;
}

/** Everything to draw at one moment of the recording. */
export interface ReplayFrame {
    time: number;
    actors: VisibleActor[];
    projectiles: VisibleProjectile[];
    tileGraphics: TileGraphic[];
    groundItems: GroundItem[];
    locs: { loc: DynamicLoc; id: number; since: number }[];
}

interface MapScenery {
    key: string;
    scenery?: RecordedScene;
}

const DEFAULT_APPEARANCE: AppearanceChange = { ...DEFAULT_PLAYER_APPEARANCE, key: "", npcId: -1 };

/** Plays a recording: keeps its clock and works out what is where. */
export class ReplayPlayer {
    private static nextId = 0;
    /** Tells maps built for one recording from those for another. */
    private readonly id = ReplayPlayer.nextId++;

    readonly scenery: SceneryTimeline;
    readonly camera: ReplayCamera;

    time = 0;
    playing = true;
    speed = 1;
    loop = false;
    /** The clock is stopped until the map around the player is there. */
    waiting = true;

    frame: ReplayFrame;

    private lastRenderTime?: number;
    private waitedSeconds = 0;
    private readonly mapScenery = new Map<string, MapScenery>();

    constructor(
        readonly recording: Recording,
        private readonly npcTypeLoader: NpcTypeLoader,
        viewerCamera: Camera,
    ) {
        this.scenery = new SceneryTimeline(recording);
        this.camera = new ReplayCamera(viewerCamera);
        const firstView = recording.cameraAt(0);
        if (firstView) {
            this.camera.lookLike(firstView);
        }
        this.frame = this.createFrame();
    }

    get scene(): ReplayScene {
        return this.recording.sceneAt(this.time);
    }

    get localActor(): VisibleActor | undefined {
        return this.frame.actors.find(({ actor }) => actor.isLocal);
    }

    play(): void {
        if (this.time >= this.recording.duration) {
            this.time = 0;
        }
        this.playing = true;
    }

    pause(): void {
        this.playing = false;
    }

    toggle(): void {
        if (this.playing) {
            this.pause();
        } else {
            this.play();
        }
    }

    seek(time: number): void {
        this.time = clamp(time, 0, this.recording.duration);
        this.waitedSeconds = 0;
        this.frame = this.createFrame();
    }

    /** Advances to a new video frame, `renderTime` being in milliseconds. */
    update(renderTime: number, terrain: ReplayTerrain): void {
        const elapsed = clamp(
            (renderTime - (this.lastRenderTime ?? renderTime)) / 1000,
            0,
            MAX_FRAME_SECONDS,
        );
        this.lastRenderTime = renderTime;

        const local = this.localActor;
        const isShown = !local || terrain.isShown(local.x, local.y);
        this.waitedSeconds = isShown ? 0 : this.waitedSeconds + elapsed;
        this.waiting = !isShown && this.waitedSeconds < MAX_WAIT_SECONDS;

        if (this.playing && !this.waiting) {
            this.advance(elapsed * this.speed);
        }
        this.frame = this.createFrame();
        this.updateCamera(elapsed, terrain);
    }

    private advance(seconds: number): void {
        const { duration } = this.recording;
        this.time += seconds;
        if (this.time < duration) {
            return;
        }
        if (this.loop && duration > 0) {
            this.time %= duration;
        } else {
            this.time = duration;
            this.playing = false;
        }
    }

    private updateCamera(elapsed: number, terrain: ReplayTerrain): void {
        if (this.camera.mode === ReplayCameraMode.RECORDED) {
            const view = this.recording.cameraAt(this.time);
            if (view) {
                this.camera.showRecorded(view);
                return;
            }
        }
        const local = this.localActor;
        if (this.camera.mode === ReplayCameraMode.FREE || !local) {
            return;
        }
        const { plane } = local.sample;
        this.camera.follow(
            local.x,
            terrain.getGroundHeight(local.x, local.y, plane) ?? 0,
            local.y,
            elapsed,
            (x, y) => terrain.getGroundHeight(x, y, plane),
        );
    }

    /** Whether the viewer's zoom keys zoom instead of moving the camera. */
    get ownsZoom(): boolean {
        return this.camera.mode === ReplayCameraMode.FOLLOW;
    }

    /** Map squares that exist only in the instance being shown. */
    get instanceMapIds(): ReadonlySet<number> {
        return this.scenery.instanceMapIds(this.scene.index);
    }

    /**
     * What a map square should be built from now, and a key that differs
     * whenever that does. Undefined for one the recording says nothing about.
     */
    getMapScenery(mapX: number, mapY: number): MapScenery {
        const scene = this.scene.index;
        const mapId = getMapSquareId(mapX, mapY);
        const cacheKey = `${scene},${mapId}`;
        let result = this.mapScenery.get(cacheKey);
        if (!result) {
            const scenery = this.scenery.forMapSquare(scene, mapX, mapY);
            const isInstanceMap = this.instanceMapIds.has(mapId);
            if (!isInstanceMap) {
                scenery.instanceChunks = undefined;
            }
            result =
                isInstanceMap || scenery.locs.length > 0 || scenery.complete.length > 0
                    ? { key: `${this.id}:${scene}`, scenery }
                    : { key: "" };
            this.mapScenery.set(cacheKey, result);
        }
        return result;
    }

    /** Actors on the player's plane, for the minimap. */
    getActorDots(players: boolean): { x: number; y: number }[] {
        const plane = this.localActor?.sample.plane;
        return this.frame.actors.filter(
            ({ sample, appearance }) =>
                (appearance !== undefined) === players &&
                (plane === undefined || sample.plane === plane),
        );
    }

    /** Ground items on the player's plane, for the minimap. */
    getItemDots(): { x: number; y: number }[] {
        const plane = this.localActor?.sample.plane;
        return this.frame.groundItems
            .filter((item) => plane === undefined || item.plane === plane)
            .map(({ x, y }) => ({ x: x + 0.5, y: y + 0.5 }));
    }

    private createFrame(): ReplayFrame {
        const { recording, time } = this;
        const scene = this.scene.index;
        const inScene = (item: { scene: number }) => item.scene === scene;
        return {
            time,
            actors: this.getActors(scene),
            projectiles: recording.projectiles
                .at(time)
                .filter(inScene)
                .flatMap((projectile) => this.placeProjectile(projectile) ?? []),
            tileGraphics: recording.tileGraphics.at(time).filter(inScene),
            groundItems: limitPerTile(recording.groundItems.at(time).filter(inScene)),
            locs: this.scenery.dynamicLocs(scene).flatMap((loc) => {
                const id = loc.shownId.at(time) ?? -1;
                return id === -1 ? [] : [{ loc, id, since: loc.shownId.startOf(time) }];
            }),
        };
    }

    private getActors(scene: number): VisibleActor[] {
        const actors: VisibleActor[] = [];
        for (const actor of this.recording.actors.values()) {
            const visible = this.placeActor(actor, scene, this.time);
            if (visible) {
                actors.push(visible);
            }
        }
        // The client draws one of the actors standing still on a tile: the
        // player, or else the first it knows of.
        actors.sort((a, b) => a.sample.pose.slot - b.sample.pose.slot);
        const taken = new Set<string>();
        for (const visible of actors) {
            if (visible.size !== 1 || visible.x % 1 !== 0.5 || visible.y % 1 !== 0.5) {
                continue;
            }
            const tile = `${visible.sample.plane},${visible.x},${visible.y}`;
            visible.covered = taken.has(tile);
            taken.add(tile);
        }
        return actors;
    }

    private placeActor(actor: ReplayActor, scene: number, t: number): VisibleActor | undefined {
        const sample = actor.sample(t, scene);
        if (!sample) {
            return undefined;
        }
        let npcId = actor.shownNpcId.at(t);
        let appearance: AppearanceChange | undefined;
        if (actor.npcId === -1 && sample.pose.npcId === -1) {
            appearance =
                actor.appearances.at(t) ?? actor.appearances.values[0] ?? DEFAULT_APPEARANCE;
            npcId = appearance.npcId;
        } else {
            npcId ??= sample.pose.npcId === -1 ? actor.npcId : sample.pose.npcId;
            if (npcId === -1) {
                return undefined;
            }
        }
        const size = npcId === -1 ? 1 : this.getNpcSize(npcId);
        const offset = sample.centred ? 0 : (size - 1) / 2;
        return {
            actor,
            sample,
            x: sample.x + offset,
            y: sample.y + offset,
            npcId,
            size,
            appearance,
            covered: false,
        };
    }

    private getNpcSize(npcId: number): number {
        return Math.max(1, this.npcTypeLoader.load(npcId)?.size ?? 1);
    }

    /** Flies from where the source was to where the target is, like the client. */
    private placeProjectile(p: Projectile): VisibleProjectile | undefined {
        const resolve = (end: Projectile["from"], t: number) => {
            const actor = end.actor ? this.recording.actors.get(end.actor) : undefined;
            const placed = actor && this.placeActor(actor, p.scene, t);
            return placed
                ? { x: placed.x, y: placed.y, plane: placed.sample.plane }
                : end.plane === -1
                  ? undefined
                  : end;
        };
        const from = resolve(p.from, p.start);
        const to = resolve(p.to, this.time);
        if (!from || !to) {
            return undefined;
        }
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const tiles = Math.hypot(dx, dy);
        const u = (this.time - p.start) / (p.end - p.start);
        const skipped = tiles > 0 ? Math.min(1, p.startOffset / (tiles * 128)) : 0;
        const progress = skipped + u * (1 - skipped);
        const run = tiles * (1 - skipped) * 128;
        const rise = run * Math.tan((p.slope * Math.PI) / 128);
        const curve = p.endHeight - p.startHeight - rise;
        return {
            projectile: p,
            x: from.x + dx * progress,
            y: from.y + dy * progress,
            progress,
            fromX: from.x,
            fromY: from.y,
            toX: to.x,
            toY: to.y,
            plane: from.plane,
            height: p.startHeight + u * (rise + u * curve),
            yaw: 1024 + (Math.atan2(dx, dy) * 1024) / Math.PI,
            // Falling tips the front down.
            pitch: run > 0 ? (-Math.atan2(rise + 2 * u * curve, run) * 1024) / Math.PI : 0,
        };
    }
}

function limitPerTile(items: GroundItem[]): GroundItem[] {
    const counts = new Map<string, number>();
    // Latest first: the last item dropped lies on top.
    return items
        .sort((a, b) => b.start - a.start)
        .filter(({ x, y, plane }) => {
            const tile = `${plane},${x},${y}`;
            const count = (counts.get(tile) ?? 0) + 1;
            counts.set(tile, count);
            return count <= MAX_ITEMS_PER_TILE;
        });
}
