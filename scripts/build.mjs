// Bundles the exporter into the add-on, and the add-on into a zip Blender installs.
import AdmZip from "adm-zip";
import { build } from "esbuild";
import fs from "fs";
import path from "path";

const ADDON = "addon";
const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const manifest = fs.readFileSync(`${ADDON}/blender_manifest.toml`, "utf8");
if (!manifest.includes(`\nversion = "${version}"`)) {
    throw new Error(`blender_manifest.toml should have version ${version}, like package.json`);
}

await build({
    entryPoints: ["exporter/src/cli.ts"],
    outfile: `${ADDON}/exporter.mjs`,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    minify: true,
    legalComments: "eof",
    external: ["*?url"],
    // Some dependencies are CommonJS.
    banner: {
        js: 'import { createRequire } from "module"; const require = createRequire(import.meta.url);',
    },
});

const zip = new AdmZip();
for (const name of fs.readdirSync(ADDON, { recursive: true })) {
    if (/\.(py|toml|mjs)$/.test(name)) {
        const { dir } = path.parse(name);
        zip.addLocalFile(path.join(ADDON, name), dir.replaceAll(path.sep, "/"));
    }
}
zip.addLocalFile("LICENSE");
zip.addLocalFile("exporter/vendor/LICENSE", undefined, "LICENSE-rs-map-viewer");
zip.addLocalFile("exporter/vendor/LICENSE-xrsps");
zip.addLocalFile("exporter/data/README.md", undefined, "LICENSE-data.md");
fs.mkdirSync("dist", { recursive: true });
const target = `dist/osrs_blender_toolkit-${version}.zip`;
zip.writeZip(target);
console.log(`Built ${target}`);
