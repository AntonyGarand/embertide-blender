import { parseArgs } from "util";

import { exportRecording } from "./exportRecording";

const USAGE = `Usage: node exporter.mjs <recording.e4d> --cache <directory> --output <path> [--area <number>]

Writes <path>.json and <path>.bin, which the Blender add-on builds a scene from.`;

// The readers log what they come across; only the result belongs on stdout.
console.log = console.info = console.warn = () => {};

try {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            cache: { type: "string" },
            output: { type: "string" },
            area: { type: "string" },
        },
    });
    if (positionals.length !== 1 || !values.cache || !values.output) {
        throw new Error(USAGE);
    }
    const scene = await exportRecording({
        recording: positionals[0],
        cache: values.cache,
        output: values.output,
        area: values.area === undefined ? undefined : Number(values.area),
    });
    const count = (list: unknown[], noun: string) =>
        `${list.length} ${noun}${list.length === 1 ? "" : "s"}`;
    process.stdout.write(
        `Exported ${count(scene.areas, "area")}, ${scene.meshes.length} meshes, ${count(scene.rigs, "rig")}\n`,
    );
} catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : e}\n`);
    process.exitCode = 1;
}
