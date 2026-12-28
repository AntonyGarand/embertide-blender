import {
    AppearanceChange,
    GroundItem,
    LOCAL_PLAYER_ID,
    Recording,
    ReplayActor,
    ReplayEvent,
    ReplayEventKind,
    ReplayScene,
    TileGraphic,
    Timeline,
    Vitals,
} from "./Recording";
import { SceneRegion } from "./SceneRegion";

/** Formats of the plugin's files: gzipped (or plain) JSON, one row a line. */
export const RECORDING_EXTENSIONS = [".e4d", ".embertide", ".mccr", ".partial", ".gz", ".jsonl"];

const HEADER_TYPE = "mccr.header";
const FORMAT = "mccr/0.1";
const DELTA_MOTION = "delta-milli";

const MAX_FILE_BYTES = 256 * 1024 * 1024;
const MAX_LINE_LENGTH = 4 * 1024 * 1024;
const MAX_TEXT_LENGTH = 512 * 1024 * 1024;
const MAX_ROWS = 1_000_000;

const DEFAULT_HITSPLAT_SECONDS = 1.4;
const DEFAULT_SPEECH_SECONDS = 3;
const DEFAULT_ACTOR_HEIGHT = 200;
const DEFAULT_SOUND_RANGE = 15;
/** Delays of sounds are in client ticks. */
const SECONDS_PER_CLIENT_TICK = 0.02;
const SAME_FIGHT_SECONDS = 30;

/** How long reading may block the page before letting it draw. */
const YIELD_AFTER_MS = 40;

/** A problem with the file itself, worded for the user. */
export class RecordingError extends Error {
    override name = "RecordingError";
}

export interface ReadOptions {
    /** Fraction of the file read, 0..1. */
    onProgress?: (fraction: number) => void;
    signal?: AbortSignal;
}

export async function readRecording(file: Blob, options: ReadOptions = {}): Promise<Recording> {
    if (file.size > MAX_FILE_BYTES) {
        throw new RecordingError("This file is too large to be a 3D Replay Recorder recording.");
    }
    const builder = new RecordingBuilder();
    let truncated = false;
    let pending = "";
    let total = 0;
    let lastYield = performance.now();

    const readLine = (line: string, isLast: boolean) => {
        if (line.trim() === "") {
            return;
        }
        let row: Json;
        try {
            row = JSON.parse(line);
        } catch {
            if (isLast && builder.started) {
                truncated = true;
                return;
            }
            throw new RecordingError(
                builder.started
                    ? `This recording is damaged at line ${builder.rows + 1}.`
                    : "This isn't a 3D Replay Recorder file.",
            );
        }
        builder.add(row);
    };

    const chunks = textChunks(file, options);
    while (true) {
        let next: IteratorResult<string>;
        try {
            next = await chunks.next();
        } catch (e) {
            options.signal?.throwIfAborted();
            if (!builder.started) {
                throw new RecordingError("This isn't a 3D Replay Recorder file.", { cause: e });
            }
            // The game closed before the file was finished; what was written is still good.
            truncated = true;
            break;
        }
        if (next.done) {
            break;
        }
        total += next.value.length;
        if (total > MAX_TEXT_LENGTH) {
            throw new RecordingError("This recording is too large to open.");
        }
        pending += next.value;
        let from = 0;
        for (let to = pending.indexOf("\n"); to !== -1; to = pending.indexOf("\n", from)) {
            readLine(pending.slice(from, to), false);
            from = to + 1;
            if (performance.now() - lastYield > YIELD_AFTER_MS) {
                await macrotask();
                options.signal?.throwIfAborted();
                lastYield = performance.now();
            }
        }
        pending = pending.slice(from);
        if (pending.length > MAX_LINE_LENGTH) {
            throw new RecordingError("This isn't a 3D Replay Recorder file.");
        }
    }
    readLine(pending, true);

    const recording = builder.finish();
    recording.truncated = truncated;
    return recording;
}

function macrotask(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

async function* textChunks(
    file: Blob,
    { onProgress, signal }: ReadOptions,
): AsyncGenerator<string, void> {
    const magic = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    const gzipped = magic[0] === 0x1f && magic[1] === 0x8b;
    const decoder = new TextDecoder();
    const source = file.stream().getReader();
    let read = 0;
    const readSource = async () => {
        const result = await source.read();
        read += result.value?.length ?? 0;
        onProgress?.(file.size ? read / file.size : 1);
        return result;
    };

    if (!gzipped) {
        try {
            for (let r = await readSource(); !r.done; r = await readSource()) {
                signal?.throwIfAborted();
                yield decoder.decode(r.value, { stream: true });
            }
            yield decoder.decode();
        } finally {
            source.cancel().catch(() => {});
        }
        return;
    }

    const gunzip = new DecompressionStream("gzip");
    const writer = gunzip.writable.getWriter();
    const reader = gunzip.readable.getReader();
    let waiting = false;
    const pump = async () => {
        for (let r = await readSource(); !r.done; r = await readSource()) {
            await writer.write(r.value as Uint8Array<ArrayBuffer>);
        }
        // Closing an unfinished file errors the stream, which drops whatever hasn't
        // been read from it yet. Close once the reader has caught up.
        for (let idle = 0; idle < 2; idle = waiting ? idle + 1 : 0) {
            await macrotask();
        }
        await writer.close();
    };
    // Failures also reach the reader, which reports them.
    pump().catch((e) => writer.abort(e).catch(() => {}));
    try {
        while (true) {
            waiting = true;
            const result = await reader.read();
            waiting = false;
            signal?.throwIfAborted();
            if (result.done) {
                break;
            }
            yield decoder.decode(result.value, { stream: true });
        }
        yield decoder.decode();
    } finally {
        waiting = true;
        reader.cancel().catch(() => {});
        source.cancel().catch(() => {});
    }
}

// Rows come from a file the user picked, so nothing about their shape is assumed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function num(value: Json, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function int(value: Json, fallback: number): number {
    return Math.trunc(num(value, fallback));
}

function str(value: Json, fallback = ""): string {
    return typeof value === "string" ? value : fallback;
}

function list(value: Json): Json[] {
    return Array.isArray(value) ? value : [];
}

/** Game text carries colour tags and escapes its angle brackets. */
export function plainText(text: string): string {
    return text
        .replace(/<br>/g, " ")
        .replace(/<(?!lt>|gt>)[^<>]*>/g, "")
        .replace(/<lt>/g, "<")
        .replace(/<gt>/g, ">")
        .replace(/\u00a0/g, " ")
        .trim();
}

export class RecordingBuilder {
    readonly recording = new Recording();
    rows = 0;

    private scene!: ReplayScene;
    private region?: SceneRegion;
    private time = 0;
    private poses = 0;
    private deltaMotion = false;
    /** Running coordinates in thousandths of a tile; they carry over between scenes. */
    private readonly motionAt = new Map<string, [number, number]>();
    /** Actors in the last game tick's batch. */
    private crowd = new Set<ReplayActor>();
    private readonly openGraphics = new Map<number, TileGraphic>();
    private openItems: GroundItem[] = [];
    private lastFight = { summary: "", t: -Infinity };

    get started(): boolean {
        return this.rows > 0;
    }

    add(row: Json): void {
        if (row === null || typeof row !== "object") {
            throw new RecordingError("This isn't a 3D Replay Recorder file.");
        }
        if (++this.rows === 1) {
            this.header(row);
            return;
        }
        if (this.rows > MAX_ROWS) {
            throw new RecordingError("This recording is too large to open.");
        }
        // Rows are in time order; one that isn't can't be placed any better than here.
        this.time = Math.max(this.time, num(row.elapsed_s, this.time));
        this.recording.duration = this.time;
        this.row(str(row.type), str(row.user_id, LOCAL_PLAYER_ID), row.payload ?? {});
    }

    finish(): Recording {
        const recording = this.recording;
        if (!this.started) {
            throw new RecordingError("This file is empty.");
        }
        if (this.poses === 0) {
            throw new RecordingError("This recording has nothing to replay: no one moves in it.");
        }
        this.endScene();
        return recording;
    }

    private header(row: Json): void {
        if (row.type !== HEADER_TYPE) {
            throw new RecordingError("This isn't a 3D Replay Recorder file.");
        }
        if (row.format !== FORMAT || row.game !== "osrs") {
            throw new RecordingError(
                `This recording can't be opened here: ${str(row.game, "unknown game")}, format ${str(row.format, "unknown")}.`,
            );
        }
        const encoding = str(row.osrs?.motion_xy);
        if (encoding !== "" && encoding !== DELTA_MOTION) {
            throw new RecordingError(
                "This recording was made by a newer version of the plugin than this page supports.",
            );
        }
        this.deltaMotion = encoding === DELTA_MOTION;
        const recording = this.recording;
        recording.revision = int(row.osrs?.cache_revision, -1);
        recording.worldNumber = int(row.osrs?.world_number, -1);
        recording.isClip = !!row.clip;
        recording.title = plainText(str(row.clip?.title) || str(row.session?.title));
        recording.playerName = plainText(str(list(row.actors)[0]?.name));
        const startedAt = new Date(str(row.started_at));
        recording.startedAt = Number.isNaN(startedAt.getTime()) ? undefined : startedAt;
        this.beginScene(!!row.osrs?.instance);
    }

    private beginScene(instance: boolean): void {
        this.scene = {
            index: this.recording.scenes.length,
            start: this.time,
            instance,
            regions: new Timeline(),
            complete: [],
        };
        this.recording.scenes.push(this.scene);
        this.region = undefined;
        this.crowd.clear();
    }

    /** Whatever was still on the ground goes with the scene. */
    private endScene(): void {
        for (const graphic of this.openGraphics.values()) {
            this.closeGraphic(graphic);
        }
        this.openGraphics.clear();
        for (const item of this.openItems) {
            this.closeItem(item);
        }
        this.openItems = [];
    }

    private actor(id: string): ReplayActor {
        let actor = this.recording.actors.get(id);
        if (!actor) {
            actor = new ReplayActor(id, this.recording.actors.size);
            this.recording.actors.set(id, actor);
        }
        return actor;
    }

    private row(type: string, user: string, p: Json): void {
        const t = this.time;
        const recording = this.recording;
        switch (type) {
            case "mccr.scene":
                this.endScene();
                this.beginScene(!!p.instance);
                break;
            case "osrs.region":
                this.region = new SceneRegion(
                    int(p.base_x, 0),
                    int(p.base_y, 0),
                    p.instance && Array.isArray(p.instance_template_chunks)
                        ? p.instance_template_chunks
                        : undefined,
                );
                this.scene.regions.push(t, this.region);
                break;
            case "osrs.scene_loaded":
                if (
                    this.region &&
                    !p.truncated &&
                    this.region.baseX === int(p.base_x, -1) &&
                    this.region.baseY === int(p.base_y, -1)
                ) {
                    this.scene.complete.push(this.region);
                }
                break;
            case "presence": {
                const actor = this.actor(user);
                actor.npcId = int(p.npc_id, -1);
                actor.name ||= plainText(str(list(p.present_players)[0]));
                actor.combatLevel = int(p.combat_level, actor.combatLevel);
                if (typeof p.shown_npc_id === "number") {
                    actor.shownNpcId.push(t, p.shown_npc_id);
                }
                actor.setPresent(t, true);
                break;
            }
            case "osrs.npc_variant":
                if (typeof p.shown_npc_id === "number") {
                    this.actor(user).shownNpcId.push(t, p.shown_npc_id);
                }
                break;
            case "mccr.actor_lifecycle":
                this.actor(str(p.actor_id, user)).setPresent(t, p.state !== "left");
                break;
            case "osrs.appearance":
                this.appearance(user, p);
                break;
            case "player.position":
                this.position(user, p);
                break;
            case "osrs.poses":
                this.posesRow(p);
                break;
            case "osrs.motion":
                for (const sample of list(p.samples)) {
                    this.motion(list(sample));
                }
                break;
            case "osrs.object":
                for (const object of list(p.objects)) {
                    this.object(str(p.scope, "baseline"), object ?? {});
                }
                break;
            case "osrs.ground_items":
                this.groundItems(p);
                break;
            case "osrs.projectile":
                this.projectile(p);
                break;
            case "osrs.graphics":
                this.graphics(p);
                break;
            case "osrs.hit":
                recording.hits.add({
                    start: t,
                    end: t + Math.min(5, num(p.hitsplat_remaining, DEFAULT_HITSPLAT_SECONDS)),
                    target: str(p.target, user),
                    source: str(p.source) || undefined,
                    amount: int(p.amount, 0),
                    type: int(p.hitsplat_type, -1),
                    tintDisabled: int(p.hitsplat_tint_disabled, 0),
                    maxHitDisabled: int(p.hitsplat_maxhit_disabled, 0),
                });
                break;
            case "osrs.sound": {
                const [x, y] = list(p.at);
                recording.sounds.push({
                    t: t + int(p.delay, 0) * SECONDS_PER_CLIENT_TICK,
                    soundId: int(p.sound, -1),
                    from: Number.isFinite(x + y)
                        ? { x, y, range: int(p.range, DEFAULT_SOUND_RANGE) }
                        : undefined,
                });
                break;
            }
            case "osrs.head_icons":
                for (const row of list(p.icons)) {
                    this.headIcons(list(row));
                }
                break;
            case "osrs.boss_hp":
                recording.bossHp.push(t, {
                    shown: p.shown === true,
                    npcId: int(p.npc_id, -1),
                    hp: int(p.hp, 0),
                    max: int(p.max, 0),
                });
                break;
            case "osrs.vitals":
                this.vitals(p);
                break;
            case "osrs.stat":
                this.stat(p);
                break;
            case "osrs.inventory":
                recording.inventory.push(t, slots(p.items));
                break;
            case "osrs.equipment":
                recording.equipment.push(t, slots(p.slots));
                break;
            case "osrs.environment":
                if (typeof p.sky_color === "number") {
                    recording.skyColor.push(t, p.sky_color & 0xffffff);
                }
                break;
            case "osrs.camera": {
                const [x, y, height, yaw, pitch, scale, , viewportHeight] = list(p.camera);
                if ([x, y, height, yaw, pitch].every(Number.isFinite)) {
                    recording.camera.push(t, {
                        x,
                        y,
                        height,
                        yaw,
                        pitch,
                        scale: num(scale, 0),
                        viewportHeight: num(viewportHeight, 0),
                    });
                }
                break;
            }
            default:
                this.eventRow(type, user, p);
        }
    }

    private appearance(user: string, p: Json): void {
        const equipmentIds = list(p.equipment_ids).map((id) => int(id, 0));
        const colors = list(p.colors).map((color) => int(color, 0));
        const gender = p.female ? 1 : 0;
        const npcId = int(p.transformed_npc_id, -1);
        const key = [gender, npcId, equipmentIds.join(), colors.join()].join("|");
        const change: AppearanceChange = { gender, equipmentIds, colors, key, npcId };
        const appearances = this.actor(user).appearances;
        if (appearances.last()?.key !== key) {
            appearances.push(this.time, change);
        }
    }

    private position(user: string, p: Json): void {
        const o = p.osrs;
        if (typeof o?.world_x !== "number" || typeof o.world_y !== "number") {
            return;
        }
        const actor = this.actor(user);
        actor.addPose({
            t: this.time,
            scene: this.scene.index,
            x: o.world_x,
            y: o.world_y,
            plane: int(p.plane, 0) & 0x3,
            orientation: int(o.orientation, 0) & 2047,
            seqId: int(o.animation, -1),
            seqFrame: int(o.animation_frame, 0),
            seqFrameStart: this.time,
            poseSeqId: int(o.pose_animation, -1),
            poseStart: this.time,
            npcId: int(o.npc_id, actor.npcId),
            spotAnimId: int(o.graphic, -1),
            spotAnimHeight: int(o.graphic_height, 0),
            spotAnimStart: this.time,
            slot: actor.isLocal ? -1 : 0,
            height: int(o.logical_height, DEFAULT_ACTOR_HEIGHT),
            healthRatio: num(o.health_ratio, -1),
            healthScale: num(o.health_scale, -1),
        });
        this.poses++;
    }

    private posesRow(p: Json): void {
        const here = new Set<ReplayActor>();
        for (const row of list(p.poses)) {
            const a = list(row);
            if (typeof a[0] !== "string" || !Number.isFinite(a[1]) || !Number.isFinite(a[2])) {
                continue;
            }
            const actor = this.actor(a[0]);
            here.add(actor);
            actor.setPresent(this.time, true);
            actor.addPose({
                t: this.time,
                scene: this.scene.index,
                x: a[1],
                y: a[2],
                plane: int(a[3], 0) & 0x3,
                orientation: int(a[5], 0) & 2047,
                seqId: int(a[6], -1),
                seqFrame: int(a[8], 0),
                seqFrameStart: this.time,
                poseSeqId: int(a[7], -1),
                poseStart: this.time,
                npcId: int(a[10], actor.npcId),
                spotAnimId: int(a[9], -1),
                spotAnimHeight: int(a[11], 0),
                spotAnimStart: this.time,
                slot: actor.isLocal ? -1 : int(a[12], actor.index),
                height: int(a[13], DEFAULT_ACTOR_HEIGHT),
                healthRatio: num(a[14], -1),
                healthScale: num(a[15], -1),
            });
            this.poses++;
        }
        // Each batch lists everyone in view, so whoever is missing has gone.
        for (const actor of this.crowd) {
            if (!here.has(actor) && !actor.isLocal) {
                actor.setPresent(this.time, false);
            }
        }
        this.crowd = here;
    }

    private motion(a: Json[]): void {
        const id = a[0];
        if (typeof id !== "string" || !Number.isFinite(a[1]) || !Number.isFinite(a[2])) {
            return;
        }
        let x: number = a[1];
        let y: number = a[2];
        if (this.deltaMotion) {
            const last = this.motionAt.get(id);
            const at: [number, number] = [x + (last?.[0] ?? 0), y + (last?.[1] ?? 0)];
            this.motionAt.set(id, at);
            x = at[0] / 1000;
            y = at[1] / 1000;
        }
        this.actor(id).addMotion(
            this.time,
            this.scene.index,
            x,
            y,
            int(a[3], 0) & 0x3,
            int(a[4], 0) & 2047,
            int(a[5], -1),
            int(a[6], 0),
            int(a[7], -1),
        );
    }

    private object(scope: string, o: Json): void {
        if (scope !== "baseline" && scope !== "spawned" && scope !== "despawned") {
            return;
        }
        const id = int(o.id, -1);
        const x = int(o.anchor_x, int(o.x, -1));
        const y = int(o.anchor_y, int(o.y, -1));
        if (id < 0 || x < 0 || y < 0) {
            return;
        }
        this.recording.scenery.push({
            t: this.time,
            scene: this.scene.index,
            scope,
            x,
            y,
            plane: int(o.plane, 0) & 0x3,
            id,
            shownId: int(o.impostor_id, id),
            type: int(o.type, 10),
            rotation: int(o.orientation, 0) & 0x3,
        });
    }

    private groundItems(p: Json): void {
        const scope = str(p.scope);
        if (scope === "scene") {
            const baseX = int(p.base_x, -1);
            const baseY = int(p.base_y, -1);
            const size = int(p.size, 0);
            this.openItems = this.openItems.filter((item) => {
                const inside =
                    item.x >= baseX &&
                    item.x < baseX + size &&
                    item.y >= baseY &&
                    item.y < baseY + size;
                if (inside) {
                    this.closeItem(item);
                }
                return !inside;
            });
        }
        for (const entry of list(p.items)) {
            const [x, y, plane, itemId, quantity] = list(entry);
            if (![x, y, plane, itemId, quantity].every(Number.isInteger)) {
                continue;
            }
            if (scope === "despawned") {
                const index = this.openItems.findIndex(
                    (item) =>
                        item.itemId === itemId &&
                        item.quantity === quantity &&
                        item.x === x &&
                        item.y === y &&
                        item.plane === plane,
                );
                if (index !== -1) {
                    this.closeItem(this.openItems[index]);
                    this.openItems.splice(index, 1);
                }
            } else {
                this.openItems.push({
                    start: this.time,
                    end: Infinity,
                    scene: this.scene.index,
                    x,
                    y,
                    plane: plane & 0x3,
                    itemId,
                    quantity,
                });
            }
        }
    }

    private closeItem(item: GroundItem): void {
        item.end = this.time;
        this.recording.groundItems.add(item);
    }

    private projectile(p: Json): void {
        const start = this.time + num(p.start_in, 0);
        const end = this.time + num(p.end_in, 0);
        const spotAnimId = int(p.graphic, -1);
        const from = anchor(p.source, p.from);
        const to = anchor(p.target, p.to);
        if (spotAnimId < 0 || !from || !to || end - start > 30) {
            return;
        }
        this.recording.projectiles.add({
            start,
            end,
            scene: this.scene.index,
            spotAnimId,
            from,
            to,
            startHeight: num(p.start_height, 0),
            endHeight: num(p.end_height, 0),
            slope: num(p.slope, 0),
            startOffset: Math.max(0, num(p.start_pos, 0)),
        });
    }

    private graphics(p: Json): void {
        list(p.spawn).forEach((entry, i) => {
            const [key, spotAnimId, x, y, plane, height, frame] = list(entry);
            if (
                ![key, spotAnimId, x, y, plane, height, frame].every(Number.isFinite) ||
                this.openGraphics.has(key)
            ) {
                return;
            }
            this.openGraphics.set(key, {
                start: this.time,
                end: Infinity,
                scene: this.scene.index,
                spotAnimId,
                x,
                y,
                plane: plane & 0x3,
                height,
                seqFrame: frame,
                seqFrameStart: this.time - Math.max(0, num(list(p.ran)[i], 0)),
            });
        });
        for (const key of list(p.end)) {
            const graphic = this.openGraphics.get(key);
            if (graphic) {
                this.closeGraphic(graphic);
                this.openGraphics.delete(key);
            }
        }
    }

    private closeGraphic(graphic: TileGraphic): void {
        graphic.end = this.time;
        this.recording.tileGraphics.add(graphic);
    }

    /** An actor's whole set of icons, until its next row. */
    private headIcons([id, prayer, skull, ...pairs]: Json[]): void {
        if (typeof id !== "string") {
            return;
        }
        const others: [number, number][] = [];
        for (let i = 0; i + 1 < pairs.length; i += 2) {
            others.push([int(pairs[i], -1), int(pairs[i + 1], -1)]);
        }
        const icons = { prayer: int(prayer, -1), skull: int(skull, -1), others };
        this.actor(id).headIcons.push(this.time, icons);
    }

    private vitals(p: Json): void {
        const vitals: Vitals = {
            hp: int(p.hp, 0),
            maxHp: int(p.hp_max, 0),
            prayer: int(p.prayer, 0),
            maxPrayer: int(p.prayer_max, 0),
            runEnergy: num(p.energy, 0) / 100,
            special: num(p.special, 0) / 10,
        };
        this.recording.vitals.push(this.time, vitals);
    }

    private stat(p: Json): void {
        const skill = str(p.skill);
        if (!skill) {
            return;
        }
        const skills = this.recording.skills;
        let timeline = skills.get(skill);
        if (!timeline) {
            skills.set(skill, (timeline = new Timeline()));
        }
        const level = int(p.level, 1);
        timeline.push(this.time, { level, boosted: int(p.boosted, level), xp: int(p.xp, 0) });
    }

    private event(kind: ReplayEventKind, text: string, extra?: Partial<ReplayEvent>): void {
        if (text) {
            this.recording.events.push({ t: this.time, kind, text, ...extra });
        }
    }

    /** The same line can reach the file as speech and as a chatbox line. */
    private chatLine(text: string, name: string): void {
        const events = this.recording.events;
        for (let i = events.length - 1; i >= 0 && this.time - events[i].t < 1; i--) {
            if (events[i].kind === "chat" && events[i].text.endsWith(text)) {
                return;
            }
        }
        const line = name ? `${name}: ${text}` : text;
        this.event("chat", line);
    }

    /** Repeated every few seconds for as long as a fight goes on. */
    private fighting(summary: string): void {
        const isSameFight =
            summary === this.lastFight.summary && this.time - this.lastFight.t < SAME_FIGHT_SECONDS;
        this.lastFight = { summary, t: this.time };
        if (!isSameFight) {
            this.event("fight", summary);
        }
    }

    private eventRow(type: string, user: string, p: Json): void {
        switch (type) {
            case "chat.message": {
                const text = plainText(str(p.text));
                if (!text) {
                    break;
                }
                this.recording.speech.add({
                    start: this.time,
                    end: this.time + num(p.overhead_remaining, DEFAULT_SPEECH_SECONDS),
                    actor: user,
                    text,
                });
                this.chatLine(text, plainText(str(p.sender)));
                break;
            }
            case "osrs.chatbox": {
                const text = plainText(str(p.text));
                if (text) {
                    this.chatLine(text, plainText(str(p.name)));
                }
                break;
            }
            case "player.death":
                this.event("death", deathText(str(p.cause)));
                break;
            case "player.near_death":
                this.event("fight", `Low health: ${int(p.health_remaining, 0)}`);
                break;
            case "osrs.death":
                break;
            case "osrs.loot": {
                const items = list(p.items)
                    .map((entry) => list(entry))
                    .filter((entry) => Number.isInteger(entry[0]) && Number.isInteger(entry[1]))
                    .map((e): [number, number, number] => [e[0], e[1], num(e[2], 0)]);
                const source = plainText(str(p.source_name)) || "a player";
                this.event("loot", `Loot from ${source}`, {
                    items,
                    totalValue: num(p.total_ge, 0),
                });
                break;
            }
            case "advancement":
                this.event("level", plainText(str(p.title)));
                break;
            case "osrs.game_message": {
                const text = gameMessage(str(p.kind), p.fields ?? {});
                if (text) {
                    this.event("milestone", text);
                }
                break;
            }
            case "osrs.fight":
                this.event(
                    "fight",
                    `${plainText(str(p.name))} fight ${p.phase === "end" ? "ended" : "started"}`,
                );
                break;
            case "osrs.clip_mark":
                this.event("clip", `Clip saved (last ${int(p.look_back_s, 0)} seconds)`);
                break;
            case "world.event":
                // Other world events describe scenery, which is shown rather than told.
                if (p.kind === "combat.fight") {
                    this.fighting(plainText(str(p.summary)));
                } else if (p.kind === "combat.kill") {
                    this.event("fight", plainText(str(p.summary)));
                }
                break;
        }
    }
}

function slots(value: Json): { itemId: number; quantity: number }[] {
    return list(value).map((entry) => {
        const [itemId, quantity] = list(entry);
        return { itemId: int(itemId, -1), quantity: int(quantity, 0) };
    });
}

/** Tiles are given by their south-west corner; things fly between their centres. */
function anchor(actor: Json, tile: Json) {
    const [x, y, plane] = list(tile);
    const id = str(actor) || undefined;
    if ([x, y, plane].every(Number.isFinite)) {
        return { actor: id, x: x + 0.5, y: y + 0.5, plane: plane & 0x3 };
    }
    return id ? { actor: id, x: 0, y: 0, plane: -1 } : undefined;
}

function deathText(cause: string): string {
    return cause && cause !== "unknown" ? `Killed by ${plainText(cause)}` : "Died";
}

/** m:ss, with hours and hundredths only when there are any. */
export function formatDuration(seconds: number): string {
    const hundredths = Math.round(seconds * 100);
    const whole = Math.floor(hundredths / 100);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor(whole / 60) % 60;
    const fraction = hundredths % 100;
    return (
        (hours ? `${hours}:${String(minutes).padStart(2, "0")}` : `${minutes}`) +
        `:${String(whole % 60).padStart(2, "0")}` +
        (fraction ? `.${String(fraction).padStart(2, "0")}` : "")
    );
}

function gameMessage(kind: string, f: Json): string | undefined {
    const count = (value: Json) => num(value, 0).toLocaleString("en-US");
    switch (kind) {
        case "kill_count":
            return `${str(f.boss)} count: ${count(f.count)}`;
        case "personal_best":
            return `New personal best: ${formatDuration(num(f.duration_s, 0))}`;
        case "pet":
            return f.how === "duplicate" ? "Duplicate pet drop" : "Pet drop!";
        case "collection_log":
            return `New collection log item: ${str(f.item)}`;
        case "valuable_drop":
            return `Valuable drop: ${stack(f)} (${count(f.value)} coins)`;
        case "untradeable_drop":
            return `Untradeable drop: ${stack(f)}`;
        case "clue_complete":
            return `Completed ${str(f.tier)} clue (${count(f.count)} total)`;
        case "combat_task":
            return `Completed a combat task (${str(f.tier)})`;
        case "slayer_task_complete":
            return `Slayer task complete (${count(f.tasks)} total)`;
        case "quest_complete":
            return `Quest complete: ${str(f.quest)}`;
        case "diary_complete":
            return `${str(f.area)} diary complete (${str(f.tier)})`;
        case "superior_spawn":
            return "A superior foe has appeared";
        // `player.death` says the same with a cause.
        default:
            return undefined;
    }
}

function stack(f: Json): string {
    const quantity = num(f.quantity, 1);
    return quantity > 1 ? `${quantity.toLocaleString("en-US")} x ${str(f.item)}` : str(f.item);
}
