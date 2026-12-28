import { MusicTrack } from "../../vendor/rs/audio/MusicTrack";
import type { CacheIndex } from "../../vendor/rs/cache/CacheIndex";
import { MUSIC_SAMPLE_RATE, type MusicSynth } from "./MusicSynth";
import { type MidiEvent, readMidi } from "./midi";
import type { WavContent } from "./wav";

/** Music as the game keeps it: scores that a synthesizer plays. */
export class Scores {
    private readonly scores = new Map<number, MidiEvent[]>();

    constructor(
        private readonly index: CacheIndex,
        private readonly synth: MusicSynth,
    ) {}

    /** In seconds; 0 if there is no such score. */
    lengthOf(id: number): number {
        const events = this.get(id);
        return events[events.length - 1]?.time ?? 0;
    }

    /** Plays a score, or the start of it. */
    play(id: number, maxSeconds = Infinity): WavContent {
        return {
            channels: this.synth.play(this.get(id), maxSeconds),
            sampleRate: MUSIC_SAMPLE_RATE,
        };
    }

    private get(id: number): MidiEvent[] {
        let events = this.scores.get(id);
        if (!events) {
            const file = this.index.archiveExists(id) ? this.index.getFile(id, 0) : undefined;
            const midi = file && MusicTrack.toMidi(file.data);
            this.scores.set(id, (events = midi ? readMidi(midi) : []));
        }
        return events;
    }
}
