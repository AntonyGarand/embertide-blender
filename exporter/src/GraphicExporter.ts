import type { Projectile } from "../vendor/mapviewer/replay/Recording";
import { getFrameAt } from "../vendor/mapviewer/replay/ReplayAnimation";
import type { ReplayFrame, VisibleActor } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { Mover, Placement } from "./Mover";
import type { AreaContext } from "./context";
import { spotAnimSource } from "./models";
import { RADIANS_PER_UNIT, UNITS_PER_TILE } from "./units";

type Collection = "Effects" | "Projectiles";

interface Graphic {
    id: number;
    /** Identifies this showing of the graphic. */
    key: string;
    collection: Collection;
    startFrame: number;
    /** Seconds since `startFrame`. */
    elapsed: number;
    repeats: boolean;
}

/** Exports graphics: projectiles, and effects on the ground and on actors. */
export class GraphicExporter {
    private readonly projectileIds = new Map<Projectile, number>();
    /** What shows each graphic, and by kind, what could show another. */
    private readonly shownBy = new Map<string, Mover>();
    private readonly pools = new Map<string, Mover[]>();

    constructor(private readonly context: AreaContext) {}

    addTileGraphics(tick: number, { time, tileGraphics }: ReplayFrame): void {
        const { area } = this.context;
        for (const { spotAnimId, x, y, height, start, seqFrame, seqFrameStart } of tileGraphics) {
            const graphic: Graphic = {
                id: spotAnimId,
                key: `tile:${x},${y},${start}`,
                collection: "Effects",
                startFrame: seqFrame,
                elapsed: time - seqFrameStart,
                repeats: false,
            };
            const z = height / UNITS_PER_TILE;
            this.add(tick, graphic, { x: x - area.baseX, y: y - area.baseY, z });
        }
    }

    addProjectiles(tick: number, { time, projectiles }: ReplayFrame): void {
        const { area, map } = this.context;
        for (const flight of projectiles) {
            const { projectile, plane, progress } = flight;
            const graphic: Graphic = {
                id: projectile.spotAnimId,
                key: `projectile:${this.projectileId(projectile)}`,
                collection: "Projectiles",
                startFrame: 0,
                elapsed: time - projectile.start,
                repeats: true,
            };
            const from = map.groundHeight(flight.fromX, flight.fromY, plane);
            const to = map.groundHeight(flight.toX, flight.toY, plane);
            this.add(tick, graphic, {
                x: flight.x - area.baseX,
                y: flight.y - area.baseY,
                z: from + (to - from) * progress + flight.height / UNITS_PER_TILE,
                yaw: -flight.yaw * RADIANS_PER_UNIT,
                pitch: flight.pitch * RADIANS_PER_UNIT,
            });
        }
    }

    /** The graphics an actor has on itself, if any. */
    addActorGraphics(tick: number, time: number, visible: VisibleActor, at: Placement): void {
        const { pose } = visible.sample;
        const { spotAnimId, spotAnimHeight, spotAnimStart, otherSpotAnims = [] } = pose;
        const first = { id: spotAnimId, height: spotAnimHeight, start: spotAnimStart };
        for (const { id, height, start } of [first, ...otherSpotAnims]) {
            if (id < 0) {
                continue;
            }
            const graphic: Graphic = {
                id,
                key: `${visible.actor.id}:${start}`,
                collection: "Effects",
                startFrame: 0,
                elapsed: time - start,
                repeats: false,
            };
            this.add(tick, graphic, { ...at, z: at.z + height / UNITS_PER_TILE });
        }
    }

    private add(tick: number, graphic: Graphic, at: Placement): void {
        const { cache, rigs } = this.context;
        const type = cache.spotAnimTypes.load(graphic.id);
        if (!type) {
            return;
        }
        const timing = rigs.timing(type.sequenceId);
        const { startFrame, elapsed, repeats } = graphic;
        const frame = timing ? getFrameAt(timing.seqType, startFrame, elapsed, repeats) : 0;
        // It can be over before the recording says so.
        const rig =
            frame === -1 ? undefined : rigs.use(spotAnimSource(cache, type), type.sequenceId);
        if (rig !== undefined) {
            const yaw = (at.yaw ?? 0) - (type.orientation * Math.PI) / 180;
            this.moverFor(tick, graphic).show(tick, { ...at, yaw }, rig, frame, timing);
        }
    }

    /** Reuses what showed the same graphic before: a fight has hundreds of them. */
    private moverFor(tick: number, { id, key, collection }: Graphic): Mover {
        const showing = `graphic:${id}:${key}`;
        let mover = this.shownBy.get(showing);
        if (!mover) {
            const kind = `${collection}:${id}`;
            const pool = this.pools.get(kind) ?? [];
            this.pools.set(kind, pool);
            mover = pool.find((other) => other.shownUntil < tick);
            if (!mover) {
                mover = this.context.movers.get(showing, `Graphic ${id}`, collection);
                pool.push(mover);
            }
            this.shownBy.set(showing, mover);
        }
        return mover;
    }

    private projectileId(projectile: Projectile): number {
        let id = this.projectileIds.get(projectile);
        if (id === undefined) {
            this.projectileIds.set(projectile, (id = this.projectileIds.size));
        }
        return id;
    }
}
