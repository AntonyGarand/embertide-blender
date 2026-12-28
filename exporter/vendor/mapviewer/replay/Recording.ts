import type { PlayerAppearance } from "../../rs/player/PlayerComposition";
import type { SlotState } from "../live/protocol";
import { SceneRegion } from "./SceneRegion";

/**
 * In-memory model of a recording made by the 3D Replay Recorder RuneLite plugin
 * (https://github.com/Zoinkwiz/3d-recorder). Times are seconds from the start
 * of the recording; positions are in the coordinates the client reported, which
 * inside an instance are the instance's own.
 */

/** Client ticks per second; animation frame lengths are counted in these. */
export const CLIENT_TICKS_PER_SECOND = 50;

export const LOCAL_PLAYER_ID = "player";

/** A pose older than this no longer describes the actor. */
const STALE_POSE_SECONDS = 2;
/** Client-tick samples are only written on change, so a longer gap is a pause, not a glide. */
const MAX_MOTION_GAP_SECONDS = 0.25;
/** Game-tick poses are 0.6s apart; allow one to be missing. */
const MAX_POSE_GAP_SECONDS = 1.25;
/** Farther than this between samples is a teleport. */
const MAX_GLIDE_TILES = 8;

export interface Timed {
    readonly t: number;
}

/** Index of the last entry at or before `t`, or -1. Entries must be in time order. */
export function floorIndex(list: ArrayLike<number>, t: number, length = list.length): number {
    let lo = 0;
    let hi = length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid] <= t) {
            found = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    return found;
}

/** Values that hold until the next change. */
export class Timeline<T> {
    readonly times: number[] = [];
    readonly values: T[] = [];

    get length(): number {
        return this.times.length;
    }

    push(t: number, value: T): void {
        this.times.push(t);
        this.values.push(value);
    }

    at(t: number): T | undefined {
        const index = floorIndex(this.times, t);
        return index === -1 ? undefined : this.values[index];
    }

    /** When the value at `t` began. */
    startOf(t: number): number {
        return this.times[floorIndex(this.times, t)] ?? -Infinity;
    }

    last(): T | undefined {
        return this.values[this.values.length - 1];
    }
}

/** Finds the items alive at a time without scanning the whole recording. */
export class IntervalIndex<T extends { start: number; end: number }> {
    private readonly buckets = new Map<number, T[]>();

    constructor(private readonly bucketSeconds: number) {}

    add(item: T): void {
        if (!(item.end > item.start)) {
            return;
        }
        const last = Math.floor(item.end / this.bucketSeconds);
        for (let b = Math.floor(item.start / this.bucketSeconds); b <= last; b++) {
            const bucket = this.buckets.get(b);
            if (bucket) {
                bucket.push(item);
            } else {
                this.buckets.set(b, [item]);
            }
        }
    }

    at(t: number): T[] {
        const bucket = this.buckets.get(Math.floor(t / this.bucketSeconds));
        return bucket ? bucket.filter((item) => item.start <= t && t < item.end) : [];
    }
}

/** What an actor was doing, sampled once per game tick. */
export interface Pose extends Timed {
    scene: number;
    /** South-west tile. */
    x: number;
    y: number;
    plane: number;
    orientation: number;
    seqId: number;
    seqFrame: number;
    seqFrameStart: number;
    poseSeqId: number;
    poseStart: number;
    npcId: number;
    spotAnimId: number;
    spotAnimHeight: number;
    spotAnimStart: number;
    /** Those it has besides that one, which recordings never do. */
    otherSpotAnims?: { id: number; height: number; start: number }[];
    /** Client slot; the client draws the lowest one when actors share a tile. */
    slot: number;
    /** Model height, for placing things over the actor's head. */
    height: number;
    /** Health bar fill, or -1 while no bar is shown. */
    healthRatio: number;
    healthScale: number;
}

/** What an actor looked like at a moment, ready to be drawn. */
export interface ActorSample {
    scene: number;
    /** Fractional tile. The actor's centre, or its south-west tile's centre when not `centred`. */
    x: number;
    y: number;
    centred: boolean;
    plane: number;
    orientation: number;
    seqId: number;
    seqFrame: number;
    seqFrameStart: number;
    poseSeqId: number;
    poseStart: number;
    pose: Pose;
}

/** Client-tick samples, stored as columns: a long recording has hundreds of thousands. */
class MotionTrack {
    readonly t: number[] = [];
    readonly scene: number[] = [];
    readonly x: number[] = [];
    readonly y: number[] = [];
    readonly plane: number[] = [];
    readonly orientation: number[] = [];
    readonly seqId: number[] = [];
    readonly seqFrame: number[] = [];
    readonly seqFrameStart: number[] = [];
    readonly poseSeqId: number[] = [];
    readonly poseStart: number[] = [];
}

/** The clocks an animation keeps across consecutive samples. */
interface AnimationState {
    t: number;
    scene: number;
    plane: number;
    seqId: number;
    seqFrame: number;
    seqFrameStart: number;
    poseSeqId: number;
    poseStart: number;
}

export type AppearanceChange = PlayerAppearance & {
    /** Equal for equal appearances, so models can be shared. */
    key: string;
    /** NPC the player was transformed into, or -1. */
    npcId: number;
};

export class ReplayActor {
    npcId = -1;
    name = "";
    combatLevel = -1;
    readonly poses: Pose[] = [];
    readonly poseTimes: number[] = [];
    readonly motion = new MotionTrack();
    readonly presence = new Timeline<boolean>();
    /** NPC id shown by the client, which can differ from the spawned one; -1 is invisible. */
    readonly shownNpcId = new Timeline<number>();
    readonly appearances = new Timeline<AppearanceChange>();
    readonly headIcons = new Timeline<HeadIcons>();

    private lastAnimation?: AnimationState;

    constructor(
        readonly id: string,
        readonly index: number,
    ) {}

    get isLocal(): boolean {
        return this.id === LOCAL_PLAYER_ID;
    }

    setPresent(t: number, present: boolean): void {
        if (this.presence.last() !== present) {
            this.presence.push(t, present);
        }
    }

    addPose(pose: Pose): void {
        this.continueAnimation(pose);
        const previous = this.poses[this.poses.length - 1];
        if (
            previous &&
            pose.spotAnimId !== -1 &&
            previous.spotAnimId === pose.spotAnimId &&
            previous.scene === pose.scene &&
            pose.t - previous.t < STALE_POSE_SECONDS
        ) {
            // The same graphic is reported every tick it lasts.
            pose.spotAnimStart = previous.spotAnimStart;
        }
        this.poses.push(pose);
        this.poseTimes.push(pose.t);
    }

    addMotion(
        t: number,
        scene: number,
        x: number,
        y: number,
        plane: number,
        orientation: number,
        seqId: number,
        seqFrame: number,
        poseSeqId: number,
        /** Seconds that a pose which starts now is ahead. */
        poseLead = 0,
    ): void {
        const state: AnimationState = {
            t,
            scene,
            plane,
            seqId,
            seqFrame,
            seqFrameStart: t,
            poseSeqId,
            poseStart: t - poseLead,
        };
        this.continueAnimation(state);
        const m = this.motion;
        m.t.push(t);
        m.scene.push(scene);
        m.x.push(x);
        m.y.push(y);
        m.plane.push(plane);
        m.orientation.push(orientation);
        m.seqId.push(seqId);
        m.seqFrame.push(seqFrame);
        m.seqFrameStart.push(state.seqFrameStart);
        m.poseSeqId.push(poseSeqId);
        m.poseStart.push(state.poseStart);
    }

    /** Samples only carry the current frame, so frame clocks run on from the previous sample. */
    private continueAnimation(state: AnimationState): void {
        const previous = this.lastAnimation;
        if (
            previous &&
            previous.scene === state.scene &&
            previous.plane === state.plane &&
            state.t - previous.t < STALE_POSE_SECONDS
        ) {
            if (previous.poseSeqId === state.poseSeqId) {
                state.poseStart = previous.poseStart;
            }
            if (previous.seqId === state.seqId && previous.seqFrame === state.seqFrame) {
                state.seqFrameStart = previous.seqFrameStart;
            }
        }
        this.lastAnimation = state;
    }

    /** The actor at `t` in the given scene, or undefined while it isn't there. */
    sample(t: number, scene: number): ActorSample | undefined {
        const poseIndex = floorIndex(this.poseTimes, t);
        if (poseIndex === -1) {
            return undefined;
        }
        const pose = this.poses[poseIndex];
        if (pose.scene !== scene || t - pose.t > STALE_POSE_SECONDS) {
            return undefined;
        }
        const presenceIndex = floorIndex(this.presence.times, t);
        const presentSince = presenceIndex === -1 ? -Infinity : this.presence.times[presenceIndex];
        if (presenceIndex !== -1 && !this.presence.values[presenceIndex]) {
            return undefined;
        }
        if (pose.t < presentSince) {
            return undefined;
        }

        const m = this.motion;
        const i = floorIndex(m.t, t);
        if (
            i !== -1 &&
            m.scene[i] === scene &&
            m.plane[i] === pose.plane &&
            m.t[i] >= presentSince
        ) {
            const sample: ActorSample = {
                scene,
                x: m.x[i],
                y: m.y[i],
                centred: true,
                plane: m.plane[i],
                orientation: m.orientation[i],
                seqId: m.seqId[i],
                seqFrame: m.seqFrame[i],
                seqFrameStart: m.seqFrameStart[i],
                poseSeqId: m.poseSeqId[i],
                poseStart: m.poseStart[i],
                pose,
            };
            const next = i + 1;
            if (
                next < m.t.length &&
                m.scene[next] === scene &&
                m.plane[next] === sample.plane &&
                m.t[next] - m.t[i] <= MAX_MOTION_GAP_SECONDS
            ) {
                const f = (t - m.t[i]) / (m.t[next] - m.t[i] || 1);
                glide(sample, m.x[next], m.y[next], m.orientation[next], f);
            }
            return sample;
        }

        const sample: ActorSample = {
            scene,
            x: pose.x + 0.5,
            y: pose.y + 0.5,
            centred: false,
            plane: pose.plane,
            orientation: pose.orientation,
            seqId: pose.seqId,
            seqFrame: pose.seqFrame,
            seqFrameStart: pose.seqFrameStart,
            poseSeqId: pose.poseSeqId,
            poseStart: pose.poseStart,
            pose,
        };
        const next = this.poses[poseIndex + 1];
        if (
            next &&
            next.scene === scene &&
            next.plane === pose.plane &&
            next.t - pose.t <= MAX_POSE_GAP_SECONDS
        ) {
            const f = (t - pose.t) / (next.t - pose.t || 1);
            glide(sample, next.x + 0.5, next.y + 0.5, next.orientation, f);
        }
        return sample;
    }
}

function glide(sample: ActorSample, x: number, y: number, orientation: number, f: number): void {
    const dx = x - sample.x;
    const dy = y - sample.y;
    if (Math.hypot(dx, dy) > MAX_GLIDE_TILES) {
        return;
    }
    sample.x += dx * f;
    sample.y += dy * f;
    const turn = ((orientation - sample.orientation + 1024) & 2047) - 1024;
    sample.orientation = (sample.orientation + Math.round(turn * f)) & 2047;
}

export interface CameraSample {
    x: number;
    y: number;
    /** Client height units, up. */
    height: number;
    /** 2048 units a turn; 0 is north, 512 west. */
    yaw: number;
    /** 2048 units a turn; positive looks down. */
    pitch: number;
    /** Focal length in viewport pixels. */
    scale: number;
    viewportHeight: number;
}

/** A tile or actor an effect starts from or ends at. */
export interface EffectAnchor {
    actor?: string;
    x: number;
    y: number;
    plane: number;
}

export interface Projectile {
    start: number;
    end: number;
    scene: number;
    spotAnimId: number;
    from: EffectAnchor;
    to: EffectAnchor;
    startHeight: number;
    endHeight: number;
    slope: number;
    /** Distance from the source the projectile appears at, in 1/128 tiles. */
    startOffset: number;
}

/** A graphic playing on the ground. */
export interface TileGraphic {
    start: number;
    end: number;
    scene: number;
    spotAnimId: number;
    x: number;
    y: number;
    plane: number;
    /** Client height units above sea level. */
    height: number;
    seqFrame: number;
    /** When `seqFrame` was reached; before `start` if it was already playing. */
    seqFrameStart: number;
}

export interface GroundItem {
    start: number;
    end: number;
    scene: number;
    x: number;
    y: number;
    plane: number;
    itemId: number;
    quantity: number;
}

export interface Hit {
    start: number;
    end: number;
    target: string;
    source?: string;
    amount: number;
    type: number;
    /** Settings of the player that change how it looks. */
    tintDisabled: number;
    maxHitDisabled: number;
}

/** Icons over an actor's head: frames of the prayer and skull sprites, or -1. */
export interface HeadIcons {
    prayer: number;
    skull: number;
    /** Sprite and frame of each icon of an NPC. */
    others: [sprite: number, frame: number][];
}

/** The bar at the top of the screen during some fights. */
export interface BossHp {
    shown: boolean;
    npcId: number;
    hp: number;
    max: number;
}

export interface Speech {
    start: number;
    end: number;
    actor: string;
    text: string;
}

/** Scenery as the client reported it, in the order it was written. */
export interface SceneryChange extends Timed {
    scene: number;
    scope: "baseline" | "spawned" | "despawned";
    x: number;
    y: number;
    plane: number;
    id: number;
    /** Object the client displayed, which can differ from `id` when it follows game state. */
    shownId: number;
    type: number;
    rotation: number;
}

export interface Vitals {
    hp: number;
    maxHp: number;
    prayer: number;
    maxPrayer: number;
    /** 0..100 */
    runEnergy: number;
    /** 0..100 */
    special: number;
}

export interface SkillState {
    level: number;
    boosted: number;
    xp: number;
}

export type ReplayEventKind =
    | "death"
    | "loot"
    | "level"
    | "milestone"
    | "fight"
    | "clip"
    | "chat"
    | "game";

export interface ReplayEvent extends Timed {
    kind: ReplayEventKind;
    text: string;
    /** Item stacks, named once the cache is loaded: [id, quantity, GE price each]. */
    items?: [number, number, number][];
    totalValue?: number;
}

/** A sound the client played. */
export interface SoundPlay extends Timed {
    soundId: number;
    /** Tile it came from and how many tiles away it can be heard; undefined for one heard everywhere. */
    from?: { x: number; y: number; range: number };
}

export interface ReplayScene {
    index: number;
    start: number;
    instance: boolean;
    regions: Timeline<SceneRegion>;
    /** Areas whose scenery was written in full, so an object missing there wasn't there. */
    complete: SceneRegion[];
}

export class Recording {
    title = "";
    playerName = "";
    /** Set for a clip saved by a trigger rather than a full session. */
    isClip = false;
    startedAt?: Date;
    revision = -1;
    worldNumber = -1;
    duration = 0;
    /** The file ended mid-write, e.g. a `.partial` left by a crash. */
    truncated = false;

    readonly scenes: ReplayScene[] = [];
    readonly actors = new Map<string, ReplayActor>();
    readonly camera = new Timeline<CameraSample>();
    readonly scenery: SceneryChange[] = [];

    readonly projectiles = new IntervalIndex<Projectile>(1);
    readonly tileGraphics = new IntervalIndex<TileGraphic>(1);
    readonly groundItems = new IntervalIndex<GroundItem>(10);
    readonly hits = new IntervalIndex<Hit>(1);
    readonly speech = new IntervalIndex<Speech>(1);
    readonly bossHp = new Timeline<BossHp>();

    readonly events: ReplayEvent[] = [];
    readonly sounds: SoundPlay[] = [];
    readonly skyColor = new Timeline<number>();
    readonly vitals = new Timeline<Vitals>();
    readonly skills = new Map<string, Timeline<SkillState>>();
    readonly inventory = new Timeline<SlotState[]>();
    readonly equipment = new Timeline<SlotState[]>();

    get localPlayer(): ReplayActor | undefined {
        return this.actors.get(LOCAL_PLAYER_ID);
    }

    sceneAt(t: number): ReplayScene {
        let result = this.scenes[0];
        for (const scene of this.scenes) {
            if (scene.start > t) {
                break;
            }
            result = scene;
        }
        return result;
    }

    cameraAt(t: number): CameraSample | undefined {
        const index = floorIndex(this.camera.times, t);
        if (index === -1) {
            return this.camera.values[0];
        }
        const a = this.camera.values[index];
        const b = this.camera.values[index + 1];
        const gap = this.camera.times[index + 1] - this.camera.times[index];
        if (!b || gap > MAX_MOTION_GAP_SECONDS || Math.hypot(b.x - a.x, b.y - a.y) > 8) {
            return a;
        }
        const f = (t - this.camera.times[index]) / (gap || 1);
        const turn = ((((b.yaw - a.yaw + 1024) % 2048) + 2048) % 2048) - 1024;
        return {
            x: a.x + (b.x - a.x) * f,
            y: a.y + (b.y - a.y) * f,
            height: a.height + (b.height - a.height) * f,
            yaw: a.yaw + turn * f,
            pitch: a.pitch + (b.pitch - a.pitch) * f,
            scale: b.scale,
            viewportHeight: b.viewportHeight,
        };
    }
}
