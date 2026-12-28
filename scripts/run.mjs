import { spawn } from "child_process";

/** Runs a program, and returns all that it printed. */
export function run(command, args, environment = {}) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env, ...environment };
        const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env });
        let output = "";
        child.stdout.on("data", (data) => (output += data));
        child.stderr.on("data", (data) => (output += data));
        child.on("error", reject);
        child.on("close", () => resolve(output));
    });
}
