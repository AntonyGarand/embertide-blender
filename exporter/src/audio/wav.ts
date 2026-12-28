const HEADER_BYTES = 44;
const PCM = 1;
const BYTES_PER_SAMPLE = 2;
const LOUDEST = 32767;

export interface WavContent {
    /** Samples from -1 to 1, for each channel. */
    channels: Float32Array[];
    sampleRate: number;
}

/** A WAV file of 16 bits a sample. */
export function toWav({ channels, sampleRate }: WavContent): Buffer {
    const length = channels[0].length;
    const frameBytes = channels.length * BYTES_PER_SAMPLE;
    const wav = Buffer.alloc(HEADER_BYTES + length * frameBytes);
    wav.write("RIFF", 0, "latin1");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8, "latin1");
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(PCM, 20);
    wav.writeUInt16LE(channels.length, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * frameBytes, 28);
    wav.writeUInt16LE(frameBytes, 32);
    wav.writeUInt16LE(BYTES_PER_SAMPLE * 8, 34);
    wav.write("data", 36, "latin1");
    wav.writeUInt32LE(length * frameBytes, 40);
    channels.forEach((samples, channel) => {
        let offset = HEADER_BYTES + channel * BYTES_PER_SAMPLE;
        for (const sample of samples) {
            wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * LOUDEST), offset);
            offset += frameBytes;
        }
    });
    return wav;
}
