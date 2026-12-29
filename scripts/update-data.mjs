// Downloads what isn't in the game's files on disk: names, and where music plays and NPCs are.
//   node scripts/update-data.mjs [names] [musicAreas] [spawns] [--parsed-osrs <directory>]
import fs from "fs";
import path from "path";
import { parseArgs } from "util";

import { listSpawns } from "./spawns.mjs";

const DIRECTORY = "exporter/data";
const NAMES_URL = "https://assets.osrs.cloud/gamevals";
const NAME_KINDS = {
    npc: "npcs",
    scenery: "objects",
    effect: "spotanims",
    animation: "animations",
    interface: "interfaces",
    sprite: "sprites",
    sound: "sfx",
    music: "midi",
    jingle: "jingle",
};
const WIKI_API = "https://oldschool.runescape.wiki/api.php";
/** What the wiki's pages say, put in lists every day. */
const PARSED_WIKI = "https://raw.githubusercontent.com/Flipping-Utilities/parsed-osrs/main";
const PAGES_PER_QUERY = 50;
const WAIT_MS = 1000;

async function fetchJson(url) {
    const response = await fetch(url, {
        headers: { "User-Agent": "osrs-blender-toolkit data script" },
    });
    const json = await response.json();
    if (!response.ok || json.error) {
        throw new Error(`${url}: ${json.error ?? response.status}`);
    }
    return json;
}

/** Runs a query of https://meta.weirdgloop.org/w/Extension:Bucket. */
async function queryWiki(query) {
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    const params = new URLSearchParams({ action: "bucket", format: "json", query });
    return (await fetchJson(`${WIKI_API}?${params}`)).bucket;
}

/** Outer edges of the areas on a map, as x and y in turns. */
function polygonsOf({ is_historic, features }) {
    if (is_historic !== undefined || !features) {
        return [];
    }
    return JSON.parse(features).flatMap(({ geometry }) => {
        const { type, coordinates } = geometry ?? {};
        const shapes = { Polygon: [coordinates], MultiPolygon: coordinates }[type] ?? [];
        return shapes.map(([edge]) => edge.flat());
    });
}

/** The areas and which tracks play there: several take turns. */
async function fetchMusicAreas() {
    const pages = await queryWiki(
        "bucket('music').select('page_name','title','is_event','is_jingle').limit(5000).run()",
    );
    // Holiday events only play their music while they last.
    const tracks = pages.filter((page) => (page.is_event ?? page.is_jingle) === undefined);
    const titles = new Map(tracks.map(({ page_name, title }) => [page_name, title]));
    const quoted = [...titles.keys()].map(
        (page) => `{'page_name','${page.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'}`,
    );
    const areas = new Map();
    for (let i = 0; i < quoted.length; i += PAGES_PER_QUERY) {
        const filter = quoted.slice(i, i + PAGES_PER_QUERY).join();
        const maps = await queryWiki(
            "bucket('map').select('page_name','is_historic','features')" +
                `.where(bucket.Or(${filter})).limit(5000).run()`,
        );
        for (const map of maps) {
            for (const polygon of polygonsOf(map)) {
                const key = polygon.join();
                const area = areas.get(key) ?? { tracks: [], polygon };
                area.tracks.push(titles.get(map.page_name));
                areas.set(key, area);
            }
        }
    }
    return [...areas.values()].map(({ tracks, polygon }) => ({
        tracks: [...new Set(tracks)].sort(),
        polygon,
    }));
}

/** From a copy of parsed-osrs if there is one, which spares a big download. */
async function fetchSpawns(copy) {
    const files = ["monsters/all-monsters", "npcs/all-npcs", "templates/map"];
    const lists = files.map((file) =>
        copy
            ? JSON.parse(fs.readFileSync(path.join(copy, "data", `${file}.json`), "utf8"))
            : fetchJson(`${PARSED_WIKI}/data/${file}.json`),
    );
    return listSpawns(...(await Promise.all(lists)));
}

function write(name, content) {
    const file = `${DIRECTORY}/${name}.json`;
    fs.writeFileSync(file, JSON.stringify(content) + "\n");
    console.log(`${file}: ${Math.round(fs.statSync(file).size / 1024)} KB`);
}

/** Names by id; empty where there is none. */
async function fetchNamesOf(kind) {
    const names = await fetchJson(`${NAMES_URL}/${kind}`);
    const count = Math.max(...Object.keys(names).map(Number)) + 1;
    return Array.from({ length: count }, (_, id) => names[id] ?? "");
}

/** Names of the components of each interface, by the numbers of both. */
async function fetchComponentNames() {
    const names = [];
    for (const [id, name] of Object.entries(await fetchJson(`${NAMES_URL}/components`))) {
        const [group, component] = id.split(":").map(Number);
        (names[group] ??= [])[component] = name;
    }
    return Array.from(names, (group) => Array.from(group ?? [], (name) => name ?? ""));
}

async function fetchNames() {
    const names = Object.entries(NAME_KINDS).map(async ([kind, path]) => [
        kind,
        await fetchNamesOf(path),
    ]);
    return {
        ...Object.fromEntries(await Promise.all(names)),
        component: await fetchComponentNames(),
    };
}

const FILES = { names: fetchNames, musicAreas: fetchMusicAreas, spawns: fetchSpawns };

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { "parsed-osrs": { type: "string" } },
});
for (const name of positionals.length > 0 ? positionals : Object.keys(FILES)) {
    if (!FILES[name]) {
        throw new Error(`There is no ${name}, only ${Object.keys(FILES).join(", ")}`);
    }
    write(name, await FILES[name](values["parsed-osrs"]));
}
