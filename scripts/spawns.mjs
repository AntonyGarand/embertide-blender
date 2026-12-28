// Where NPCs are, from what the wiki says about each of them.

const DEADMAN = /deadman/i;
const FLOORS = 4;

const numbersIn = (text) => (String(text ?? "").match(/\d+/g) ?? []).map(Number);

/**
 * Rows of an NPC's ID followed by x, y and plane of each place it is at. `monsters`, `npcs`
 * and `templates`, which are the maps on its pages, are the lists of parsed-osrs.
 */
export function listSpawns(monsters, npcs, templates) {
    const spawns = new Map();
    const taken = new Set();
    const add = (id, name, x, y, plane) => {
        const key = [name, x, y, plane].join();
        if (!taken.has(key)) {
            taken.add(key);
            spawns.set(id, [...(spawns.get(id) ?? []), x, y, plane]);
        }
    };

    const placed = monsters.filter(({ locations }) => locations?.length > 0);
    const byName = Map.groupBy(placed, ({ name }) => name);
    for (const [name, variants] of byName) {
        // Every variant of a monster comes with the places of all of them.
        for (const place of variants[0].locations) {
            const { location, levels, plane, coordinates } = place;
            if (DEADMAN.test(`${place.name} ${location}`) || !coordinates) {
                continue;
            }
            const there = numbersIn(levels);
            const fitting = variants.filter(({ combatLevel }) => there.includes(combatLevel));
            const candidates = fitting.length > 0 ? fitting : variants;
            for (const { x, y } of coordinates) {
                add(candidates[(x * 7 + y * 13) % candidates.length].id, name, x, y, plane ?? 0);
            }
        }
    }

    const maps = readMaps(templates);
    const monsterIds = new Set(placed.map(({ id }) => id));
    for (const { id, name, historical, position } of npcs) {
        if (historical || monsterIds.has(id)) {
            continue;
        }
        const shown = maps.get(name) ?? [];
        if (position) {
            const isThere = ({ x, y }) => x === position.x && y === position.y;
            const plane = shown.find(({ points }) => points.some(isThere))?.plane ?? 0;
            add(id, name, position.x, position.y, plane);
        } else if (shown.length > 0) {
            // Others are often of the same place, or of where someone was before.
            const [{ isArea, points, plane }] = shown;
            for (const { x, y } of isArea ? [middleOf(points)] : points) {
                add(id, name, x, y, plane);
            }
        }
    }
    return [...spawns].sort(([a], [b]) => a - b).map(([id, places]) => [id, ...places]);
}

/** What the maps on the wiki's pages show, by name. */
function readMaps(maps) {
    const read = maps.flatMap(({ name, x, y, mtype, plane = 0, list = [] }) => {
        const text = [`${x},${y}`, ...list].join(" ");
        const points = [...text.matchAll(/(\d+),\s*(?:y:)?(\d+)/g)].map(([, x, y]) => ({
            x: Number(x),
            y: Number(y),
        }));
        const isRead = name && points.length > 0 && plane >= 0 && plane < FLOORS;
        return isRead ? [{ name, points, plane: Number(plane), isArea: mtype === "polygon" }] : [];
    });
    return Map.groupBy(read, ({ name }) => name);
}

function middleOf(points) {
    const mean = (numbers) => Math.round(numbers.reduce((a, b) => a + b) / numbers.length);
    return { x: mean(points.map(({ x }) => x)), y: mean(points.map(({ y }) => y)) };
}
