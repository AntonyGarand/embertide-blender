import { LOCAL_PLAYER_ID, Recording } from "../vendor/mapviewer/replay/Recording";
import { getFrameAt } from "../vendor/mapviewer/replay/ReplayAnimation";
import { ReplayFrame, ReplayPlayer, VisibleActor } from "../vendor/mapviewer/replay/ReplayPlayer";
import { getLocParts } from "../vendor/mapviewer/webgl/replay/LocPlacement";
import { getLocSize } from "../vendor/rs/scene/RecordedScene";
import { AreaMap, MapObject, areaScenery } from "./AreaMap";
import type { ArrayRef, BinaryWriter } from "./BinaryWriter";
import type { MeshStore } from "./MeshStore";
import { Mover, MoverData } from "./Mover";
import { OverlayData, OverlayTrack } from "./OverlayTrack";
import { Overheads } from "./Overheads";
import type { PictureStore } from "./PictureStore";
import type { RigStore } from "./RigStore";
import { Area, TICKS_PER_SECOND } from "./areas";
import type { GameCache } from "./gameCache";
import { LocShape, locName, locShape, named, npcSource, playerSource, spotAnimSource } from "./models";

/** 2048 units a turn, clockwise. */
const RADIANS = Math.PI / 1024;
const UNITS_PER_TILE = 128;

export interface AreaData {
    name: string;
    firstTick: number;
    lastTick: number;
    objects: MapObject[];
    movers: MoverData[];
    /** Rows of seven: tick, location, x and z rotation, and focal length in viewport heights. */
    camera: ArrayRef | null;
    /** RGB of the sky. */
    sky: number;
    /** Height of the game's view in pixels, which overlays are measured in. */
    viewHeight: number;
    /** Pictures at the top of the screen. */
    screenOverlays: OverlayData[];
    events: { tick: number; text: string }[];
}

/** Meshes, rigs and the binary file are shared by all areas of a recording. */
export interface ExportContext {
    cache: GameCache;
    recording: Recording;
    player: ReplayPlayer;
    meshes: MeshStore;
    rigs: RigStore;
    out: BinaryWriter;
    pictures: PictureStore;
    /** Meshes of things without a rig, by what they show. */
    stillMeshes: Map<string, number>;
}

/** Of the client in its original, fixed size; for recordings without a camera. */
const DEFAULT_VIEW_HEIGHT = 334;

interface SpotAnim {
    id: number;
    /** Identifies this showing of the graphic. */
    key: string;
    collection: "Effects" | "Projectiles";
    startFrame: number;
    /** Seconds since `startFrame`. */
    elapsed: number;
    repeats: boolean;
    x: number;
    y: number;
    z: number;
    yaw?: number;
    pitch?: number;
}

export class AreaExporter {
    private readonly map: AreaMap;
    private readonly movers = new Map<string, Mover>();
    private readonly camera: number[] = [];
    private readonly overheads: Overheads;
    private readonly screenOverlays = new OverlayTrack();
    private readonly projectileIds = new Map<object, number>();
    /** What shows each graphic, and by kind, what could show another. */
    private readonly graphics = new Map<string, Mover>();
    private readonly graphicPools = new Map<string, Mover[]>();

    constructor(
        private readonly context: ExportContext,
        private readonly area: Area,
    ) {
        this.overheads = new Overheads(context.cache, context.recording, context.pictures);
        this.map = new AreaMap(
            context.cache,
            area,
            areaScenery(context.player.scenery, area),
        );
    }

    export(name: string): AreaData {
        const { meshes, out, recording } = this.context;
        const { firstTick, lastTick } = this.area;
        const objects = this.map.writeGround(meshes);
        const scenery = this.map.writeScenery(meshes);
        objects.push(...scenery.objects);
        for (const { entity, location } of scenery.animated) {
            const { id, type, rotation, tileX, tileY, level } = entity;
            const shape = this.shape(id, type, rotation);
            if (shape) {
                const mover = this.mover(
                    `animated:${tileX},${tileY},${level},${type},${rotation},${id},${location}`,
                    shape.source.name,
                    "Animated scenery",
                );
                this.showLoc(mover, shape, location, firstTick, lastTick + 1);
            }
        }
        this.addChangingScenery();
        for (let tick = firstTick; tick <= lastTick; tick++) {
            this.addTick(tick);
        }

        const start = firstTick / TICKS_PER_SECOND;
        const end = (lastTick + 1) / TICKS_PER_SECOND;
        return {
            name,
            firstTick,
            lastTick,
            objects,
            // Those without a path never had a model to show.
            movers: [...this.movers.values()]
                .filter((mover) => mover.hasPath)
                .map((mover) => mover.write(out)),
            camera: this.camera.length > 0 ? out.floats(this.camera) : null,
            sky: recording.skyColor.at(start) ?? recording.skyColor.values[0] ?? 0,
            viewHeight: recording.cameraAt(start)?.viewportHeight || DEFAULT_VIEW_HEIGHT,
            screenOverlays: this.screenOverlays.overlays,
            events: recording.events
                .filter(({ t }) => t >= start && t < end)
                .map(({ t, text }) => ({ tick: Math.round(t * TICKS_PER_SECOND), text })),
        };
    }

    private mover(key: string, name: string, collection: string): Mover {
        let mover = this.movers.get(key);
        if (!mover) {
            this.movers.set(key, (mover = new Mover(name, collection)));
        }
        return mover;
    }

    private shape(
        ...[id, type, rotation, ground]: [number, number, number, Parameters<typeof locShape>[5]?]
    ): LocShape | undefined {
        const { cache, rigs } = this.context;
        const isPlayable = (seqId: number) => rigs.timing(seqId) !== undefined;
        return locShape(cache, id, type, rotation, isPlayable, ground);
    }

    private showLoc(
        mover: Mover,
        shape: LocShape,
        [x, y, z]: readonly [number, number, number],
        start: number,
        end: number,
    ): void {
        const { rigs } = this.context;
        if (shape.seqId === -1) {
            const mesh = this.stillMesh(shape.source.key, shape.source.name, shape.source.build);
            if (mesh === -1) {
                return;
            }
            mover.mesh = mesh;
        } else {
            const rig = rigs.use(shape.source, shape.seqId);
            if (rig === undefined) {
                return;
            }
            mover.loop(rig, shape.seqId, start, end);
        }
        if (!mover.hasPath) {
            mover.moveTo(this.area.firstTick, x, y, z, shape.yaw);
        }
        mover.show(start, end);
    }

    private stillMesh(
        key: string,
        name: string,
        build: () => Parameters<MeshStore["add"]>[1] | undefined,
    ): number {
        const { stillMeshes, meshes } = this.context;
        let mesh = stillMeshes.get(key);
        if (mesh === undefined) {
            const model = build();
            mesh = model ? meshes.add(name, model) : -1;
            stillMeshes.set(key, mesh);
        }
        return mesh;
    }

    /** Scenery that came, went or changed: doors, trees, floors of a fight. */
    private addChangingScenery(): void {
        const { cache, player } = this.context;
        const { baseX, baseY, sizeX, sizeY, firstTick, lastTick, scene } = this.area;
        const toTick = (seconds: number) => Math.ceil(seconds * TICKS_PER_SECOND - 1e-6);
        for (const loc of player.scenery.dynamicLocs(scene)) {
            if (
                loc.x < baseX ||
                loc.y < baseY ||
                loc.x >= baseX + sizeX ||
                loc.y >= baseY + sizeY
            ) {
                continue;
            }
            const { times, values } = loc.shownId;
            values.forEach((id, i) => {
                const start = Math.max(firstTick, toTick(times[i]));
                const end = Math.min(lastTick + 1, toTick(times[i + 1] ?? Infinity));
                if (id === -1 || end <= start) {
                    return;
                }
                const [width, depth] = getLocSize(cache.locTypes.load(id), loc.rotation);
                const ground = this.map.locGround(loc.x, loc.y, loc.plane, width, depth);
                const x = loc.x + width / 2;
                const y = loc.y + depth / 2;
                getLocParts(loc.type, loc.rotation).forEach((part, index) => {
                    const shape = this.shape(id, part.type, part.rotation, ground);
                    if (!shape) {
                        return;
                    }
                    const mover = this.mover(
                        `changing:${loc.x},${loc.y},${loc.plane},${loc.type},${loc.rotation},${id},${index}`,
                        locName(cache, id),
                        "Changing scenery",
                    );
                    const location = [
                        x + part.offsetX / UNITS_PER_TILE - baseX,
                        y + part.offsetY / UNITS_PER_TILE - baseY,
                        this.map.groundHeight(x, y, loc.plane),
                    ] as const;
                    this.showLoc(mover, shape, location, start, end);
                });
            });
        }
    }

    private addTick(tick: number): void {
        const { player, recording } = this.context;
        const time = tick / TICKS_PER_SECOND;
        player.seek(time);
        const { frame } = player;
        for (const actor of frame.actors) {
            // The client shows one of those standing on the same tile.
            if (!actor.covered) {
                this.addActor(tick, time, actor);
            }
        }
        this.addEffects(tick, frame);
        this.addGroundItems(tick, frame);

        this.overheads.addBossBar(this.screenOverlays, tick, time);

        const view = recording.cameraAt(time);
        if (view) {
            this.camera.push(
                tick,
                view.x - this.area.baseX,
                view.y - this.area.baseY,
                view.height / UNITS_PER_TILE,
                Math.PI / 2 - view.pitch * RADIANS,
                view.yaw * RADIANS,
                view.scale / view.viewportHeight,
            );
        }
    }

    private addActor(tick: number, time: number, visible: VisibleActor): void {
        const { cache, rigs } = this.context;
        const { actor, sample, npcId, appearance, x, y } = visible;
        const isNpc = npcId !== -1;

        // What it is doing goes before how it stands or walks.
        const isActing = sample.seqId >= 0;
        const seqId = isActing ? sample.seqId : sample.poseSeqId;
        const timing = rigs.timing(seqId);
        const frame = timing
            ? isActing
                ? getFrameAt(cache.seqTypes.load(seqId), sample.seqFrame, time - sample.seqFrameStart)
                : getFrameAt(cache.seqTypes.load(seqId), 0, time - sample.poseStart)
            : 0;

        const name = isNpc
            ? named(cache.npcTypes.load(npcId).name, "NPC", npcId)
            : actor.isLocal
              ? "Player"
              : `Other player ${actor.index}`;
        const source = isNpc
            ? npcSource(cache, npcId)
            : playerSource(cache, appearance!, name, timing ? seqId : -1);
        const rig = source && rigs.use(source, seqId);
        const z = this.map.groundHeight(x, y, sample.plane);
        const yaw = -sample.orientation * RADIANS;
        if (rig !== undefined) {
            const mover = this.mover(`actor:${actor.id}`, name, isNpc ? "NPCs" : "Players");
            mover.isLocalPlayer = actor.id === LOCAL_PLAYER_ID;
            this.place(mover, tick, x, y, z, yaw);
            mover.play(tick, rig, timing ? seqId : -1, frame, timing);
            this.overheads.add(mover.overlays, tick, time, visible);
        }

        const { spotAnimId, spotAnimStart, spotAnimHeight } = sample.pose;
        if (spotAnimId >= 0) {
            this.addSpotAnim(tick, {
                id: spotAnimId,
                key: `${actor.id}:${spotAnimStart}`,
                collection: "Effects",
                startFrame: 0,
                elapsed: time - spotAnimStart,
                repeats: false,
                x,
                y,
                z: z + spotAnimHeight / UNITS_PER_TILE,
                yaw,
            });
        }
    }

    private place(
        mover: Mover,
        tick: number,
        x: number,
        y: number,
        z: number,
        yaw?: number,
        pitch?: number,
    ): void {
        mover.show(tick);
        mover.moveTo(tick, x - this.area.baseX, y - this.area.baseY, z, yaw, pitch);
    }

    private addEffects(tick: number, { time, tileGraphics, projectiles }: ReplayFrame): void {
        for (const graphic of tileGraphics) {
            this.addSpotAnim(tick, {
                id: graphic.spotAnimId,
                key: `tile:${graphic.x},${graphic.y},${graphic.start}`,
                collection: "Effects",
                startFrame: graphic.seqFrame,
                elapsed: time - graphic.seqFrameStart,
                repeats: false,
                x: graphic.x,
                y: graphic.y,
                z: graphic.height / UNITS_PER_TILE,
            });
        }
        for (const flight of projectiles) {
            const { projectile, plane, progress } = flight;
            let id = this.projectileIds.get(projectile);
            if (id === undefined) {
                this.projectileIds.set(projectile, (id = this.projectileIds.size));
            }
            const from = this.map.groundHeight(flight.fromX, flight.fromY, plane);
            const to = this.map.groundHeight(flight.toX, flight.toY, plane);
            this.addSpotAnim(tick, {
                id: projectile.spotAnimId,
                key: `projectile:${id}`,
                collection: "Projectiles",
                startFrame: 0,
                elapsed: time - projectile.start,
                repeats: true,
                x: flight.x,
                y: flight.y,
                z: from + (to - from) * progress + flight.height / UNITS_PER_TILE,
                yaw: -flight.yaw * RADIANS,
                pitch: flight.pitch * RADIANS,
            });
        }
    }

    private addSpotAnim(tick: number, graphic: SpotAnim): void {
        const { cache, rigs } = this.context;
        const type = cache.spotAnimTypes.load(graphic.id);
        const timing = type && rigs.timing(type.sequenceId);
        const frame = timing
            ? getFrameAt(
                  cache.seqTypes.load(type.sequenceId),
                  graphic.startFrame,
                  graphic.elapsed,
                  graphic.repeats,
              )
            : 0;
        // It is over before the recording says so.
        if (!type || frame === -1) {
            return;
        }
        const rig = rigs.use(spotAnimSource(cache, type), type.sequenceId);
        if (rig === undefined) {
            return;
        }
        const mover = this.graphicMover(tick, graphic);
        const yaw = (graphic.yaw ?? 0) - (type.orientation * Math.PI) / 180;
        this.place(mover, tick, graphic.x, graphic.y, graphic.z, yaw, graphic.pitch);
        mover.play(tick, rig, timing ? type.sequenceId : -1, frame, timing);
    }

    /** Reuses what showed the same graphic before: a fight has hundreds of them. */
    private graphicMover(tick: number, { id, key, collection }: SpotAnim): Mover {
        const fullKey = `graphic:${id}:${key}`;
        let mover = this.graphics.get(fullKey);
        if (!mover) {
            const group = `${collection}:${id}`;
            const pool = this.graphicPools.get(group) ?? [];
            this.graphicPools.set(group, pool);
            mover = pool.find((other) => other.shownUntil < tick);
            if (!mover) {
                mover = this.mover(fullKey, `Graphic ${id}`, collection);
                pool.push(mover);
            }
            this.graphics.set(fullKey, mover);
        }
        return mover;
    }

    private addGroundItems(tick: number, frame: ReplayFrame): void {
        const { cache } = this.context;
        for (const { itemId, quantity, x, y, plane, start } of frame.groundItems) {
            const name = named(cache.objTypes.load(itemId).name, "Item", itemId);
            const mesh = this.stillMesh(`item:${itemId}:${quantity}`, name, () =>
                cache.objModels.getModel(itemId, quantity),
            );
            if (mesh === -1) {
                continue;
            }
            const mover = this.mover(`item:${x},${y},${plane},${itemId},${start}`, name, "Ground items");
            if (!mover.hasPath) {
                mover.mesh = mesh;
                const [centerX, centerY] = [x + 0.5, y + 0.5];
                const z = this.map.groundHeight(centerX, centerY, plane);
                mover.moveTo(tick, centerX - this.area.baseX, centerY - this.area.baseY, z);
            }
            mover.show(tick);
        }
    }
}
