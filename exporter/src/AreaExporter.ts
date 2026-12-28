import type { ReplayFrame } from "../vendor/mapviewer/replay/ReplayPlayer";
import { ActorExporter } from "./ActorExporter";
import { DialogueBoxes } from "./DialogueBoxes";
import { AreaMap, areaScenery } from "./AreaMap";
import type { ArrayRef } from "./BinaryWriter";
import { GraphicExporter } from "./GraphicExporter";
import { MoverData, MoverStore } from "./Mover";
import { OverlayData, OverlayTrack } from "./OverlayTrack";
import { Overheads } from "./Overheads";
import { SceneryExporter } from "./SceneryExporter";
import { SoundtrackData, SoundtrackExporter } from "./SoundtrackExporter";
import { StillObjectData, StillObjects } from "./StillObjects";
import type { Area } from "./areas";
import type { AreaContext, ExportContext } from "./context";
import { type MapData, writeMap } from "./stage/writeMap";
import { named } from "./models";
import { RADIANS_PER_UNIT, TICKS_PER_SECOND, UNITS_PER_TILE } from "./units";

/** Of the client in its original, fixed size; for recordings without a camera. */
const DEFAULT_VIEW_HEIGHT = 334;

export interface AreaData {
    name: string;
    firstTick: number;
    lastTick: number;
    still: StillObjectData[];
    movers: MoverData[];
    /** Rows of seven: tick, location, x and z rotation, and focal length in view heights. */
    camera: ArrayRef | null;
    /** RGB of the sky. */
    sky: number;
    /** Height of the game's view in pixels, which overlays are measured in. */
    viewHeight: number;
    /** Pictures at the edges of the screen. */
    screenOverlays: OverlayData[];
    soundtrack: SoundtrackData;
    events: { tick: number; text: string }[];
    /** What is needed to put more in it; null for a scenario, as that starts from it. */
    map: MapData | null;
}

/** Which parts of an area to write. */
export interface AreaParts {
    /** The ground, and the scenery that never changes. */
    map: boolean;
    /** What happens in it. */
    events: boolean;
    music: boolean;
}

const ALL_PARTS: AreaParts = { map: true, events: true, music: true };

/** Exports one area, by going through every tick of it. */
export class AreaExporter {
    private readonly context: AreaContext;
    private readonly overheads: Overheads;
    private readonly graphics: GraphicExporter;
    private readonly actors: ActorExporter;
    private readonly soundtrack: SoundtrackExporter;
    private readonly dialogues: DialogueBoxes;
    private readonly screenOverlays = new OverlayTrack();
    private readonly camera: number[] = [];

    constructor(
        shared: ExportContext,
        area: Area,
        map = new AreaMap(shared.cache, area, areaScenery(shared.player.scenery, area)),
        private readonly parts = ALL_PARTS,
    ) {
        const context = (this.context = {
            ...shared,
            area,
            map,
            still: new StillObjects(shared.meshes),
            movers: new MoverStore(),
        });
        this.overheads = new Overheads(shared.cache, shared.recording, shared.pictures);
        this.graphics = new GraphicExporter(context);
        this.actors = new ActorExporter(context, this.graphics, this.overheads);
        this.soundtrack = new SoundtrackExporter(context, parts.music);
        const { cache, pictures, rigs, dialogues = [] } = shared;
        this.dialogues = new DialogueBoxes(cache, pictures, rigs, dialogues);
    }

    export(name: string): AreaData {
        const { area, out, player, recording, still, movers } = this.context;
        const { firstTick, lastTick } = area;
        const scenery = new SceneryExporter(this.context);
        const locs = this.parts.map ? scenery.exportMap() : [];
        if (this.parts.events) {
            scenery.addChangingScenery();
            for (let tick = firstTick; tick <= lastTick; tick++) {
                player.seek(tick / TICKS_PER_SECOND);
                this.addTick(tick, player.frame);
            }
        }

        const start = firstTick / TICKS_PER_SECOND;
        const end = (lastTick + 1) / TICKS_PER_SECOND;
        return {
            name,
            firstTick,
            lastTick,
            still: still.write(),
            movers: movers.write(out),
            camera: this.camera.length > 0 ? out.floats(this.camera) : null,
            sky: recording.skyColor.at(start) ?? recording.skyColor.values[0] ?? 0,
            viewHeight: recording.cameraAt(start)?.viewportHeight || DEFAULT_VIEW_HEIGHT,
            screenOverlays: this.screenOverlays.overlays,
            soundtrack: this.soundtrack.write(),
            events: recording.events
                .filter(({ t }) => t >= start && t < end)
                .map(({ t, text }) => ({ tick: Math.round(t * TICKS_PER_SECOND), text })),
            map: this.parts.map ? writeMap(this.context, locs) : null,
        };
    }

    private addTick(tick: number, frame: ReplayFrame): void {
        this.actors.addActors(tick, frame);
        this.graphics.addTileGraphics(tick, frame);
        this.graphics.addProjectiles(tick, frame);
        this.addGroundItems(tick, frame);
        this.overheads.addBossBar(this.screenOverlays, tick, frame.time);
        this.dialogues.addTo(this.screenOverlays, tick);
        this.addCamera(tick, frame.time);
        this.soundtrack.addTick(tick, frame);
    }

    private addGroundItems(tick: number, { groundItems }: ReplayFrame): void {
        const { area, cache, map, still } = this.context;
        for (const { itemId, quantity, x, y, plane, start } of groundItems) {
            const key = `item:${x},${y},${plane},${itemId},${start}`;
            still.show(key, tick, tick + 1, () => {
                const [centerX, centerY] = [x + 0.5, y + 0.5];
                const height = map.groundHeight(centerX, centerY, plane);
                return {
                    name: named(cache.objTypes.load(itemId).name, "Item", itemId),
                    collection: "Ground items",
                    model: cache.objModels.getModel(itemId, quantity),
                    location: [centerX - area.baseX, centerY - area.baseY, height],
                };
            });
        }
    }

    private addCamera(tick: number, time: number): void {
        const { area, recording } = this.context;
        const view = recording.cameraAt(time);
        if (view) {
            this.camera.push(
                tick,
                view.x - area.baseX,
                view.y - area.baseY,
                view.height / UNITS_PER_TILE,
                Math.PI / 2 - view.pitch * RADIANS_PER_UNIT,
                view.yaw * RADIANS_PER_UNIT,
                view.scale / view.viewportHeight,
            );
        }
    }
}
