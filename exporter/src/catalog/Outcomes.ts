import type { LocType } from "../../vendor/rs/config/loctype/LocType";

/** In place of an object: it is gone. */
export const GONE = -1;

const OPEN = /^open/i;
const CLOSE = /^(close|shut)/i;
const CHOP = /^(chop|cut) down/i;
const MINE = /^mine/i;
const PICK = /^pick(?!.?(lock|pocket))/i;
/** What still stands there after something is picked from it. */
const KEEPS_STANDING = /tree|bush|vine|plant/i;

/** Stumps of trees without one that is called after them, by what players call the tree. */
const STUMPS: readonly (readonly [tree: RegExp, stump: number])[] = [
    [/^oak/i, 1356],
    [/^willow/i, 9471],
    [/^maple/i, 9712],
    [/^yew/i, 9714],
    [/^magic/i, 9713],
    [/^teak/i, 9037],
    [/^mahogany/i, 9035],
    [/^dead/i, 1347],
    [/^evergreen/i, 1355],
    [/tree/i, 1342],
];
/** Rocks without ore, which look the same as those with it but for their colours. */
const EMPTY_ROCKS = [11390, 11391];
const EMPTY_AMETHYST = 11393;
/** Of these there is no end. */
const ENDLESS = /essence/i;

/**
 * What objects of the map turn into when someone uses them. Only the game's servers know
 * that for sure, but it can be told from what its makers call them: "poordoor" is closed,
 * and "poordooropen" is not.
 */
export class Outcomes {
    private readonly byName = new Map<string, LocType>();
    /** Closed ones, by the ID of what they are when they are open. */
    private readonly closed = new Map<number, number>();

    constructor(
        types: LocType[],
        private readonly names: string[],
    ) {
        for (const type of types) {
            const name = names[type.id];
            if (name && !this.byName.has(name)) {
                this.byName.set(name, type);
            }
        }
        for (const type of types) {
            const open = hasAction(type, OPEN) ? this.openOf(type) : undefined;
            if (open !== undefined && !this.closed.has(open)) {
                this.closed.set(open, type.id);
            }
        }
    }

    /** ID of what is there after an action: the same one if nothing changes, or `GONE`. */
    of(type: LocType, action: string): number {
        if (OPEN.test(action)) {
            return this.openOf(type) ?? type.id;
        }
        if (CLOSE.test(action)) {
            return this.closed.get(type.id) ?? type.id;
        }
        if (CHOP.test(action)) {
            return this.stumpOf(type) ?? type.id;
        }
        if (MINE.test(action)) {
            return this.emptyRockOf(type) ?? type.id;
        }
        return PICK.test(action) && !KEEPS_STANDING.test(type.name) ? GONE : type.id;
    }

    private openOf(type: LocType): number | undefined {
        const name = this.names[type.id] ?? "";
        const candidates = [
            name.replace(/closed|shut/, "open"),
            name.replace(/_?closed/, ""),
            ...withWord(name, "open"),
        ].flatMap((candidate) => this.byName.get(candidate) ?? []);
        const fitting = candidates.filter(
            (other) => other.id !== type.id && isAsBig(other, type) && !hasAction(other, OPEN),
        );
        return (fitting.find((other) => hasAction(other, CLOSE)) ?? fitting[0])?.id;
    }

    private stumpOf(type: LocType): number | undefined {
        const own = withWord(this.names[type.id] ?? "", "stump")
            .map((name) => this.byName.get(name))
            .find((stump) => stump && isAsBig(stump, type));
        return own?.id ?? STUMPS.find(([tree]) => tree.test(type.name))?.[1];
    }

    private emptyRockOf(type: LocType): number | undefined {
        if (ENDLESS.test(type.name)) {
            return undefined;
        }
        if (/^amethyst/i.test(type.name)) {
            return EMPTY_AMETHYST;
        }
        const look = modelsOf(type);
        return EMPTY_ROCKS.find((id) => {
            const empty = this.byName.get(this.names[id] ?? "");
            return empty && look !== "" && modelsOf(empty) === look;
        });
    }
}

/** A name with another word at any place in it, as its makers aren't consistent about that. */
function withWord(name: string, word: string): string[] {
    // Halves often end in an l or r.
    const last = name.length - 1;
    const ends = [name.length, 0, last, ...[...name.matchAll(/_/g)].map(({ index }) => index)];
    return ends.flatMap((end) => {
        const [before, after] = [name.slice(0, end), name.slice(end)];
        const rest = after.replace(/^_/, "");
        return [`${before}_${word}${after}`, `${before}${word}${after}`].concat(
            end === 0 ? `${word}_${name}` : after ? `${before}_${word}${rest}` : [],
        );
    });
}

const hasAction = ({ actions }: LocType, action: RegExp) =>
    actions.some((name) => name && action.test(name));

const isAsBig = (a: LocType, b: LocType) => a.sizeX === b.sizeX && a.sizeY === b.sizeY;

const modelsOf = ({ models }: LocType) => (models ?? []).join();
