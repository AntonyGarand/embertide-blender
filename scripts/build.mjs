// Bundles the exporter into the add-on, and the add-on into a zip Blender installs.
import AdmZip from "adm-zip";
import { build } from "esbuild";
import fs from "fs";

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
for (const name of fs.readdirSync(ADDON)) {
    if (/\.(py|toml|mjs)$/.test(name)) {
        zip.addLocalFile(`${ADDON}/${name}`);
    }
}
zip.addLocalFile("LICENSE");
zip.addLocalFile("exporter/vendor/LICENSE", undefined, "LICENSE-rs-map-viewer");
zip.addLocalFile("exporter/vendor/LICENSE-xrsps");
zip.addLocalFile("exporter/data/README.md", undefined, "LICENSE-data.md");
fs.mkdirSync("dist", { recursive: true });
const target = `dist/embertide_blender-${version}.zip`;
zip.writeZip(target);
console.log(`Built ${target}`);
