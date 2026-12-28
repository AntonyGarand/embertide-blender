import type { CacheIndex } from "../../vendor/rs/cache/CacheIndex";
import { ByteBuffer } from "../../vendor/rs/io/ByteBuffer";
import type { Model } from "../../vendor/rs/model/Model";

/** What the data of a component starts with, unless it is of the kind before scripts. */
const NEW_FORMAT = -1;

export enum ComponentType {
    LAYER = 0,
    INVENTORY = 2,
    RECTANGLE = 3,
    TEXT = 4,
    SPRITE = 5,
    MODEL = 6,
    LINE = 9,
}

/** A script to run, by its id, and what it gets. */
export type Listener = (number | string)[];

export enum ModelKind {
    NONE = 0,
    MODEL = 1,
    NPC_HEAD = 2,
    PLAYER = 3,
    ITEM = 4,
}

/**
 * A part of an interface. Its names and values are those of the game; positions and
 * sizes depend on those of its parent in ways that the modes tell.
 */
export class Component {
    rawX = 0;
    rawY = 0;
    rawWidth = 0;
    rawHeight = 0;
    widthMode = 0;
    heightMode = 0;
    xMode = 0;
    yMode = 0;
    hidden = false;
    scrollX = 0;
    scrollY = 0;
    scrollWidth = 0;
    scrollHeight = 0;

    color = 0;
    filled = false;
    /** From 0, solid, to 255. */
    transparency = 0;
    /** Of the lower end, for one that runs from a colour to another. */
    transparencyBottom = 0;
    color2 = 0;
    fillMode = 0;
    lineWidth = 1;
    lineRises = false;

    text = "";
    font = -1;
    lineHeight = 0;
    /** 0 is at the start, 1 in the middle and 2 at the end. */
    xAlign = 0;
    yAlign = 0;
    shadowed = false;

    sprite = -1;
    tiled = false;
    /** 65536 are a turn. */
    angle = 0;
    outline = 0;
    spriteShadow = 0;
    flippedV = false;
    flippedH = false;

    modelKind = ModelKind.NONE;
    model = -1;
    /** Instead of one from the game's files. */
    ownModel?: Model;
    modelX = 0;
    modelY = 0;
    rotationX = 0;
    rotationY = 0;
    rotationZ = 0;
    zoom = 100;
    orthographic = false;
    /** Width that decides how big an item is, if not that of the component. */
    viewWidth = 0;

    item = -1;
    itemCount = 0;
    /** When the number of items is shown: 0 never, 1 always and 2 for more than one. */
    itemCountMode = 2;

    /** Text the makers gave it. */
    data = "";
    /** Values that scripts keep on it. */
    readonly params = new Map<number, number | string>();
    onLoad?: Listener;
    onResize?: Listener;
    /** Runs all the time. */
    onTimer?: Listener;
    /** Those of the interface that are in it. */
    readonly parts: Component[] = [];
    /** Those that scripts put in it, by their number; there can be gaps. */
    children: (Component | undefined)[] = [];

    /**
     * @param id Group in the upper half, and number in it in the lower.
     * @param child Number of one that a script made, or -1.
     */
    constructor(
        readonly id: number,
        readonly type: ComponentType,
        public parent?: Component,
        readonly child = -1,
    ) {}
}

/** Reads the components of an interface, in the order they are drawn in. */
export function readInterface(interfaces: CacheIndex, group: number): Component[] {
    if (!interfaces.archiveExists(group)) {
        return [];
    }
    const archive = interfaces.getArchive(group);
    const read = [...(interfaces.getFileIds(group) ?? [])].flatMap((file) => {
        const data = archive.getFile(file)?.data;
        return data && data.length > 0
            ? [readComponent((group << 16) | file, new ByteBuffer(data))]
            : [];
    });
    const byNumber = new Map(read.map(({ component }) => [component.id & 0xffff, component]));
    for (const { component, parent } of read) {
        component.parent = byNumber.get(parent);
        component.parent?.parts.push(component);
    }
    return read.map(({ component }) => component);
}

interface ReadComponent {
    component: Component;
    /** Number of the one it is in, or -1. */
    parent: number;
}

function readComponent(id: number, data: ByteBuffer): ReadComponent {
    const isNew = data.readByte() === NEW_FORMAT;
    if (!isNew) {
        data.offset = 0;
    }
    return isNew ? readNew(id, data) : readOld(id, data);
}

const readId = (data: ByteBuffer) => {
    const id = data.readUnsignedShort();
    return id === 0xffff ? -1 : id;
};

function readNew(id: number, data: ByteBuffer): ReadComponent {
    const component = new Component(id, data.readUnsignedByte());
    const { type } = component;
    data.readUnsignedShort();
    component.rawX = data.readShort();
    component.rawY = data.readShort();
    component.rawWidth = data.readUnsignedShort();
    component.rawHeight = type === ComponentType.LINE ? data.readShort() : data.readUnsignedShort();
    component.widthMode = data.readByte();
    component.heightMode = data.readByte();
    component.xMode = data.readByte();
    component.yMode = data.readByte();
    const parent = readId(data);
    component.hidden = data.readUnsignedByte() === 1;
    switch (type) {
        case ComponentType.LAYER:
            component.scrollWidth = data.readUnsignedShort();
            component.scrollHeight = data.readUnsignedShort();
            data.readUnsignedByte();
            break;
        case ComponentType.SPRITE:
            component.sprite = data.readInt();
            component.angle = data.readUnsignedShort();
            component.tiled = data.readUnsignedByte() === 1;
            component.transparency = data.readUnsignedByte();
            component.outline = data.readUnsignedByte();
            component.spriteShadow = data.readInt();
            component.flippedV = data.readUnsignedByte() === 1;
            component.flippedH = data.readUnsignedByte() === 1;
            break;
        case ComponentType.MODEL:
            component.modelKind = ModelKind.MODEL;
            component.model = data.readInt();
            component.modelX = data.readShort();
            component.modelY = data.readShort();
            component.rotationX = data.readUnsignedShort();
            component.rotationY = data.readUnsignedShort();
            component.rotationZ = data.readUnsignedShort();
            component.zoom = data.readUnsignedShort();
            data.readUnsignedShort();
            component.orthographic = data.readUnsignedByte() === 1;
            data.readUnsignedShort();
            if (component.widthMode !== 0) {
                component.viewWidth = data.readUnsignedShort();
            }
            if (component.heightMode !== 0) {
                data.readUnsignedShort();
            }
            break;
        case ComponentType.TEXT:
            component.font = readId(data);
            component.text = data.readString();
            component.lineHeight = data.readUnsignedByte();
            component.xAlign = data.readUnsignedByte();
            component.yAlign = data.readUnsignedByte();
            component.shadowed = data.readUnsignedByte() === 1;
            component.color = data.readInt();
            break;
        case ComponentType.RECTANGLE:
            component.color = data.readInt();
            component.filled = data.readUnsignedByte() === 1;
            component.transparency = data.readUnsignedByte();
            break;
        case ComponentType.LINE:
            component.lineWidth = data.readUnsignedByte();
            component.color = data.readInt();
            component.lineRises = data.readUnsignedByte() === 1;
            break;
    }
    data.readMedium();
    component.data = data.readString();
    for (let actions = data.readUnsignedByte(); actions > 0; actions--) {
        data.readString();
    }
    // How it can be dragged.
    data.readBytes(3);
    data.readString();
    component.onLoad = readListener(data);
    // What moves the mouse, and changes of what the player has.
    for (let i = 0; i < 7; i++) {
        readListener(data);
    }
    component.onTimer = readListener(data);
    return { component, parent };
}

function readListener(data: ByteBuffer): Listener | undefined {
    const count = data.readUnsignedByte();
    const listener = Array.from({ length: count }, () =>
        data.readUnsignedByte() === 0 ? data.readInt() : data.readString(),
    );
    return count > 0 ? listener : undefined;
}

/** From before scripts could make components. */
function readOld(id: number, data: ByteBuffer): ReadComponent {
    const component = new Component(id, data.readUnsignedByte());
    const { type } = component;
    // What kind of button it is, and what the client puts in it.
    data.readUnsignedByte();
    data.readUnsignedShort();
    component.rawX = data.readShort();
    component.rawY = data.readShort();
    component.rawWidth = data.readUnsignedShort();
    component.rawHeight = data.readUnsignedShort();
    component.transparency = data.readUnsignedByte();
    const parent = readId(data);
    data.readUnsignedShort();
    for (let conditions = data.readUnsignedByte(); conditions > 0; conditions--) {
        data.readUnsignedByte();
        data.readUnsignedShort();
    }
    for (let scripts = data.readUnsignedByte(); scripts > 0; scripts--) {
        data.readBytes(data.readUnsignedShort() * 2);
    }
    if (type === ComponentType.LAYER) {
        component.scrollHeight = data.readUnsignedShort();
        component.hidden = data.readUnsignedByte() === 1;
    }
    if (type === ComponentType.RECTANGLE) {
        component.filled = data.readUnsignedByte() === 1;
    }
    if (type === ComponentType.TEXT) {
        component.xAlign = data.readUnsignedByte();
        component.yAlign = data.readUnsignedByte();
        component.lineHeight = data.readUnsignedByte();
        component.font = readId(data);
        component.shadowed = data.readUnsignedByte() === 1;
        component.text = data.readString();
        data.readString();
    }
    if (type === ComponentType.RECTANGLE || type === ComponentType.TEXT) {
        component.color = data.readInt();
    }
    if (type === ComponentType.SPRITE) {
        component.sprite = data.readInt();
    }
    if (type === ComponentType.MODEL) {
        component.modelKind = ModelKind.MODEL;
        component.model = data.readInt();
        data.readInt();
        data.readInt();
        component.zoom = data.readUnsignedShort();
        component.rotationX = data.readUnsignedShort();
        component.rotationY = data.readUnsignedShort();
    }
    return { component, parent };
}
