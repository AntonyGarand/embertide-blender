import type { CacheIndex } from "../../vendor/rs/cache/CacheIndex";
import type { GameData } from "../GameData";
import type { MusicSynth } from "./MusicSynth";
import { Scores } from "./Scores";

/** The table with what the music player lists, and its columns. */
const MUSIC_TABLE = 44;
const NAME_COLUMN = 1;
const TRACK_COLUMN = 4;
const MAIN_COLUMN = 8;

/** The tracks that play in the background, and what the music player says about them. */
export class MusicLibrary extends Scores {
    /** By id. Tracks that the music player doesn't list have none. */
    readonly names = new Map<number, string>();
    private readonly ids = new Map<string, number>();
    private readonly main = new Set<number>();

    constructor(tracks: CacheIndex, synth: MusicSynth, data: GameData) {
        super(tracks, synth);
        for (const { columns } of data.rowsOf(MUSIC_TABLE)) {
            const [name, id] = [columns.get(NAME_COLUMN)?.[0], columns.get(TRACK_COLUMN)?.[0]];
            if (typeof name === "string" && typeof id === "number") {
                this.names.set(id, name);
                this.ids.set(toKey(name), id);
                if (columns.has(MAIN_COLUMN)) {
                    this.main.add(id);
                }
            }
        }
    }

    idOf(name: string): number | undefined {
        return this.ids.get(toKey(name));
    }

    /** Whether it is the one of its area that plays first. */
    isMain(id: number): boolean {
        return this.main.has(id);
    }
}

/** Not everyone writes a name with the same capitals and punctuation. */
const toKey = (name: string) => name.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
