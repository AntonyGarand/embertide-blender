import type { CacheIndex } from "../vendor/rs/cache/CacheIndex";
import { ByteBuffer } from "../vendor/rs/io/ByteBuffer";

const HITSPLATS = 32;
const HEALTH_BARS = 33;
const NONE = 0xffff;
/** Settings hitsplats can depend on. */
const TINT_DISABLED_VARBIT = 10236;
const MAX_HIT_DISABLED_VARBIT = 14196;

export interface HitsplatType {
    background: number;
    font: number;
    color: number;
    /** `%1` stands for the damage. */
    text: string;
    /** How much lower than usual the text is, in pixels. */
    textOffset: number;
    /** Looks like one of these, depending on a setting; the last is for any other value. */
    variants?: { varbit: number; types: number[] };
}

export interface HealthBarType {
    front: number;
    back: number;
}

export function readHitsplats(configs: CacheIndex): Map<number, HitsplatType> {
    return readAll(configs, HITSPLATS, (data) => {
        const type: HitsplatType = {
            background: -1,
            font: -1,
            color: 0xffffff,
            text: "",
            textOffset: 0,
        };
        for (let opcode; (opcode = data.readUnsignedByte()) !== 0; ) {
            switch (opcode) {
                case 1:
                    type.font = readId(data);
                    break;
                case 2:
                    type.color = data.readMedium();
                    break;
                case 3:
                case 4:
                case 6:
                    // Sprites beside the background; no type has them.
                    readId(data);
                    break;
                case 5:
                    type.background = readId(data);
                    break;
                case 8:
                    // Text starts with a version byte.
                    data.readUnsignedByte();
                    type.text = readText(data);
                    break;
                case 7:
                case 9:
                case 10:
                case 14:
                    // Movement and timing; the recording has when a hitsplat goes.
                    data.readUnsignedShort();
                    break;
                case 11:
                    break;
                case 12:
                    data.readUnsignedByte();
                    break;
                case 13:
                    type.textOffset = (data.readUnsignedShort() << 16) >> 16;
                    break;
                case 17:
                case 18: {
                    const varbit = data.readUnsignedShort();
                    data.readUnsignedShort();
                    const other = opcode === 18 ? data.readUnsignedShort() : NONE;
                    const count = data.readUnsignedByte() + 1;
                    const types = Array.from({ length: count }, () => data.readUnsignedShort());
                    type.variants = { varbit, types: [...types, other] };
                    break;
                }
                default:
                    return type;
            }
        }
        return type;
    });
}

export function readHealthBars(configs: CacheIndex): Map<number, HealthBarType> {
    return readAll(configs, HEALTH_BARS, (data) => {
        const type: HealthBarType = { front: -1, back: -1 };
        for (let opcode; (opcode = data.readUnsignedByte()) !== 0; ) {
            switch (opcode) {
                case 1:
                case 5:
                case 11:
                    data.readUnsignedShort();
                    break;
                case 2:
                case 3:
                case 6:
                case 14:
                case 15:
                    data.readUnsignedByte();
                    break;
                case 4:
                    break;
                case 7:
                    type.front = readId(data);
                    break;
                case 8:
                    type.back = readId(data);
                    break;
                default:
                    return type;
            }
        }
        return type;
    });
}

/** The type a hit shows as with the player's settings. */
export function resolveHitsplat(
    types: Map<number, HitsplatType>,
    id: number,
    { tintDisabled, maxHitDisabled }: { tintDisabled: number; maxHitDisabled: number },
): HitsplatType | undefined {
    const type = types.get(id);
    if (!type?.variants) {
        return type;
    }
    const { varbit, types: choices } = type.variants;
    const value =
        varbit === TINT_DISABLED_VARBIT
            ? tintDisabled
            : varbit === MAX_HIT_DISABLED_VARBIT
              ? maxHitDisabled
              : 0;
    const chosen = types.get(choices[Math.min(value, choices.length - 1)]);
    return chosen?.variants ? undefined : chosen;
}

function readAll<T>(
    configs: CacheIndex,
    archiveId: number,
    read: (data: ByteBuffer) => T,
): Map<number, T> {
    const result = new Map<number, T>();
    const archive = configs.archiveExists(archiveId) ? configs.getArchive(archiveId) : undefined;
    for (const id of archive?.fileIds ?? []) {
        const file = archive?.getFile(id);
        if (file) {
            result.set(id, read(new ByteBuffer(file.data)));
        }
    }
    return result;
}

/** A sprite or font: two bytes, or four if the first bit is set. */
function readId(data: ByteBuffer): number {
    const high = data.readUnsignedShort();
    if (high & 0x8000) {
        return ((high & 0x7fff) << 16) | data.readUnsignedShort();
    }
    return high === 0x7fff ? -1 : high;
}

function readText(data: ByteBuffer): string {
    let text = "";
    for (let code; (code = data.readUnsignedByte()) !== 0; ) {
        text += String.fromCharCode(code);
    }
    return text;
}
