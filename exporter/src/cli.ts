import { parseArgs } from "util";

import { exportRecording, openRecording } from "./exportRecording";
import { listAreas } from "./listAreas";

const USAGE = `Usage: node exporter.mjs <recording.e4d> --cache <directory> --output <path> [--area <number>]
       node exporter.mjs <recording.e4d> --list

Writes <path>.json and <path>.bin, which the Blender add-on builds a scene from.
With --list it only prints the areas of the recording, as JSON.`;

// The readers log what they come across; only the result belongs on stdout.
console.log = console.info = console.warn = () => {};

try {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            cache: { type: "string" },
            output: { type: "string" },
            area: { type: "string" },
            list: { type: "boolean" },
        },
    });
    if (positionals.length !== 1) {
        throw new Error(USAGE);
    }
    if (values.list) {
        process.stdout.write(JSON.stringify(listAreas(await openRecording(positionals[0]))));
    } else {
        await writeScene(positionals[0], values);
    }
} catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : e}\n`);
    process.exitCode = 1;
}

async function writeScene(
    recording: string,
    { cache, output, area }: { cache?: string; output?: string; area?: string },
): Promise<void> {
    if (!cache || !output) {
        throw new Error(USAGE);
    }
    const scene = await exportRecording({
        recording,
        cache,
        output,
        area: area === undefined ? undefined : Number(area),
    });
    const count = (list: unknown[], noun: string) =>
        `${list.length} ${noun}${list.length === 1 ? "" : "s"}`;
    process.stdout.write(
        `Exported ${count(scene.areas, "area")}, ${scene.meshes.length} meshes, ${count(scene.rigs, "rig")}\n`,
    );
}
