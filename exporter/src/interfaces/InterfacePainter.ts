import type { GameCache } from "../gameCache";
import { type Part, PIXEL, type Rectangle, intersect, isEmpty, shownPart } from "../PictureStore";
import type { Font, Sprite } from "../sprites";
import { type Component, ComponentType, ModelKind } from "./Component";
import { ComponentModels } from "./ComponentModels";
import type { InterfaceSet } from "./InterfaceSet";
import { BLACK, ItemIcons, WHITE } from "./ItemIcons";
import {
    createGradient,
    createLine,
    flipSprite,
    outlineSprite,
    shadeSprite,
    turnSprite,
} from "./spriteEffects";
import { type Letter, breakLines, widthOf } from "./text";

/** What is to be drawn of a component of an interface, and of those that scripts put in it. */
export interface Painting {
    component: Component;
    parts: Part[];
}

/** Its layer is above that of other parts of the same component. */
type Draft = Omit<Part, "layer"> & Partial<Pick<Part, "layer">>;

/** How a coloured rectangle with two colours is filled. */
enum FillMode {
    GRADIENT = 1,
    CLEARING_GRADIENT = 2,
}

/** Turns the components of an interface into sprites, in the way the game draws them. */
export class InterfacePainter {
    private readonly paintings = new Map<number, Painting>();
    private readonly changed = new Map<string, Sprite>();
    private readonly icons: ItemIcons;
    private readonly models: ComponentModels;
    /** For each pixel of the window: the highest layer there so far. */
    private readonly depths: Int16Array;

    constructor(
        private readonly cache: GameCache,
        private readonly interfaces: InterfaceSet,
    ) {
        const { width, height } = interfaces.window;
        this.depths = new Int16Array(width * height).fill(-1);
        this.icons = new ItemIcons(cache);
        this.models = new ComponentModels(cache, this.icons);
    }

    paint(components: Component[]): Painting[] {
        const { width, height } = this.interfaces.window;
        const window: Rectangle = [0, 0, width, height];
        this.paintAll(
            components.filter(({ parent }) => !parent),
            0,
            0,
            window,
        );
        return [...this.paintings.values()];
    }

    private paintAll(
        components: (Component | undefined)[],
        x: number,
        y: number,
        clip: Rectangle,
    ): void {
        for (const component of components) {
            if (!component || component.hidden) {
                continue;
            }
            const box = this.interfaces.boxOf(component);
            const [left, top] = [x + box.x, y + box.y];
            const bounds: Rectangle = [left, top, left + box.width, top + box.height];
            this.add(component, this.draw(component, bounds), clip);
            const inside = intersect(bounds, clip);
            if (!isEmpty(inside)) {
                const { parts, children, scrollX, scrollY } = component;
                this.paintAll(parts, left - scrollX, top - scrollY, inside);
                this.paintAll(children, left - scrollX, top - scrollY, inside);
            }
        }
    }

    /** Puts something in front of what it covers. */
    private add(component: Component, drafts: Draft[], clip: Rectangle): void {
        const parts = drafts
            .map((draft): Part => ({
                ...draft,
                clip: draft.clip ? intersect(draft.clip, clip) : clip,
                layer: draft.layer ?? 0,
            }))
            .filter((part) => part.opacity !== 0 && !isEmpty(shownPart(part)));
        if (parts.length === 0) {
            return;
        }
        const covered = parts.map(shownPart).reduce(join);
        const base = this.highest(covered) + 1;
        for (const part of parts) {
            part.layer += base;
        }
        this.raise(covered, Math.max(...parts.map(({ layer }) => layer)));

        const { id } = component;
        let painting = this.paintings.get(id);
        if (!painting) {
            painting = { component: this.interfaces.find(id) ?? component, parts: [] };
            this.paintings.set(id, painting);
        }
        painting.parts.push(...parts);
    }

    private highest(area: Rectangle): number {
        let highest = -1;
        this.forEachRow(area, (row) => {
            for (const depth of row) {
                highest = Math.max(highest, depth);
            }
        });
        return highest;
    }

    private raise(area: Rectangle, layer: number): void {
        this.forEachRow(area, (row) => row.fill(layer));
    }

    private forEachRow(area: Rectangle, use: (depths: Int16Array) => void): void {
        const { width } = this.interfaces.window;
        const [left, right] = [Math.floor(area[0]), Math.ceil(area[2])];
        for (let y = Math.floor(area[1]); y < area[3]; y++) {
            use(this.depths.subarray(y * width + left, y * width + right));
        }
    }

    private draw(component: Component, bounds: Rectangle): Draft[] {
        switch (component.type) {
            case ComponentType.RECTANGLE:
                return this.drawRectangle(component, bounds);
            case ComponentType.TEXT:
                return this.drawText(component, bounds);
            case ComponentType.SPRITE:
                return component.sprite < 0 && component.modelKind === ModelKind.ITEM
                    ? this.drawIcon(component, bounds)
                    : this.drawSprite(component, bounds);
            case ComponentType.MODEL:
                return this.drawModel(component, bounds);
            case ComponentType.LINE:
                return this.drawLine(component, bounds);
            default:
                return [];
        }
    }

    private drawRectangle(component: Component, bounds: Rectangle): Draft[] {
        const [left, top, right, bottom] = bounds;
        const { color, color2, filled, fillMode, transparency, transparencyBottom } = component;
        const opacity = 255 - transparency;
        if (filled && (fillMode === FillMode.GRADIENT || fillMode === FillMode.CLEARING_GRADIENT)) {
            const isClearing = fillMode === FillMode.CLEARING_GRADIENT;
            const ends = [
                [color, isClearing ? opacity : 255],
                [color2, isClearing ? 255 - transparencyBottom : 255],
            ] as const;
            const height = Math.max(1, bottom - top);
            const sprite = this.change(`gradient:${height}:${ends.join()}`, () =>
                createGradient(height, ...ends),
            );
            return [{ sprite, x: left, y: top, stretch: [right - left, 1] }];
        }
        const areas: Rectangle[] = filled
            ? [bounds]
            : [
                  [left, top, right, top + 1],
                  [left, bottom - 1, right, bottom],
                  [left, top + 1, left + 1, bottom - 1],
                  [right - 1, top + 1, right, bottom - 1],
              ];
        return areas.map((area) => fill(area, color, opacity));
    }

    private drawLine(component: Component, [left, top, right, bottom]: Rectangle): Draft[] {
        const { color, lineWidth, lineRises, transparency } = component;
        const [width, height] = [Math.max(1, right - left), Math.max(1, bottom - top)];
        const sprite = this.change(`line:${width}:${height}:${lineWidth}:${lineRises}`, () =>
            createLine(width, height, lineWidth, lineRises),
        );
        return [{ sprite, x: left, y: top, color, opacity: 255 - transparency }];
    }

    private drawSprite(component: Component, bounds: Rectangle): Draft[] {
        const sprite = this.spriteOf(component);
        if (!sprite) {
            return [];
        }
        const [left, top, right, bottom] = bounds;
        const [width, height] = [right - left, bottom - top];
        const opacity = 255 - component.transparency;
        if (!component.tiled) {
            const stretch = [width / sprite.width, height / sprite.height] as const;
            return [{ sprite, x: left, y: top, stretch, opacity }];
        }
        const drafts: Draft[] = [];
        for (let y = top; y < bottom; y += sprite.height) {
            for (let x = left; x < right; x += sprite.width) {
                drafts.push({ sprite, x, y, opacity, clip: bounds });
            }
        }
        return drafts;
    }

    /** An item with how many there are. */
    private drawIcon(component: Component, [left, top, right, bottom]: Rectangle): Draft[] {
        const { item, itemCount, itemCountMode, outline, spriteShadow, transparency } = component;
        const look = { outline, shadow: spriteShadow };
        const icon = item >= 0 ? this.icons.get(item, itemCount, look) : undefined;
        if (!icon) {
            return [];
        }
        const stretch = [(right - left) / icon.width, (bottom - top) / icon.height] as const;
        const opacity = 255 - transparency;
        const isCounted =
            itemCount !== -1 &&
            (itemCountMode === 1 ||
                (itemCountMode === 2 && (itemCount !== 1 || this.icons.isStackable(item))));
        return [
            { sprite: icon, x: left, y: top, stretch, opacity },
            ...(isCounted ? this.drawCount(itemCount, left, top, opacity) : []),
        ];
    }

    private drawCount(count: number, left: number, top: number, opacity: number): Draft[] {
        const font = this.cache.fonts.get(COUNT_FONT);
        const [unit, , letter, color] = COUNT_UNITS.find(([, least]) => count >= least)!;
        let x = left;
        return [...`${Math.trunc(count / unit)}${letter}`].flatMap((text) => {
            const code = text.charCodeAt(0);
            const drafts = font
                ? drawLetter(font, { code }, x, top + COUNT_BASELINE, color, true)
                : [];
            x += font?.advances[code] ?? 0;
            return drafts.map((draft) => ({ ...draft, layer: 1 + (draft.layer ?? 0), opacity }));
        });
    }

    private drawModel(component: Component, [left, top, right, bottom]: Rectangle): Draft[] {
        const { width, height } = this.interfaces.window;
        const [x, y] = [left + ((right - left) >> 1), top + ((bottom - top) >> 1)];
        const sprite = this.models.draw(component, [-x, -y, width - x, height - y]);
        return sprite ? [{ sprite, x, y, opacity: 255 - component.transparency }] : [];
    }

    private spriteOf(component: Component): Sprite | undefined {
        const { sprite: id, angle, outline, spriteShadow, flippedH, flippedV } = component;
        const plain = this.cache.sprites.get(id);
        const changes: [boolean, (sprite: Sprite) => Sprite][] = [
            [flippedH || flippedV, (sprite) => flipSprite(sprite, flippedH, flippedV)],
            [outline >= 1, (sprite) => outlineSprite(sprite, BLACK)],
            [outline >= 2, (sprite) => outlineSprite(sprite, WHITE)],
            [spriteShadow !== 0, (sprite) => shadeSprite(sprite, spriteShadow)],
            [angle !== 0, (sprite) => turnSprite(sprite, angle)],
        ];
        const wanted = changes.filter(([isWanted]) => isWanted);
        if (!plain || plain.pixels.length === 0 || wanted.length === 0) {
            return plain;
        }
        const key = [id, angle, outline, spriteShadow, flippedH, flippedV].join();
        return this.change(`sprite:${key}`, () =>
            wanted.reduce((sprite, [, change]) => change(sprite), plain),
        );
    }

    private change(key: string, create: () => Sprite): Sprite {
        let sprite = this.changed.get(key);
        if (!sprite) {
            this.changed.set(key, (sprite = create()));
        }
        return sprite;
    }

    private drawText(component: Component, bounds: Rectangle): Draft[] {
        const font = this.cache.fonts.get(component.font);
        if (!font || !component.text) {
            return [];
        }
        const [left, , right] = bounds;
        const { lines, baselines } = placeLines(component, font, bounds);
        const { color, shadowed, transparency, xAlign } = component;
        const opacity = 255 - transparency;
        return lines.flatMap((line, i) => {
            const spare = right - left - widthOf(font, line);
            let x = left + [0, spare >> 1, spare, 0][xAlign];
            // What is left over is shared by the spaces, except in the last line.
            const spaces = line.filter(({ code }) => code === SPACE).length;
            const extra =
                xAlign === JUSTIFIED && i < lines.length - 1 && spaces ? spare / spaces : 0;
            return line.flatMap((letter) => {
                const drafts = drawLetter(font, letter, x, baselines[i], color, shadowed);
                x += font.advances[letter.code] + (letter.code === SPACE ? extra : 0);
                return drafts.map((draft) => ({ ...draft, opacity }));
            });
        });
    }
}

const SPACE = 32;
const JUSTIFIED = 3;

/** For the number of items, from the top of the item. */
const COUNT_FONT = 494;
const COUNT_BASELINE = 9;
/** What large numbers are counted in: the unit, from where on, its letter and the colour. */
const COUNT_UNITS: [unit: number, least: number, letter: string, color: number][] = [
    [1_000_000, 10_000_000, "M", 0x00ff80],
    [1_000, 100_000, "K", 0xffffff],
    [1, -Infinity, "", 0xffff00],
];

const join = (a: Rectangle, b: Rectangle): Rectangle => [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
];

function fill([left, top, right, bottom]: Rectangle, color: number, opacity?: number): Draft {
    const stretch = [right - left, bottom - top] as const;
    return { sprite: PIXEL, x: left, y: top, stretch, color, opacity };
}

/** Where the bottoms of the letters of each line are. */
function placeLines(component: Component, font: Font, [left, top, right, bottom]: Rectangle) {
    const { text } = component;
    let { yAlign } = component;
    let lineHeight = component.lineHeight || font.ascent;
    const { above, below } = reachOf(font);
    const height = bottom - top;
    // Without room for a second line the text stays on one.
    const isSingle = height < lineHeight + above + below && height < lineHeight * 2;
    const lines = breakLines(font, text, isSingle ? Infinity : right - left);
    if (yAlign === JUSTIFIED && lines.length === 1) {
        yAlign = 1;
    }
    const spare = height - above - below - lineHeight * (lines.length - 1);
    let first = top + above;
    if (yAlign === 1) {
        first += Math.trunc(spare / 2);
    } else if (yAlign === 2) {
        first += spare;
    } else if (yAlign === JUSTIFIED) {
        const extra = Math.max(0, Math.trunc(spare / (lines.length + 1)));
        first += extra;
        lineHeight += extra;
    }
    return { lines, baselines: lines.map((_, i) => first + i * lineHeight) };
}

/** How far letters go above and below the line they are on. */
function reachOf({ letters, ascent }: Font): { above: number; below: number } {
    const drawn = letters.filter(({ pixelHeight }) => pixelHeight > 0);
    return {
        above: ascent - Math.min(...drawn.map(({ top }) => top)),
        below: Math.max(...drawn.map(({ top, pixelHeight }) => top + pixelHeight)) - ascent,
    };
}

function drawLetter(
    font: Font,
    { code, color, underline, strike }: Letter,
    x: number,
    baseline: number,
    usualColor: number,
    isShadowed: boolean,
): Draft[] {
    const letter = { sprite: font.letters[code], x, y: baseline - font.ascent, layer: 1 };
    const line = (y: number, color: number): Draft => ({
        ...fill([x, y, x + font.advances[code], y + 1], color),
        layer: 1,
    });
    return [
        ...(isShadowed ? [{ ...letter, x: x + 1, y: letter.y + 1, layer: 0, color: 0 }] : []),
        { ...letter, color: color ?? usualColor },
        ...(underline === undefined ? [] : [line(baseline + 1, underline)]),
        ...(strike === undefined ? [] : [line(baseline - Math.trunc(font.ascent * 0.3), strike)]),
    ];
}
