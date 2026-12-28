import { ByteBuffer } from "../../vendor/rs/io/ByteBuffer";
import { IndexType } from "../../vendor/rs/cache/IndexType";
import type { GameCache } from "../gameCache";

/** A name on the world map. */
export interface Place {
    name: string;
    /** The map it is on: the surface, or a dungeon. */
    map: string;
    /** Where the name is. */
    plane: number;
    x: number;
    y: number;
}

const WORLD_MAP_INDEX = 19;
/** Archives of that index; each has a file for every map. */
const DETAILS = 0;
const LAYOUTS = 1;
/** Of a square of the map, and of a part of one, after the byte that tells them apart. */
const SQUARE_BYTES = 10;
const ZONE_BYTES = 14;

/** In the configs: names and icons on the map. */
const ELEMENTS = 35;
const OP = { end: 0, icon: 1, hoverIcon: 2, name: 3, color: 4, size: 6 } as const;

/** Reads the names that the world map shows. */
export function readPlaces({ files }: GameCache): Place[] {
    const { system } = files.store;
    const index = system.getIndex(WORLD_MAP_INDEX);
    const elements = system.getIndex(IndexType.DAT2.configs).getArchive(ELEMENTS);
    const details = index.getArchive(DETAILS);
    const layouts = index.getArchive(LAYOUTS);
    return Array.from(layouts.fileIds).flatMap((file) => {
        const map = readTitle(new ByteBuffer(details.getFile(file)!.data));
        return readElements(new ByteBuffer(layouts.getFile(file)!.data)).flatMap(
            ([element, tile]) => {
                const data = elements.getFile(element)?.data;
                const name = data ? readName(new ByteBuffer(data)) : "";
                const [plane, x, y] = [tile >> 28, (tile >> 14) & 0x3fff, tile & 0x3fff];
                return name ? [{ name, map, plane, x, y }] : [];
            },
        );
    });
}

/** After the name that Jagex uses comes the one that players see. */
function readTitle(details: ByteBuffer): string {
    details.readString();
    return details.readString();
}

function readElements(layout: ByteBuffer): [element: number, tile: number][] {
    for (const size of [SQUARE_BYTES, ZONE_BYTES]) {
        const count = layout.readUnsignedShort();
        layout.offset += count * (1 + size);
    }
    return Array.from({ length: layout.readUnsignedShort() }, () => {
        const element = layout.readBigSmart();
        const tile = layout.readInt();
        // Whether only members can go there.
        layout.readUnsignedByte();
        return [element, tile];
    });
}

/** Empty for an icon. Names have line breaks to fit on the map. */
function readName(element: ByteBuffer): string {
    for (;;) {
        switch (element.readUnsignedByte()) {
            case OP.icon:
            case OP.hoverIcon:
                element.readBigSmart();
                break;
            case OP.name:
                return element.readString().replaceAll("<br>", " ").trim();
            case OP.color:
                element.readMedium();
                break;
            case OP.size:
                element.readUnsignedByte();
                break;
            default:
                return "";
        }
    }
}
