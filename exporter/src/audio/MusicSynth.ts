import { MusicPatch } from "../../vendor/rs/audio/MusicPatch";
import type { CacheIndex } from "../../vendor/rs/cache/CacheIndex";
import type { Sound, SoundLoader } from "./SoundLoader";
import type { MidiEvent } from "./midi";

export const MUSIC_SAMPLE_RATE = 22050;
/** Notes change in steps, as often as the client's own. */
const STEPS_PER_SECOND = 50;
const SAMPLES_PER_STEP = MUSIC_SAMPLE_RATE / STEPS_PER_SECOND;
/** Channel whose notes are never cut short, as they are drums. */
const DRUM_CHANNEL = 9;
const CHANNEL_COUNT = 16;
/** Banks hold 128 instruments; the second one has the drums. */
const DRUM_BANK = 128;

const UNITS_PER_SEMITONE = 256;
const UNITS_PER_OCTAVE = 12 * UNITS_PER_SEMITONE;
/** How far through an envelope a note gets in a step, unless its pitch changes that. */
const ENVELOPE_STEP = 128;
const PITCH_TO_SPEED = 5.086263020833333e-6;
const DECAY_SPEED = 1.953125e-5;
/** For a note that is let go without an envelope for it. */
const RELEASE_LENGTH = 8192;
const FULL_VOLUME = 16384;
const MIDDLE = 8192;

/** Longest a note may go on after the last event. */
const MAX_TAIL_SECONDS = 10;

interface Channel {
    bank: number;
    patch?: MusicPatch;
    /** From 0 to 16383, like the next three; halfway is the middle for the last two. */
    volume: number;
    expression: number;
    pan: number;
    bend: number;
    bendRange: number;
    modulation: number;
    sustain: boolean;
    /** Where in an instrument notes start. */
    sampleOffset: number;
    parameter: number;
}

const createChannel = (bank: number): Channel => ({
    bank,
    volume: 12800,
    expression: 16383,
    pan: MIDDLE,
    bend: MIDDLE,
    bendRange: 256,
    modulation: 0,
    sustain: false,
    sampleOffset: 0,
    parameter: 0x3fff,
});

/** Pairs of a time and a level; the level is 64 at full strength. */
type Envelope = Uint8Array;

class Note {
    position: number;
    /** It has been let go; the pedal can still hold it. */
    isReleased = false;
    isDone = false;
    private direction = 1;
    private steps = 0;
    private vibrato = 0;
    private decay = 0;
    private attack = 0;
    private release = 0;
    private speed = 1;
    private left = 0;
    private right = 0;

    constructor(
        readonly channel: Channel,
        readonly key: number,
        readonly sound: Sound,
        private readonly patch: MusicPatch,
        velocity: number,
    ) {
        const { volumes, globalVolume, pitchOffsets } = patch;
        this.volume = (velocity * velocity * volumes[key] * globalVolume + 1024) >> 11;
        this.pitch = key * UNITS_PER_SEMITONE - (pitchOffsets[key] & 0x7fff);
        // The highest bit says that it goes on for as long as it is held.
        this.isLooped = pitchOffsets[key] < 0 && sound.loopEnd > sound.loopStart;
        this.position = (sound.samples.length * channel.sampleOffset) >> 14;
        this.speed = this.currentSpeed();
    }

    private readonly volume: number;
    private readonly pitch: number;
    private readonly isLooped: boolean;

    get group(): number {
        return this.patch.exclusiveClasses[this.key];
    }

    /** Goes on to the next step. */
    advance(): void {
        const { vibratoRate, decayRate, decayModifier, ...envelope } =
            this.patch.envelopes[this.key];
        const pitch = (this.key - 60) * UNITS_PER_SEMITONE * PITCH_TO_SPEED;
        const stepOf = (rate: number) => Math.floor(ENVELOPE_STEP * 2 ** (pitch * rate) + 0.5);
        this.steps++;
        this.vibrato += vibratoRate;
        if (decayRate > 0) {
            this.decay += stepOf(decayModifier);
        }
        if (envelope.volumeEnvelope) {
            this.attack += stepOf(envelope.volumeEnvelopeRate);
            const [end, level] = endOf(envelope.volumeEnvelope);
            this.isDone ||= this.attack > end && level === 0;
        }
        if (this.isReleased && !this.channel.sustain) {
            this.release += stepOf(envelope.releaseEnvelope ? envelope.releaseEnvelopeRate : 0);
            const end = envelope.releaseEnvelope
                ? endOf(envelope.releaseEnvelope)[0]
                : RELEASE_LENGTH;
            this.isDone ||= this.release > end;
        }
        this.speed = this.currentSpeed();
    }

    /** Adds the note to some samples. Its volume slides, as jumps would be heard. */
    mix(left: Float32Array, right: Float32Array, from: number, to: number): void {
        const { samples, loopStart, loopEnd, pingPong } = this.sound;
        const { isLooped, speed } = this;
        const volume = this.currentVolume() / FULL_VOLUME;
        const pan = this.currentPan() / FULL_VOLUME;
        const leftStep = (volume * (1 - pan) - this.left) / (to - from);
        const rightStep = (volume * pan - this.right) / (to - from);
        let { position, direction } = this;
        for (let i = from; i < to; i++) {
            const index = Math.floor(position);
            const next = isLooped && index + 1 >= loopEnd ? loopStart : index + 1;
            const sample = samples[index] ?? 0;
            const value = sample + ((samples[next] ?? 0) - sample) * (position - index);
            this.left += leftStep;
            this.right += rightStep;
            left[i] += value * this.left;
            right[i] += value * this.right;

            position += speed * direction;
            if (!isLooped) {
                if (position >= samples.length) {
                    this.isDone = true;
                    break;
                }
            } else if (position >= loopEnd) {
                if (pingPong) {
                    position = Math.max(loopStart, 2 * loopEnd - 1 - position);
                    direction = -1;
                } else {
                    position = loopStart + ((position - loopStart) % (loopEnd - loopStart));
                }
            } else if (direction < 0 && position < loopStart) {
                position = Math.min(loopEnd - 1, 2 * loopStart - position);
                direction = 1;
            }
        }
        this.position = position;
        this.direction = direction;
    }

    private currentSpeed(): number {
        const { bend, bendRange, modulation } = this.channel;
        const { vibratoRate, vibratoDepth, vibratoDelay } = this.patch.envelopes[this.key];
        let pitch = this.pitch + (((bend - MIDDLE) * bendRange) >> 12);
        if (vibratoRate > 0) {
            const delay = vibratoDelay * 2;
            const strength = this.steps < delay ? this.steps / delay : 1;
            const depth = vibratoDepth * 4 * strength + (modulation >> 7);
            pitch += depth * Math.sin((this.vibrato / 256) * Math.PI);
        }
        return (this.sound.sampleRate / MUSIC_SAMPLE_RATE) * 2 ** (pitch / UNITS_PER_OCTAVE);
    }

    private currentVolume(): number {
        const { volume, expression } = this.channel;
        const { decayRate, volumeEnvelope, releaseEnvelope } = this.patch.envelopes[this.key];
        const strength = (volume * expression) / 8192;
        let level = (((strength * strength) / 32768) * this.volume) / 32768;
        if (decayRate > 0) {
            level *= 0.5 ** (this.decay * DECAY_SPEED * decayRate);
        }
        if (volumeEnvelope) {
            level *= levelAt(volumeEnvelope, this.attack);
        }
        if (this.release > 0) {
            level *= releaseEnvelope
                ? levelAt(releaseEnvelope, this.release)
                : Math.max(0, 1 - this.release / RELEASE_LENGTH);
        }
        return this.isDone ? 0 : level;
    }

    private currentPan(): number {
        const { pan } = this.channel;
        const own = this.patch.pans[this.key];
        return pan < MIDDLE
            ? (pan * own) / 64
            : FULL_VOLUME - ((128 - own) * (FULL_VOLUME - pan)) / 64;
    }
}

/** Plays the game's music the way the client does, all at once. */
export class MusicSynth {
    private readonly loaded = new Map<number, MusicPatch | undefined>();
    private readonly sounds = new Map<number, Sound | undefined>();

    constructor(
        private readonly patches: CacheIndex,
        private readonly loader: SoundLoader,
    ) {}

    /** The left and right channel, from -1 to 1. */
    play(events: MidiEvent[], maxSeconds = Infinity): [Float32Array, Float32Array] {
        const end = (events.at(-1)?.time ?? 0) + MAX_TAIL_SECONDS;
        const length = Math.ceil(Math.min(end, maxSeconds) * MUSIC_SAMPLE_RATE);
        const left = new Float32Array(length);
        const right = new Float32Array(length);
        const channels = Array.from({ length: CHANNEL_COUNT }, (_, number) =>
            createChannel(number === DRUM_CHANNEL ? DRUM_BANK : 0),
        );
        let notes: Note[] = [];
        let next = 0;
        let at = 0;
        while (at < length && (next < events.length || notes.length > 0)) {
            const to = Math.min(length, at + SAMPLES_PER_STEP);
            // In between steps, as rhythm would suffer from being rounded to them.
            while (at < to) {
                while (events[next] && events[next].time * MUSIC_SAMPLE_RATE <= at) {
                    this.apply(events[next++], channels, notes);
                }
                const until = events[next]
                    ? Math.min(to, Math.ceil(events[next].time * MUSIC_SAMPLE_RATE))
                    : to;
                notes.forEach((note) => note.mix(left, right, at, until));
                at = until;
            }
            notes.forEach((note) => note.advance());
            notes = notes.filter((note) => !note.isDone);
        }
        return [left.subarray(0, at), right.subarray(0, at)];
    }

    private apply(event: MidiEvent, channels: Channel[], notes: Note[]): void {
        const channel = channels[event.channel];
        switch (event.type) {
            case "note":
                this.start(channel, event.key, event.velocity, notes);
                break;
            case "release":
                if (event.channel !== DRUM_CHANNEL) {
                    release(notes, (note) => note.channel === channel && note.key === event.key);
                }
                break;
            case "program":
                channel.patch = this.patch(channel.bank + event.program);
                break;
            case "bend":
                channel.bend = event.value;
                break;
            case "control":
                control(channel, event.controller, event.value, notes);
                break;
        }
    }

    private start(channel: Channel, key: number, velocity: number, notes: Note[]): void {
        const { patch } = channel;
        const sound = patch && this.sound(patch.sampleIds[key]);
        if (!sound) {
            return;
        }
        const note = new Note(channel, key, sound, patch, velocity);
        // Some can't sound at once, like an open and a closed cymbal.
        release(
            notes,
            (other) =>
                other.channel === channel &&
                (other.key === key || (note.group >= 0 && other.group === note.group)),
        );
        notes.push(note);
    }

    private patch(id: number): MusicPatch | undefined {
        if (!this.loaded.has(id)) {
            const data = this.patches.archiveExists(id)
                ? this.patches.getFileSmart(id)?.data
                : undefined;
            this.loaded.set(id, data && new MusicPatch(data));
        }
        return this.loaded.get(id);
    }

    /** By the number in a patch, where 0 is none and the lowest bit says where it is. */
    private sound(reference: number): Sound | undefined {
        if (reference === 0) {
            return undefined;
        }
        if (!this.sounds.has(reference)) {
            const id = (reference - 1) >> 2;
            const isSample = ((reference - 1) & 1) === 1;
            this.sounds.set(
                reference,
                isSample ? this.loader.musicSample(id) : this.loader.effect(id),
            );
        }
        return this.sounds.get(reference);
    }
}

function release(notes: Note[], isMeant: (note: Note) => boolean): void {
    for (const note of notes) {
        if (!note.isReleased && isMeant(note)) {
            note.isReleased = true;
        }
    }
}

/** The controllers the game's music uses. Most come in two halves of seven bits. */
function control(channel: Channel, controller: number, value: number, notes: Note[]): void {
    const high = (old: number) => (value << 7) | (old & 0x7f);
    const low = (old: number) => (old & 0x3f80) | value;
    switch (controller) {
        case 0:
            channel.bank = (value << 14) | (channel.bank & 0x3fff);
            break;
        case 32:
            channel.bank = (channel.bank & ~0x3f80) | (value << 7);
            break;
        case 1:
            channel.modulation = high(channel.modulation);
            break;
        case 33:
            channel.modulation = low(channel.modulation);
            break;
        case 7:
            channel.volume = high(channel.volume);
            break;
        case 39:
            channel.volume = low(channel.volume);
            break;
        case 10:
            channel.pan = high(channel.pan);
            break;
        case 42:
            channel.pan = low(channel.pan);
            break;
        case 11:
            channel.expression = high(channel.expression);
            break;
        case 43:
            channel.expression = low(channel.expression);
            break;
        case 16:
            channel.sampleOffset = high(channel.sampleOffset);
            break;
        case 48:
            channel.sampleOffset = low(channel.sampleOffset);
            break;
        case 64:
            channel.sustain = value >= 64;
            break;
        case 98:
        case 99:
            // A setting of another kind, which the game ignores.
            channel.parameter = 0x3fff;
            break;
        case 100:
            channel.parameter = low(channel.parameter);
            break;
        case 101:
            channel.parameter = high(channel.parameter);
            break;
        case 6:
            if (channel.parameter === 0) {
                channel.bendRange = value << 7;
            }
            break;
        case 120:
            for (const note of notes) {
                note.isDone ||= note.channel === channel;
            }
            break;
        case 121:
            Object.assign(channel, { ...createChannel(channel.bank), patch: channel.patch });
            break;
        case 123:
            release(notes, (note) => note.channel === channel);
            break;
    }
}

function endOf(envelope: Envelope): [time: number, level: number] {
    return [envelope[envelope.length - 2] << 8, envelope[envelope.length - 1]];
}

/** From 0 to 1. */
function levelAt(envelope: Envelope, time: number): number {
    let i = 0;
    while (i + 2 < envelope.length && time > envelope[i + 2] << 8) {
        i += 2;
    }
    const level = envelope[i + 1];
    if (i + 2 >= envelope.length) {
        return level / 64;
    }
    const [start, end] = [envelope[i] << 8, envelope[i + 2] << 8];
    return (level + ((envelope[i + 3] - level) * (time - start)) / (end - start)) / 64;
}
