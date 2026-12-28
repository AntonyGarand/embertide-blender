/** What the music synth understands of a MIDI file, in the order it happens. */
export type MidiEvent = { time: number } & (
    | { type: "note"; channel: number; key: number; velocity: number }
    | { type: "release"; channel: number; key: number }
    | { type: "control"; channel: number; controller: number; value: number }
    | { type: "program"; channel: number; program: number }
    | { type: "bend"; channel: number; value: number }
);

type Message = { tick: number; order: number } & (
    { tempo: number } | { status: number; first: number; second: number }
);

const HEADER_BYTES = 14;
const DEFAULT_TEMPO = 500_000;
const META = 0xff;
const META_TEMPO = 0x51;
const META_END = 0x2f;

/**
 * Reads the notes of a MIDI file, with times in seconds. They stop at the last message
 * for a channel, as the game's files go on with nothing but tempos for minutes.
 */
export function readMidi(midi: Uint8Array): MidiEvent[] {
    const view = new DataView(midi.buffer, midi.byteOffset, midi.byteLength);
    const trackCount = view.getUint16(10);
    const ticksPerQuarter = view.getUint16(12);
    const messages: Message[] = [];
    let offset = HEADER_BYTES;
    for (let track = 0; track < trackCount; track++) {
        const start = offset + 8;
        offset = start + view.getUint32(offset + 4);
        readTrack(midi.subarray(start, offset), messages);
    }
    messages.sort((a, b) => a.tick - b.tick || a.order - b.order);

    const events: MidiEvent[] = [];
    let secondsPerTick = DEFAULT_TEMPO / 1e6 / ticksPerQuarter;
    let [time, tick] = [0, 0];
    for (const message of messages) {
        time += (message.tick - tick) * secondsPerTick;
        tick = message.tick;
        if ("tempo" in message) {
            secondsPerTick = message.tempo / 1e6 / ticksPerQuarter;
        } else {
            const event = toEvent(time, message);
            if (event) {
                events.push(event);
            }
        }
    }
    return events;
}

function readTrack(data: Uint8Array, messages: Message[]): void {
    let offset = 0;
    let tick = 0;
    let status = 0;
    const readLength = () => {
        let value = 0;
        let byte: number;
        do {
            byte = data[offset++];
            value = (value << 7) | (byte & 0x7f);
        } while (byte & 0x80);
        return value;
    };
    while (offset < data.length) {
        tick += readLength();
        // Without a status byte it is the same as the last one.
        if (data[offset] & 0x80) {
            status = data[offset++];
        }
        const order = messages.length;
        if (status === META) {
            const type = data[offset++];
            const length = readLength();
            if (type === META_END) {
                return;
            }
            if (type === META_TEMPO) {
                const [high, middle, low] = data.subarray(offset);
                messages.push({ tick, order, tempo: (high << 16) | (middle << 8) | low });
            }
            offset += length;
            continue;
        }
        const kind = status & 0xf0;
        const first = data[offset++];
        const second = kind === 0xc0 || kind === 0xd0 ? 0 : data[offset++];
        messages.push({ tick, order, status, first, second });
    }
}

function toEvent(
    time: number,
    { status, first, second }: { status: number; first: number; second: number },
): MidiEvent | undefined {
    const channel = status & 0xf;
    switch (status & 0xf0) {
        case 0x90:
            return second > 0
                ? { time, type: "note", channel, key: first, velocity: second }
                : { time, type: "release", channel, key: first };
        case 0x80:
            return { time, type: "release", channel, key: first };
        case 0xb0:
            return { time, type: "control", channel, controller: first, value: second };
        case 0xc0:
            return { time, type: "program", channel, program: first };
        case 0xe0:
            return { time, type: "bend", channel, value: first | (second << 7) };
        default:
            // How hard a key is held down, which the game ignores.
            return undefined;
    }
}
