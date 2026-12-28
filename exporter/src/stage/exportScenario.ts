import fs from "fs";

import { LocLoadType } from "../../vendor/rs/scene/SceneBuilder";
import { AreaExporter } from "../AreaExporter";
import { AreaMap } from "../AreaMap";
import { Library } from "../Library";
import { colorsOf } from "../MeshStore";
import { loadInternalNames } from "../catalog/names";
import { createContext } from "../createContext";
import type { SceneFile } from "../exportRecording";
import { openGameCache } from "../gameCache";
import { UNITS_PER_TILE } from "../units";
import type { Absence } from "./Performance";
import { Simulation, type StepResult } from "./Simulation";
import { Stage, areaOf } from "./Stage";
import { Terrain } from "./Terrain";
import { Wardrobe } from "./Wardrobe";
import { isDoor } from "./doors";
import type { MapLoc } from "../AreaMap";
import type { MapChange, Scenario, Step } from "./scenario";
import { sceneryOf } from "./sceneryOf";

/** How a scenario went, for whoever makes it. */
export interface ScenarioReport {
    steps: StepResult[];
    messages: string[];
    characters: Record<string, CharacterReport>;
    /** What of the map was gone, and when. */
    absences: Absence[];
}

interface CharacterReport {
    /** Corner of the tile they are on after each game tick: x, y and plane. */
    route: [x: number, y: number, plane: number][];
    /** Colours of their model, in the game's numbers. */
    colors: number[];
}

export interface ScenarioFile extends SceneFile {
    scenario: ScenarioReport;
}

/** Longer lists of colours are of no use to anyone. */
const MAX_COLORS = 24;

/** Plays a scenario, and writes everything that moves in it. The map isn't. */
export async function exportScenario(
    file: string,
    directory: string,
    output: string,
): Promise<ScenarioFile> {
    const scenario: Scenario = JSON.parse(fs.readFileSync(file, "utf8"));
    const { map: stageMap, characters, music } = scenario;
    const cache = openGameCache(directory);
    const library = new Library(cache, output);
    const stage = new Stage(stageMap);
    const wardrobe = new Wardrobe(cache);
    const buildMap = (changes: MapChange[]) =>
        new AreaMap(
            cache,
            areaOf(stageMap, 1),
            sceneryOf(stageMap, changes),
            LocLoadType.NO_MODELS,
        );
    const map = buildMap([]);
    const hasDoors = scenario.steps.some((step) => objectsOf(step).some(isDoor));
    const names = hasDoors ? (await loadInternalNames()).scenery : [];

    const { clientTicks, steps, routes, absences, messages } = new Simulation(scenario, {
        cache,
        stage,
        wardrobe,
        timing: (seqId) => library.rigs.timing(seqId),
        terrain: (changes) =>
            Terrain.of(changes.length > 0 ? buildMap(changes) : map, areaOf(stageMap, 1)),
        height: ({ x, y, plane }) => map.groundHeight(x + 0.5, y + 0.5, plane) * UNITS_PER_TILE,
        sceneryName: (id) => names[id] ?? "",
    }).run();
    stage.finish(clientTicks);

    const context = {
        ...createContext(cache, library, stage.recording),
        colors: new Map(characters.map(({ id, colors }) => [id, new Map(colors)])),
        showsEveryone: true,
        drawnLocs: new Set(scenario.steps.flatMap(objectsOf).map((loc) => loc.join())),
        dialogues: stage.dialogues,
    };
    const parts = { map: false, events: true, music };
    const exporter = new AreaExporter(context, areaOf(stageMap, clientTicks), map, parts);
    const area = exporter.export("Scenario");
    const reports = characters.map(({ id, look }): [string, CharacterReport] => {
        const model = wardrobe.sourceOf(look)?.build();
        return [
            id,
            {
                route: (routes.get(id) ?? []).map(({ x, y, plane }) => [x, y, plane]),
                colors: model ? colorsOf(model).slice(0, MAX_COLORS) : [],
            },
        ];
    });
    return library.save({
        title: "Scenario",
        truncated: false,
        areas: [area],
        scenario: { steps, messages, characters: Object.fromEntries(reports), absences },
    });
}

/** Objects of the map that a step is about, which are in Blender already. */
function objectsOf(step: Step): MapLoc[] {
    if (step.kind === "use") {
        return step.objects.map(({ loc }) => loc);
    }
    return step.kind === "scenery" && step.before ? [step.before] : [];
}
