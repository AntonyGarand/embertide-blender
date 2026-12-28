import { ObjStackability } from "../../vendor/rs/config/objtype/ObjStackability";
import type { ObjType } from "../../vendor/rs/config/objtype/ObjType";
import type { GameCache } from "../gameCache";
import type { Sprite } from "../sprites";
import { type View, drawModel } from "./drawModel";
import { coverSprite, outlineSprite, shadeSprite } from "./spriteEffects";

const WIDTH = 36;
const HEIGHT = 32;
/** Where the middle of the model is, from the left and the top. */
const MIDDLE = 16;
/** On the paper of a note there is less room. */
const NOTE_ZOOM = 1.5;
/** Leaves room for a second outline. */
const OUTLINED_ZOOM = 1.04;

export const BLACK = 1;
export const WHITE = 0xffffff;

interface Look {
    /** One is black, a second one white. */
    outline: number;
    shadow: number;
    zoom?: number;
}

/** Pictures of items as they are in an inventory. */
export class ItemIcons {
    private readonly icons = new Map<string, Sprite | undefined>();

    constructor(private readonly cache: GameCache) {}

    get(id: number, count: number, look: Look): Sprite | undefined {
        const key = [id, count, look.outline, look.shadow, look.zoom].join();
        if (!this.icons.has(key)) {
            this.icons.set(key, this.draw(this.load(id, count), count, look));
        }
        return this.icons.get(key);
    }

    /** What an item looks like as a part of an interface that is `width` wide. */
    viewOf(id: number, count: number, width: number): View {
        const view = viewOf(this.load(id, count));
        return { ...view, zoom: width > 0 ? Math.trunc((view.zoom * 32) / width) : view.zoom };
    }

    /** Whether the number is shown even if there is one. */
    isStackable(id: number): boolean {
        return this.cache.objTypes.load(id).stackability === ObjStackability.ALWAYS;
    }

    /** A pile of an item can look like another one. */
    private load(id: number, count: number): ObjType {
        const { objTypes } = this.cache;
        return objTypes.load(id).getCountObj(objTypes, count);
    }

    private draw(type: ObjType, count: number, look: Look): Sprite | undefined {
        const { outline, shadow } = look;
        const { objModels, textures } = this.cache;
        const model = objModels.getModel(type.id, 1);
        if (!model) {
            return undefined;
        }
        model.calculateBoundsCylinder();
        const view = { ...viewOf(type), lift: model.height >> 1 };
        view.zoom = Math.floor(view.zoom * (look.zoom ?? (outline === 2 ? OUTLINED_ZOOM : 1)));
        const room = [-MIDDLE, -MIDDLE, WIDTH - MIDDLE, HEIGHT - MIDDLE] as const;
        const drawn = drawModel(model, view, room, textures);
        let icon = drawn ? inFrame(drawn) : EMPTY;

        // Notes, placeholders and such have the picture of another item on or behind theirs.
        if (type.placeholderTemplate !== -1) {
            icon = coverSprite(this.get(type.placeholder, count, NO_LOOK) ?? EMPTY, icon);
        }
        if (type.notedId !== -1) {
            const unnoted = this.get(type.unnotedId, count, { outline, shadow });
            icon = coverSprite(icon, unnoted ?? EMPTY);
        }
        icon = outline >= 1 ? outlineSprite(icon, BLACK) : icon;
        icon = outline >= 2 ? outlineSprite(icon, WHITE) : icon;
        icon = shadow !== 0 ? shadeSprite(icon, shadow) : icon;
        if (type.noteTemplate !== -1) {
            const noted = this.get(type.note, NOTED_COUNT, { ...NOTED_LOOK, zoom: NOTE_ZOOM });
            icon = coverSprite(icon, noted ?? EMPTY);
        }
        return icon;
    }
}

/** Of what is drawn on a note. */
const NOTED_COUNT = 10;
const NOTED_LOOK: Look = { outline: 1, shadow: 0 };
const NO_LOOK: Look = { outline: 0, shadow: 0 };

const FRAME = { width: WIDTH, height: HEIGHT };
const EMPTY: Sprite = {
    ...FRAME,
    ...{ left: 0, top: 0, pixelWidth: 0, pixelHeight: 0, pixels: new Uint8Array() },
};

const inFrame = (drawn: Sprite): Sprite => ({
    ...drawn,
    ...FRAME,
    left: drawn.left + MIDDLE,
    top: drawn.top + MIDDLE,
});

const viewOf = (type: ObjType): View => ({
    x: type.offsetX2d,
    y: type.offsetY2d,
    pitch: type.xan2d,
    yaw: type.yan2d,
    roll: type.zan2d,
    zoom: type.zoom2d,
});
