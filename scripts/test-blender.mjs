// Imports recordings in Blender and compares every pose with the game's own code:
//   npm run test:blender -- <recording.e4d>... [--cache <directory>] [--blender <program>] [--save <directory>]
import { build } from "esbuild";
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { parseArgs } from "util";

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        cache: {
            type: "string",
            default: path.join(os.homedir(), ".runelite/jagexcache/oldschool/LIVE"),
        },
        blender: { type: "string", default: process.env.BLENDER ?? "blender" },
        // Keeps the scenes as .blend files.
        save: { type: "string" },
    },
});
if (positionals.length === 0) {
    console.error("Give at least one recording.");
    process.exit(1);
}

function run(command, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        child.stdout.on("data", (data) => (output += data));
        child.stderr.on("data", (data) => (output += data));
        child.on("error", reject);
        child.on("close", () => resolve(output));
    });
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "embertide-test-"));
try {
    const script = path.join(directory, "groundTruth.mjs");
    await build({
        entryPoints: ["tests/blender/groundTruth.ts"],
        outfile: script,
        bundle: true,
        platform: "node",
        format: "esm",
        external: ["*?url"],
        banner: {
            js: 'import { createRequire } from "module"; const require = createRequire(import.meta.url);',
        },
    });
    const results = await Promise.all(
        positionals.map(async (recording) => {
            const name = path.parse(recording).name;
            const output = path.join(directory, name);
            const exported = await run(process.execPath, [script, recording, values.cache, output]);
            const blend = values.save ? path.resolve(values.save, `${name}.blend`) : "";
            const checked = await run(values.blender, [
                ...["--background", "--factory-startup", "--python"],
                ...["tests/blender/check_poses.py", "--", process.cwd(), output, blend],
            ]);
            const passed = checked.includes("ALL POSES MATCH");
            const report = checked
                .split("\n")
                .filter((line) => /^(CHECK|FAILED|ALL|\d+ failed)/.test(line));
            // Without a verdict it broke down, so everything it said matters.
            const finished = passed || checked.includes("FAILED");
            console.log([`== ${name}`, exported, ...(finished ? report : [checked])].join("\n"));
            return passed;
        }),
    );
    process.exitCode = results.every(Boolean) ? 0 : 1;
} finally {
    fs.rmSync(directory, { recursive: true, force: true });
}
