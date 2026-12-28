import type { SceneryTimeline } from "../vendor/mapviewer/replay/SceneryTimeline";
import { getMapSquareId } from "../vendor/rs/map/MapFileIndex";
import { Model } from "../vendor/rs/model/Model";
import type { RecordedScene } from "../vendor/rs/scene/RecordedScene";
import type { Scene } from "../vendor/rs/scene/Scene";
import type { SceneLoc } from "../vendor/rs/scene/SceneLoc";
import type { SceneTile } from "../vendor/rs/scene/SceneTile";
import type { Entity } from "../vendor/rs/scene/entity/Entity";
import { getIdFromTag } from "../vendor/rs/scene/entity/EntityTag";
import { LocEntity } from "../vendor/rs/scene/entity/LocEntity";
import { INVALID_HSL_COLOR } from "../vendor/rs/util/ColorUtil";
import type { MeshSource, MeshStore } from "./MeshStore";
import type { Area } from "./areas";
import type { GameCache } from "./gameCache";
import { LocGround, locName } from "./models";

const UNITS_PER_TILE = 128;
const MAP_SQUARE_SIZE = 64;
const LEVELS = 4;
/** Tile flag, on level 1: what is on level 1 here belongs to level 0, as on a bridge. */
const BRIDGE = 2;

/** A mesh that never moves. */
export interface MapObject {
    name: string;
    mesh: number;
    location: number[];
    /** Level of the map, or -1 for the ground itself. */
    level: number;
}

/** An object of the map that is always moving. */
export interface AnimatedLoc {
    entity: LocEntity;
    location: [number, number, number];
}

/** The ground and scenery the client had loaded, with tiles counted from the area's corner. */
export class AreaMap {
    private readonly scene: Scene;

    constructor(
        private readonly cache: GameCache,
        private readonly area: Area,
        scenery: RecordedScene,
    ) {
        this.scene = cache.sceneBuilder.buildScene(
            area.baseX,
            area.baseY,
            area.sizeX,
            area.sizeY,
            false,
            undefined,
            scenery,
        );
    }

    /** Level of the map files that a plane shows at a tile of this area. */
    private levelAt(x: number, y: number, plane: number): number {
        const isBridge = (this.scene.tileRenderFlags[1][x]?.[y] & BRIDGE) === BRIDGE;
        return isBridge && plane < LEVELS - 1 ? plane + 1 : plane;
    }

    /** Height of the ground in tiles, up, at a place in the world. */
    groundHeight(worldX: number, worldY: number, plane: number): number {
        const { baseX, baseY, sizeX, sizeY } = this.area;
        const x = Math.min(Math.max(worldX - baseX, 0), sizeX - 0.001);
        const y = Math.min(Math.max(worldY - baseY, 0), sizeY - 0.001);
        const [tileX, tileY] = [Math.floor(x), Math.floor(y)];
        const [fx, fy] = [x - tileX, y - tileY];
        const heights = this.scene.tileHeights[this.levelAt(tileX, tileY, plane)];
        const south = heights[tileX][tileY] * (1 - fx) + heights[tileX + 1][tileY] * fx;
        const north = heights[tileX][tileY + 1] * (1 - fx) + heights[tileX + 1][tileY + 1] * fx;
        return -(south * (1 - fy) + north * fy) / UNITS_PER_TILE;
    }

    /** What an object at a tile of the world, `sizeX` by `sizeY`, stands on. */
    locGround(
        worldX: number,
        worldY: number,
        plane: number,
        sizeX: number,
        sizeY: number,
    ): LocGround | undefined {
        const x = worldX - this.area.baseX;
        const y = worldY - this.area.baseY;
        if (x < 0 || y < 0 || x + sizeX >= this.area.sizeX || y + sizeY >= this.area.sizeY) {
            return undefined;
        }
        const level = this.levelAt(x, y, plane);
        const { tileHeights } = this.scene;
        const height = this.groundHeight(worldX + sizeX / 2, worldY + sizeY / 2, plane);
        return {
            key: `${worldX},${worldY},${plane}`,
            info: {
                heightMap: tileHeights[level],
                heightMapAbove: tileHeights[Math.min(level + 1, LEVELS - 1)],
                entityX: x * UNITS_PER_TILE + (sizeX * UNITS_PER_TILE) / 2,
                entityY: Math.round(-height * UNITS_PER_TILE),
                entityZ: y * UNITS_PER_TILE + (sizeY * UNITS_PER_TILE) / 2,
            },
        };
    }

    writeGround(meshes: MeshStore): MapObject[] {
        return Array.from({ length: LEVELS }, (_, level) => ({
            name: level === 0 ? "Ground" : `Ground, floor ${level}`,
            mesh: meshes.add(`Ground ${level}`, this.collectGround(level), { smoothColors: true }),
            location: [0, 0, 0],
            level: -1,
        })).filter(({ mesh }) => mesh !== -1);
    }

    /** One mesh of all tiles of a level, sharing vertices so that it shades smoothly. */
    private collectGround(level: number): MeshSource {
        const x: number[] = [];
        const y: number[] = [];
        const z: number[] = [];
        const corners: number[][] = [[], [], []];
        const colors: number[][] = [[], [], []];
        const textures: number[] = [];
        const uvs: number[] = [];
        const known = new Map<string, number>();

        for (const tile of this.tiles(level)) {
            for (const { vertices } of tile.tileModel?.faces ?? []) {
                if (
                    vertices.some(
                        (v) => v.hsl === INVALID_HSL_COLOR && v.textureId === -1,
                    )
                ) {
                    continue;
                }
                vertices.forEach((v, corner) => {
                    const key = `${v.x},${v.y},${v.z}`;
                    let index = known.get(key);
                    if (index === undefined) {
                        index = x.length;
                        known.set(key, index);
                        x.push(v.x);
                        y.push(v.y);
                        z.push(v.z);
                    }
                    corners[corner].push(index);
                    colors[corner].push(v.hsl);
                    uvs.push(v.u, v.v);
                });
                textures.push(vertices[0].textureId);
            }
        }
        return {
            verticesCount: x.length,
            verticesX: x,
            verticesY: y,
            verticesZ: z,
            faceCount: textures.length,
            indices1: corners[0],
            indices2: corners[1],
            indices3: corners[2],
            faceColors: colors[0],
            faceColors1: colors[0],
            faceColors2: colors[1],
            faceColors3: colors[2],
            faceTextures: Int16Array.from(textures),
            faceAlphas: new Int8Array(textures.length),
            uvs: Float32Array.from(uvs),
        };
    }

    /** Scenery that keeps still, and what is always moving. */
    writeScenery(meshes: MeshStore): { objects: MapObject[]; animated: AnimatedLoc[] } {
        const objects: MapObject[] = [];
        const animated: AnimatedLoc[] = [];
        const meshIds = new Map<Entity, number>();

        const place = (
            entity: Entity | undefined,
            loc: SceneLoc,
            level: number,
            offsetX = 0,
            offsetY = 0,
        ) => {
            const location: [number, number, number] = [
                (loc.x + offsetX) / UNITS_PER_TILE,
                (loc.y + offsetY) / UNITS_PER_TILE,
                -loc.height / UNITS_PER_TILE,
            ];
            if (entity instanceof LocEntity) {
                animated.push({ entity, location });
            } else if (entity instanceof Model) {
                const name = locName(this.cache, getIdFromTag(loc.tag));
                let mesh = meshIds.get(entity);
                if (mesh === undefined) {
                    mesh = meshes.add(name, entity);
                    meshIds.set(entity, mesh);
                }
                if (mesh !== -1) {
                    objects.push({ name, mesh, location, level });
                }
            }
        };

        for (let level = 0; level < LEVELS; level++) {
            for (const tile of this.tiles(level)) {
                const { floorDecoration, wall, wallDecoration } = tile;
                if (floorDecoration) {
                    place(floorDecoration.entity, floorDecoration, level);
                }
                if (wall) {
                    place(wall.entity0, wall, level);
                    place(wall.entity1, wall, level);
                }
                if (wallDecoration) {
                    const { offsetX, offsetY } = wallDecoration;
                    place(wallDecoration.entity0, wallDecoration, level, offsetX, offsetY);
                    place(wallDecoration.entity1, wallDecoration, level);
                }
                for (const loc of tile.locs) {
                    // A large object is on every tile it covers.
                    if (loc.startX === tile.x && loc.startY === tile.y) {
                        place(loc.entity, loc, level);
                    }
                }
            }
        }
        return { objects, animated };
    }

    private *tiles(level: number): Generator<SceneTile> {
        for (const column of this.scene.tiles[level]) {
            for (const tile of column) {
                if (tile) {
                    yield tile;
                }
            }
        }
    }
}

/** What the recording says about the scenery of a whole area, rather than a map square. */
export function areaScenery(
    timeline: SceneryTimeline,
    area: Area,
): RecordedScene {
    const { scene } = area;
    const result: RecordedScene = { locs: [], complete: [] };
    const locs = new Set<RecordedScene["locs"][number]>();
    const chunks = new Map<string, NonNullable<RecordedScene["instanceChunks"]>[number]>();
    const areas = new Set<string>();
    let isInstance = false;
    const mapSquare = (tile: number) => Math.floor(tile / MAP_SQUARE_SIZE);
    const [endX, endY] = [area.baseX + area.sizeX - 1, area.baseY + area.sizeY - 1];
    for (let x = mapSquare(area.baseX); x <= mapSquare(endX); x++) {
        for (let y = mapSquare(area.baseY); y <= mapSquare(endY); y++) {
            const part = timeline.forMapSquare(scene, x, y);
            isInstance ||= timeline.instanceMapIds(scene).has(getMapSquareId(x, y));
            part.locs.forEach((loc) => locs.add(loc));
            part.instanceChunks?.forEach((chunk) =>
                chunks.set(`${chunk.level},${chunk.chunkX},${chunk.chunkY}`, chunk),
            );
            for (const area of part.complete) {
                const key = JSON.stringify(area);
                if (!areas.has(key)) {
                    areas.add(key);
                    result.complete.push(area);
                }
            }
        }
    }
    result.locs = [...locs];
    if (isInstance) {
        result.instanceChunks = [...chunks.values()];
    }
    return result;
}
