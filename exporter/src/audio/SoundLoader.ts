import { SoundEffect } from "../../vendor/rs/audio/SoundEffect";
import { VorbisSample, VorbisSetup } from "../../vendor/rs/audio/vorbis/VorbisSample";
import type { CacheIndex } from "../../vendor/rs/cache/CacheIndex";
import { ByteBuffer } from "../../vendor/rs/io/ByteBuffer";

export interface Sound {
    sampleRate: number;
    /** From -1 to 1. */
    samples: Float32Array;
    /** The part that repeats, for an instrument that is held. */
    loopStart: number;
    loopEnd: number;
    /** It repeats by going back and forth. */
    pingPong: boolean;
}

/** "BCV", which starts the tables of a Vorbis setup, comes after two bytes of its own. */
const isSetup = (data: Uint8Array) => data[2] === 0x42 && data[3] === 0x43 && data[4] === 0x56;
const SETUP_LENGTH_BYTES = 4;
/** Of the group of music samples with the setup the others share. */
const SETUP_GROUP = 0;

/**
 * Decodes the game's sounds. Older effects are recipes for a small synthesizer; newer
 * ones, and the instruments of the music, are recordings in the Vorbis format.
 */
export class SoundLoader {
    private readonly setups = new Map<string, VorbisSetup>();
    private musicSetup?: VorbisSetup;

    constructor(
        private readonly effects: CacheIndex,
        private readonly musicSamples: CacheIndex,
    ) {}

    /** A sound effect; undefined if it is silent. */
    effect(id: number): Sound | undefined {
        if (!this.effects.archiveExists(id)) {
            return undefined;
        }
        const archive = this.effects.getArchive(id);
        const files = [...(this.effects.getFileIds(id) ?? [])].map((file) =>
            bytesOf(archive.getFile(file)?.data),
        );
        // A newer one can come with a silent recipe, for older clients.
        const recorded = files.find((data) => isSetup(data.subarray(SETUP_LENGTH_BYTES)));
        const sound = recorded ? this.recordedEffect(recorded) : synthesize(files[0]);
        return sound.samples.length > 0 ? sound : undefined;
    }

    /** An instrument of the music. */
    musicSample(id: number): Sound | undefined {
        if (id === SETUP_GROUP || !this.musicSamples.archiveExists(id)) {
            return undefined;
        }
        this.musicSetup ??= new VorbisSetup(
            bytesOf(this.musicSamples.getFile(SETUP_GROUP, 0)?.data),
        );
        return decode(this.musicSetup, bytesOf(this.musicSamples.getFileSmart(id)?.data));
    }

    private recordedEffect(data: Uint8Array): Sound {
        const length = new DataView(data.buffer, data.byteOffset).getUint32(0);
        const setupData = data.subarray(SETUP_LENGTH_BYTES, SETUP_LENGTH_BYTES + length);
        // Nearly all have the same one, which takes a while to read.
        const key = Buffer.from(setupData).toString("latin1");
        let setup = this.setups.get(key);
        if (!setup) {
            this.setups.set(key, (setup = new VorbisSetup(setupData)));
        }
        return decode(setup, data.subarray(SETUP_LENGTH_BYTES + length));
    }
}

function decode(setup: VorbisSetup, data: Uint8Array): Sound {
    const { sampleRate, samples, start, end, looped } = new VorbisSample(setup, data).toRawSound();
    return { sampleRate, samples, loopStart: start, loopEnd: end, pingPong: looped };
}

function synthesize(data: Uint8Array): Sound {
    const recipe = new ByteBuffer(new Int8Array(data.buffer, data.byteOffset, data.byteLength));
    const { sampleRate, samples, start, end } = SoundEffect.decode(recipe).toRawSound();
    return {
        sampleRate,
        samples: Float32Array.from(samples, (sample) => sample / 128),
        loopStart: Math.floor(start),
        loopEnd: Math.floor(end),
        pingPong: false,
    };
}

function bytesOf(data: Int8Array | undefined): Uint8Array {
    if (!data) {
        throw new Error("The game cache has no such sound");
    }
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}
