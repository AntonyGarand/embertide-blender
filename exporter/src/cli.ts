import { parseArgs } from "util";

import { ASSET_KINDS, type AssetKind, exportAsset } from "./catalog/exportAsset";
import { writeCatalog } from "./catalog/writeCatalog";
import { exportRecording, openRecording } from "./exportRecording";
import { openGameCache } from "./gameCache";
import { listAreas } from "./listAreas";

const USAGE = `Usage: node exporter.mjs <command> <options>

  recording <file.e4d> --cache <directory> --output <path> [--area <number>]
      Writes what the Blender add-on builds scenes from: <path>.json, <path>.bin and
      <path>.sounds.
  areas <file.e4d>
      Prints the areas of a recording, as JSON.
  asset <kind> <id> --cache <directory> --output <path> [--animations <id>,<id>...]
      Writes one thing from the game's files, in the same way. The kinds are
      ${ASSET_KINDS.join(", ")}.
  catalog --cache <directory> --output <file.json>
      Writes a list of everything that asset can write.`;

interface Options {
    cache?: string;
    output?: string;
    area?: string;
    animations?: string;
}

// The readers log what they come across; only the result belongs on stdout.
console.log = console.info = console.warn = () => {};

try {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            cache: { type: "string" },
            output: { type: "string" },
            area: { type: "string" },
            animations: { type: "string" },
        },
    });
    process.stdout.write(await run(positionals, values));
} catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : e}\n`);
    process.exitCode = 1;
}

/** Returns what to print. */
async function run(
    [command, subject, id]: string[],
    { cache, output, area, animations }: Options,
): Promise<string> {
    if (command === "areas" && subject) {
        return JSON.stringify(listAreas(await openRecording(subject)));
    }
    if (!cache || !output) {
        throw new Error(USAGE);
    }
    if (command === "recording" && subject) {
        const { areas, meshes, rigs, sounds } = await exportRecording({
            recording: subject,
            cache,
            output,
            area: area === undefined ? undefined : Number(area),
        });
        return `Exported areas: ${areas.length}, meshes: ${meshes.length}, rigs: ${rigs.length}, sounds: ${sounds.length}\n`;
    }
    if (command === "asset" && isAssetKind(subject) && id) {
        const seqIds = animations ? animations.split(",").map(Number) : [];
        await exportAsset({ kind: subject, id: Number(id), seqIds, cache, output });
        return `Exported ${subject} ${id}\n`;
    }
    if (command === "catalog") {
        await writeCatalog(openGameCache(cache), output);
        return `Wrote ${output}\n`;
    }
    throw new Error(USAGE);
}

function isAssetKind(kind: string | undefined): kind is AssetKind {
    return (ASSET_KINDS as readonly (string | undefined)[]).includes(kind);
}
