import type { LocModelType } from "../vendor/rs/config/loctype/LocModelType";
import { getLocParts } from "../vendor/mapviewer/webgl/replay/LocPlacement";
import { getLocSize } from "../vendor/rs/scene/RecordedScene";
import type { MapLoc } from "./AreaMap";
import type { AreaContext } from "./context";
import { LocGround, LocShape, locShape } from "./models";
import { UNITS_PER_TILE, firstTickAt } from "./units";

/** Upper floors are apart, so that roofs are easy to hide. */
const onFloor = (collection: string, level: number) =>
    level === 0 ? collection : `${collection}, floor ${level}`;

/** Exports the ground and the objects on it. */
export class SceneryExporter {
    constructor(private readonly context: AreaContext) {}

    /** Everything that doesn't change; returns the objects of the map. */
    exportMap(): MapLoc[] {
        this.addGround();
        return this.addScenery();
    }

    private addGround(): void {
        const { map, still } = this.context;
        for (const { level, model } of map.ground()) {
            const name = onFloor("Ground", level);
            still.add({
                name,
                collection: name,
                model,
                location: [0, 0, 0],
                smoothColors: true,
            });
        }
    }

    private addScenery(): MapLoc[] {
        const { area, map, still } = this.context;
        const { objects, animated, locs } = map.scenery();
        for (const { name, model, location, level, loc } of objects) {
            const collection = onFloor("Scenery", level);
            still.add({ name, collection, model, location, loc });
        }
        for (const { entity, location, loc } of animated) {
            const { id, type, rotation, tileX, tileY, level } = entity;
            const shape = this.shape(id, type, rotation);
            if (shape) {
                const key = [tileX, tileY, level, type, rotation, id, ...location].join();
                const [start, end] = [area.firstTick, area.lastTick + 1];
                const collection = onFloor("Animated scenery", level);
                this.show(`animated:${key}`, collection, shape, location, start, end, loc);
            }
        }
        return locs;
    }

    /** Scenery that came, went or changed: doors, trees, floors of a fight. */
    addChangingScenery(): void {
        const { area, cache, map, player, drawnLocs } = this.context;
        const { baseX, baseY, sizeX, sizeY, firstTick, lastTick } = area;
        for (const loc of player.scenery.dynamicLocs(area.scene)) {
            const [tileX, tileY] = [loc.x - baseX, loc.y - baseY];
            if (tileX < 0 || tileY < 0 || tileX >= sizeX || tileY >= sizeY) {
                continue;
            }
            const { times, values } = loc.shownId;
            values.forEach((id, i) => {
                if (drawnLocs?.has([id, loc.type, loc.rotation, loc.x, loc.y, loc.plane].join())) {
                    return;
                }
                const start = Math.max(firstTick, firstTickAt(times[i]));
                const next = times[i + 1];
                const end = Math.min(
                    lastTick + 1,
                    next === undefined ? Infinity : firstTickAt(next),
                );
                if (id === -1 || end <= start) {
                    return;
                }
                const [width, depth] = getLocSize(cache.locTypes.load(id), loc.rotation);
                const ground = map.locGround(loc.x, loc.y, loc.plane, width, depth);
                const height = map.groundHeight(loc.x + width / 2, loc.y + depth / 2, loc.plane);
                getLocParts(loc.type, loc.rotation).forEach((part, index) => {
                    const shape = this.shape(id, part.type, part.rotation, ground);
                    if (!shape) {
                        return;
                    }
                    const { x, y, plane, type, rotation } = loc;
                    const key = [x, y, plane, type, rotation, id, index].join();
                    const location: [number, number, number] = [
                        tileX + width / 2 + part.offsetX / UNITS_PER_TILE,
                        tileY + depth / 2 + part.offsetY / UNITS_PER_TILE,
                        height,
                    ];
                    this.show(`changing:${key}`, "Changing scenery", shape, location, start, end);
                });
            });
        }
    }

    private shape(
        id: number,
        type: LocModelType,
        rotation: number,
        ground?: LocGround,
    ): LocShape | undefined {
        const { cache, rigs } = this.context;
        const isPlayable = (seqId: number) => rigs.timing(seqId) !== undefined;
        return locShape(cache, id, type, rotation, isPlayable, ground);
    }

    private show(
        key: string,
        collection: string,
        { source, seqId, yaw }: LocShape,
        location: [number, number, number],
        start: number,
        end: number,
        loc?: number,
    ): void {
        const { rigs, still, movers } = this.context;
        const { name } = source;
        const timing = rigs.timing(seqId);
        if (!timing) {
            const describe = () => ({ name, collection, model: source.build(), location, loc });
            still.show(key, start, end, describe);
            return;
        }
        const rig = rigs.use(source, seqId);
        if (rig !== undefined) {
            const [x, y, z] = location;
            const mover = movers.get(key, name, collection);
            mover.loc = loc;
            mover.loop(start, end, { x, y, z, yaw }, rig, timing);
        }
    }
}
