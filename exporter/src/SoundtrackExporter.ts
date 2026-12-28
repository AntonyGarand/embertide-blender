import type { SoundPlay } from "../vendor/mapviewer/replay/Recording";
import type { ReplayFrame, VisibleActor } from "../vendor/mapviewer/replay/ReplayPlayer";
import { MusicPlan } from "./audio/MusicPlan";
import { musicAt } from "./audio/musicAreas";
import type { AreaContext } from "./context";
import { CLIENT_TICKS_PER_GAME_TICK, TICKS_PER_SECOND, firstTickAt } from "./units";

export interface SoundtrackData {
    effects: {
        sound: number;
        tick: number;
        /** From 0 to 1. */
        volume: number;
    }[];
    music: {
        sound: number;
        start: number;
        /** Tick after the last one. */
        end: number;
    }[];
}

/** The game changes the music as often as it moves players. */
const TICKS_PER_MUSIC_CHECK = CLIENT_TICKS_PER_GAME_TICK;
const NO_TRACK = -1;

/**
 * Exports what is heard. Recordings have the sound effects, but not the music, so that is
 * worked out from where the player is.
 */
export class SoundtrackExporter {
    private readonly effects: SoundtrackData["effects"] = [];
    private readonly plan: MusicPlan;
    private readonly pending: SoundPlay[];

    constructor(
        private readonly context: AreaContext,
        private readonly hasMusic: boolean,
    ) {
        const { area, cache, recording } = context;
        this.plan = new MusicPlan((id) => cache.music.lengthOf(id) * TICKS_PER_SECOND);
        this.pending = recording.sounds
            .filter(({ t }) => {
                const tick = firstTickAt(t);
                return tick >= area.firstTick && tick <= area.lastTick;
            })
            // The last one is up first.
            .sort((a, b) => b.t - a.t);
    }

    addTick(tick: number, { actors }: ReplayFrame): void {
        const player = actors.find(({ actor }) => actor.isLocal);
        while (this.pending.length > 0) {
            const next = this.pending[this.pending.length - 1];
            if (firstTickAt(next.t) > tick) {
                break;
            }
            this.pending.pop();
            this.addEffect(tick, next, player);
        }
        if (this.hasMusic && (tick - this.context.area.firstTick) % TICKS_PER_MUSIC_CHECK === 0) {
            this.plan.addTick(tick, player ? this.tracksAt(tick, player) : []);
        }
    }

    private addEffect(tick: number, { soundId, from }: SoundPlay, player?: VisibleActor): void {
        const volume = from && player ? volumeAt(from, player) : 1;
        const sound = volume > 0 ? this.context.sounds.effect(soundId) : -1;
        if (sound !== -1) {
            this.effects.push({ sound, tick, volume });
        }
    }

    private tracksAt(tick: number, { x, y, sample }: VisibleActor): number[][] {
        const { area, recording } = this.context;
        const { regions } = recording.scenes[area.scene];
        const region = regions.at(tick / TICKS_PER_SECOND) ?? regions.values[0];
        const tile = region?.realTile(Math.floor(x), Math.floor(y), sample.plane);
        const places = tile ? musicAt(tile.x, tile.y).map((names) => this.toIds(names)) : [];
        return places.filter((ids) => ids.length > 0);
    }

    /** In the order they take turns. */
    private toIds(names: string[]): number[] {
        const { music } = this.context.cache;
        return names
            .map((name) => music.idOf(name) ?? NO_TRACK)
            .filter((id) => music.lengthOf(id) > 0)
            .sort((a, b) => Number(music.isMain(b)) - Number(music.isMain(a)));
    }

    write(): SoundtrackData {
        const { area, cache, sounds } = this.context;
        const { cues } = this.plan;
        const music = cues.map(({ track, tick }, i) => {
            const over = tick + Math.ceil(cache.music.lengthOf(track) * TICKS_PER_SECOND);
            const end = Math.min(over, cues[i + 1]?.tick ?? area.lastTick + 1);
            const sound = sounds.track(track, (end - tick) / TICKS_PER_SECOND);
            return { sound, start: tick, end };
        });
        return { effects: this.effects, music };
    }
}

/** How loud something is that is heard up to some tiles away, as in the client. */
export function volumeAt(
    from: { x: number; y: number; range: number },
    { x, y }: { x: number; y: number },
): number {
    const { range } = from;
    // From the middle of the tile, on which it is as loud as next to it.
    const distance = Math.max(0, Math.abs(from.x + 0.5 - x) + Math.abs(from.y + 0.5 - y) - 1);
    return range > 0 ? Math.max(0, 1 - distance / range) : Number(distance === 0);
}
