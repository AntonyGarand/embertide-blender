import fs from "fs";
import path from "path";

import type { GameCache } from "../gameCache";
import { type WavContent, toWav } from "./wav";

export interface SoundData {
    name: string;
    /** WAV file in the folder of the sounds. */
    file: string;
}

const NOTHING = -1;

/** The sounds of a scene, each written once as a WAV file. */
export class SoundStore {
    readonly sounds: SoundData[] = [];
    private readonly effects = new Map<number, number>();
    private readonly music = new Map<number, { sound: number; seconds: number }>();

    constructor(
        private readonly cache: GameCache,
        private readonly directory: string,
    ) {}

    /** Index of a sound effect, or -1 if it is silent. */
    effect(id: number, name = `Sound ${id}`): number {
        let index = this.effects.get(id);
        if (index === undefined) {
            const sound = this.cache.sounds.effect(id);
            index = sound ? this.reserve(name) : NOTHING;
            if (sound) {
                this.write(index, { channels: [sound.samples], sampleRate: sound.sampleRate });
            }
            this.effects.set(id, index);
        }
        return index;
    }

    /** Index of a short piece of music, like for a new level. */
    jingle(id: number, name: string): number {
        const index = this.reserve(name);
        this.write(index, this.cache.jingles.play(id));
        return index;
    }

    /** Index of a track of the music, of which at least this much is needed. */
    track(id: number, seconds = Infinity): number {
        let track = this.music.get(id);
        if (!track) {
            const name = this.cache.music.names.get(id) ?? "Music";
            this.music.set(id, (track = { sound: this.reserve(`${name} (${id})`), seconds }));
        }
        track.seconds = Math.max(track.seconds, seconds);
        return track.sound;
    }

    /** Plays the music, now that it is known how much of it is needed. */
    writeMusic(): void {
        for (const [id, { sound, seconds }] of this.music) {
            this.write(sound, this.cache.music.play(id, seconds));
        }
    }

    private reserve(name: string): number {
        const index = this.sounds.length;
        this.sounds.push({ name, file: `${index}.wav` });
        return index;
    }

    private write(index: number, content: WavContent): void {
        fs.mkdirSync(this.directory, { recursive: true });
        fs.writeFileSync(path.join(this.directory, this.sounds[index].file), toWav(content));
    }
}
