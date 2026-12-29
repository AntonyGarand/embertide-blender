// Makes scenarios in Blender and checks how they go. Build the add-on first:
//   npm run test:stage -- [<check>...] [--cache <directory>] [--blender <program>] [--save <directory>] [--recording <file.e4d>]
import fs from "fs";
import os from "os";
import path from "path";
import { parseArgs } from "util";

import { run } from "./run.mjs";

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        cache: {
            type: "string",
            default: path.join(os.homedir(), ".runelite/jagexcache/oldschool/LIVE"),
        },
        blender: { type: "string", default: process.env.BLENDER ?? "blender" },
        // Keeps the scenes as .blend files.
        save: { type: "string", default: "" },
        // To check that characters can be added to one.
        recording: { type: "string", default: "" },
    },
});
const CHECKS = ["walking", "fighting", "acting", "pieces", "changes", "using", "models"];
if (values.recording) {
    CHECKS.push("recording");
}
const chosen = positionals.length > 0 ? positionals : CHECKS;

const results = await Promise.all(
    chosen.map(async (check) => {
        // Each has its own settings, as they would write over each other's.
        const settings = fs.mkdtempSync(path.join(os.tmpdir(), "osrs-blender-stage-"));
        try {
            const output = await run(
                values.blender,
                [
                    ...["--background", "--factory-startup"],
                    ...["--python", "tests/blender/check_stage.py", "--", process.cwd()],
                    ...[values.cache, check, values.save && path.resolve(values.save)],
                    values.recording && path.resolve(values.recording),
                ],
                { BLENDER_USER_RESOURCES: settings },
            );
            const passed = output.includes("STAGE PASSED");
            console.log(`== ${check}: ${passed ? "passed" : `FAILED\n${output}`}`);
            return passed;
        } finally {
            fs.rmSync(settings, { recursive: true, force: true });
        }
    }),
);
process.exitCode = results.every(Boolean) ? 0 : 1;
