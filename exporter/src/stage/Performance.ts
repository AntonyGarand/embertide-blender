import type { MapLoc } from "../AreaMap";
import type { SeqTiming } from "../SeqTiming";
import type { GameCache } from "../gameCache";
import { CLIENT_TICKS_PER_GAME_TICK } from "../units";
import type { Performer, StepTimes } from "./Performer";
import type { Stage } from "./Stage";
import type { Terrain } from "./Terrain";
import type { Wardrobe } from "./Wardrobe";
import type { MapChange, Tile } from "./scenario";
import type { OwnGraphic } from "./spells";

const TICK = CLIENT_TICKS_PER_GAME_TICK;
export const NOTHING = -1;

export interface World {
    cache: GameCache;
    stage: Stage;
    wardrobe: Wardrobe;
    timing(seqId: number): SeqTiming | undefined;
    /** Where one can walk, given what of the map changed so far. */
    terrain(changes: MapChange[]): Terrain;
    height(tile: Tile): number;
    /** What the game's makers call an object of the map; empty if that isn't known. */
    sceneryName(id: number): string;
}

interface Event {
    clientTick: number;
    happen: () => void;
}

/** What to play: a whole animation once, unless more is asked for. */
interface PlayOptions {
    clientTicks?: number;
    /** Tick of the animation that it starts at. */
    from?: number;
    isFrozen?: boolean;
}

/** When something of the map was gone: from a client tick until another, or for good. */
export interface Absence {
    loc: MapLoc;
    spans: [start: number, end: number | null][];
}

/** Everyone in a scenario and the map they are on, with what any of them can do at a time. */
export class Performance {
    readonly performers = new Map<string, Performer>();
    /** What didn't go as it was asked. */
    readonly messages = new Set<string>();
    /** Client ticks since the start. */
    now = 0;
    terrain: Terrain;
    private readonly changes: MapChange[] = [];
    private readonly absences = new Map<string, Absence>();
    private events: Event[] = [];

    constructor(
        readonly world: World,
        /** Gives numbers from 0 to 1. */
        readonly random: () => number,
    ) {
        this.terrain = world.terrain([]);
    }

    warn(message: string): void {
        this.messages.add(message);
    }

    /** Does something later on, but before anything else in that client tick. */
    at(clientTick: number, happen: () => void): void {
        this.events.push({ clientTick, happen });
    }

    /** Does what is due. */
    happen(): void {
        const due = this.events.filter(({ clientTick }) => clientTick <= this.now);
        this.events = this.events.filter(({ clientTick }) => clientTick > this.now);
        due.forEach(({ happen }) => happen());
    }

    get lastEvent(): number {
        return Math.max(0, ...this.events.map(({ clientTick }) => clientTick));
    }

    // --- What someone does ---------------------------------------------------------------

    /** Drops what someone was doing for something else. */
    interrupt(performer: Performer): void {
        const { client, errand, fight } = performer;
        for (const times of [errand?.times, fight?.times]) {
            if (times) {
                times.end = Math.min(times.end ?? Infinity, this.now);
            }
        }
        if (errand?.kind === "glide") {
            performer.tile = performer.lastTile = client.tileOn(performer.tile.plane);
            client.stopGliding(performer.tile);
        }
        if (errand?.kind === "work" || client.action?.isFrozen) {
            client.action = undefined;
        }
        performer.errand = undefined;
        performer.fight = undefined;
        performer.roaming = undefined;
        client.target = undefined;
    }

    /**
     * Plays an animation with its sounds, unless one that matters more is playing. Returns
     * how many client ticks it takes.
     */
    play(performer: Performer, seqId: number, options: PlayOptions = {}): number | undefined {
        const { from = 0, isFrozen = false } = options;
        const timing = this.world.timing(seqId);
        const length = options.clientTicks ?? (timing ? timing.playLength() - from : 0);
        if (!timing || !performer.client.animate({ timing, length, from, isFrozen })) {
            return undefined;
        }
        if (isFrozen) {
            return length;
        }
        const pass = timing.length - timing.loopStart;
        for (const [frame, sounds] of timing.seqType.frameSounds ?? []) {
            const start = timing.starts[frame] ?? 0;
            const isRepeated = start >= timing.loopStart;
            const last = isRepeated ? length : Math.min(length, timing.length - from);
            for (let tick = start - from; tick < last; tick += pass) {
                for (const { id, location } of tick >= 0 ? sounds : []) {
                    this.playSound(performer, id, location, this.now + tick);
                }
            }
        }
        return length;
    }

    /** From where someone is, up to some tiles away; or everywhere if that is 0. */
    playSound({ tile }: Performer, id: number, range: number, clientTick = this.now): void {
        if (id !== NOTHING) {
            const from = range > 0 ? { tile, range } : undefined;
            this.world.stage.playSound(id, clientTick, from);
        }
    }

    /** On someone, or on a tile. Returns when it is over. */
    showEffect(performer: Performer, { effect, height }: OwnGraphic, tile?: Tile | null): number {
        const { cache, stage } = this.world;
        const type = cache.spotAnimTypes.load(effect);
        const length = this.world.timing(type?.sequenceId ?? NOTHING)?.playLength() ?? TICK;
        const end = this.now + length + 1;
        if (tile) {
            stage.addTileEffect(effect, tile, this.world.height(tile) + height, this.now, end);
        } else {
            // The same one starts over; others go on next to it.
            const others = performer.effects.filter(({ id }) => id !== effect);
            performer.effects = [...others, { id: effect, height, start: this.now, end }];
        }
        return end;
    }

    shoot(
        from: Performer,
        to: Performer,
        effect: number,
        flight: { startHeight: number; endHeight: number; slope: number; startOffset: number },
        start: number,
        end: number,
    ): void {
        const { startHeight, endHeight, slope, startOffset } = flight;
        const anchorOf = ({ recorded, tile, body }: Performer) => ({
            actor: recorded.id,
            x: tile.x + body.size / 2,
            y: tile.y + body.size / 2,
            plane: tile.plane,
        });
        this.world.stage.addProjectile(
            {
                spotAnimId: effect,
                from: anchorOf(from),
                to: anchorOf(to),
                ...{ startHeight, endHeight, slope, startOffset },
            },
            start,
            end,
        );
    }

    vanish(performer: Performer): void {
        performer.isShown = false;
        this.world.stage.hide(performer.recorded, this.now);
    }

    /** Someone who stays where they are until a step is done. */
    keepBusy(performer: Performer, { end }: StepTimes): void {
        performer.busyUntil = Math.max(performer.busyUntil, end ?? 0);
    }

    // --- The map -------------------------------------------------------------------------

    changeMap(change: MapChange): void {
        const { stage, terrain } = this.world;
        const { before, after } = change;
        if (before) {
            stage.changeLoc(before, this.now, false);
            this.absenceOf(before).spans.push([this.now, null]);
        }
        if (after) {
            stage.changeLoc(after, this.now, true);
            const last = this.absences.get(after.join())?.spans.at(-1);
            if (last) {
                last[1] ??= this.now;
            }
        }
        this.changes.push(change);
        this.terrain = terrain(this.changes);
    }

    /** What of the map was gone, and when. */
    get allAbsences(): Absence[] {
        return [...this.absences.values()];
    }

    private absenceOf(loc: MapLoc): Absence {
        const key = loc.join();
        let absence = this.absences.get(key);
        if (!absence) {
            this.absences.set(key, (absence = { loc, spans: [] }));
        }
        return absence;
    }
}
