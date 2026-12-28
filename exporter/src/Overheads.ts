import type { Hit, Recording } from "../vendor/mapviewer/replay/Recording";
import type { VisibleActor } from "../vendor/mapviewer/replay/ReplayPlayer";
import type { OverlayData, OverlayTrack } from "./OverlayTrack";
import { Part, PictureStore, textParts } from "./PictureStore";
import type { GameCache } from "./gameCache";
import { HitsplatType, resolveHitsplat } from "./overheadTypes";
import type { Sprite } from "./sprites";
import { UNITS_PER_TILE } from "./units";

const SMALL_FONT = 494;
const BOLD_FONT = 496;
const SKULL_ICONS = 439;
const PRAYER_ICONS = 440;
const SPEECH_COLOR = 0xffff00;

/** Pixels from the middle of the actor that the hitsplats showing at once are at. */
const HITSPLAT_PLACES: [x: number, y: number][] = [
    [0, 0],
    [0, 20],
    [-15, 10],
    [15, 10],
];
/** From the middle of a hitsplat to the bottom of its number. */
const HITSPLAT_TEXT_Y = 3;

/** Of bars and icons over the head, in tiles. */
const HEAD_GAP = 15 / UNITS_PER_TILE;
/** Between an actor and its overlays as seen from the camera, in tiles. */
const REACH_MARGIN = 1;
/** Height of an icon and the space under it, in pixels. */
const ICON_STEP = 25;

/**
 * Green and red bars by the number of steps they have. A recording doesn't tell
 * which bar an actor has, and nearly all have one of these.
 */
const USUAL_BARS: Record<number, number> = {
    40: 2,
    50: 16,
    60: 17,
    70: 12,
    80: 18,
    90: 66,
    100: 19,
    120: 20,
    140: 21,
    160: 22,
};
const SMALLEST_BAR = 0;

const BOSS_BAR = { width: 220, height: 18, top: 26 };
const BOSS_COLORS = { border: 0x1a1712, left: 0x009236, lost: 0x660f10, name: 0xff981f };

/** A white pixel, to make boxes of. */
const PIXEL: Sprite = {
    width: 1,
    height: 1,
    left: 0,
    top: 0,
    pixelWidth: 1,
    pixelHeight: 1,
    pixels: Uint8Array.of(255, 255, 255, 255),
};

/** What the client draws over actors: hitsplats, health bars, icons and speech. */
export class Overheads {
    /** The hit in each of an actor's places for hitsplats. */
    private readonly hitPlaces = new Map<string, (Hit | undefined)[]>();
    private readonly seen = new Set<Hit>();

    constructor(
        private readonly cache: GameCache,
        private readonly recording: Recording,
        private readonly pictures: PictureStore,
    ) {}

    add(track: OverlayTrack, tick: number, time: number, visible: VisibleActor): void {
        const { actor, sample, size } = visible;
        const { height, healthRatio, healthScale } = sample.pose;
        const tiles = height / UNITS_PER_TILE;
        // From the middle to the farthest corner, as parts of it can be anywhere in there.
        track.setHeight(tick, tiles, Math.hypot(size, size, tiles) / 2 + REACH_MARGIN);
        const show = (
            name: string,
            picture: number,
            at: OverlayData["at"],
            above = 0,
            x = 0,
            y = 0,
        ) => {
            if (picture !== -1) {
                track.show(tick, { name, picture, at, above, offset: [x, y] });
            }
        };

        this.hitsOf(actor.id, time).forEach((hit, place) => {
            if (hit) {
                const [x, y] = HITSPLAT_PLACES[place];
                show(`Hitsplat ${hit.amount}`, this.hitsplat(hit), "middle", 0, x, y);
            }
        });

        for (const { actor: speaker, text } of this.recording.speech.at(time)) {
            if (speaker === actor.id) {
                show("Speech", this.speech(text), "head");
            }
        }

        // From the head up: the health bar, the skull, then the others.
        let bottom = -2;
        if (healthRatio >= 0 && healthScale > 0) {
            const { picture, barHeight } = this.healthBar(healthRatio, healthScale);
            show("Health bar", picture, "head", HEAD_GAP, 0, bottom);
            bottom += barHeight + 2;
        }
        const icons = actor.headIcons.at(time);
        for (const [name, sprite, frame] of [
            ["Skull", SKULL_ICONS, icons?.skull ?? -1],
            ["Prayer", PRAYER_ICONS, icons?.prayer ?? -1],
            ...(icons?.others ?? []).map((icon) => ["Icon", ...icon] as const),
        ] as const) {
            if (frame !== -1) {
                show(name, this.icon(sprite, frame), "head", HEAD_GAP, 0, bottom);
                bottom += ICON_STEP;
            }
        }
    }

    /** The bar at the top of the screen, laid out much like the game's. */
    addBossBar(track: OverlayTrack, tick: number, time: number): void {
        const bar = this.recording.bossHp.at(time);
        if (!bar?.shown || bar.max <= 0) {
            return;
        }
        const name = bar.npcId >= 0 ? this.cache.npcTypes.load(bar.npcId).name : "";
        const picture = this.pictures.get(`boss:${name}:${bar.hp}/${bar.max}`, () => {
            const { width, height, top } = BOSS_BAR;
            const left = -width / 2;
            const box = (
                x: number,
                y: number,
                w: number,
                h: number,
                color: number,
                layer: number,
            ) => ({ sprite: PIXEL, x, y, stretch: [w, h], color, layer }) satisfies Part;
            const filled = Math.round((width * Math.min(bar.hp, bar.max)) / bar.max);
            const font = this.cache.fonts.get(BOLD_FONT);
            return [
                box(left - 2, top - 2, width + 4, height + 4, BOSS_COLORS.border, 0),
                box(left, top, width, height, BOSS_COLORS.lost, 1),
                ...(filled > 0 ? [box(left, top, filled, height, BOSS_COLORS.left, 2)] : []),
                ...(font && name && name !== "null"
                    ? textParts(font, name, 0, top - 6, BOSS_COLORS.name, 4)
                    : []),
                ...(font
                    ? textParts(font, `${bar.hp} / ${bar.max}`, 0, top + 14, 0xffffff, 4)
                    : []),
            ];
        });
        track.show(tick, {
            name: "Boss health",
            picture,
            at: "screen",
            above: 0,
            offset: [0, 0],
        });
    }

    private hitsOf(target: string, time: number): (Hit | undefined)[] {
        let places = this.hitPlaces.get(target);
        if (!places) {
            this.hitPlaces.set(target, (places = HITSPLAT_PLACES.map(() => undefined)));
        }
        places.forEach((hit, i) => {
            if (hit && hit.end <= time) {
                places[i] = undefined;
            }
        });
        for (const hit of this.recording.hits.at(time)) {
            if (hit.target !== target || this.seen.has(hit)) {
                continue;
            }
            this.seen.add(hit);
            // With all places taken it goes where one would leave first.
            let place = places.indexOf(undefined);
            if (place === -1) {
                place = places.reduce((best, h, i) => (h!.end < places[best]!.end ? i : best), 0);
            }
            places[place] = hit;
        }
        return places;
    }

    private hitsplat(hit: Hit): number {
        const type =
            resolveHitsplat(this.cache.hitsplats, hit.type, hit) ?? this.plainHitsplat(hit);
        const background = this.cache.sprites.get(type?.background ?? -1);
        if (!type || !background) {
            return -1;
        }
        const text = type.text.replace("%1", String(hit.amount));
        return this.pictures.get(`hit:${type.background}:${text}`, () => {
            const [middleX, middleY] = [background.width >> 1, background.height >> 1];
            const font = this.cache.fonts.get(type.font === -1 ? SMALL_FONT : type.font);
            return [
                { sprite: background, x: -middleX, y: -middleY, layer: 0 },
                ...(font
                    ? textParts(font, text, 0, HITSPLAT_TEXT_Y + type.textOffset, type.color, 2)
                    : []),
            ];
        });
    }

    /** For recordings that don't tell the type: blue for nothing, or else red. */
    private plainHitsplat({ amount }: Hit): HitsplatType | undefined {
        return this.cache.hitsplats.get(amount === 0 ? 26 : 28);
    }

    private healthBar(ratio: number, scale: number): { picture: number; barHeight: number } {
        const { healthBars, sprites } = this.cache;
        const id = USUAL_BARS[scale] ?? SMALLEST_BAR;
        const type = healthBars.get(id);
        const [front, back] = [sprites.get(type?.front ?? -1), sprites.get(type?.back ?? -1)];
        if (!front || !back) {
            return { picture: -1, barHeight: 0 };
        }
        const { width, height } = back;
        const part = Math.min(1, ratio / scale);
        const filled = ratio > 0 ? Math.max(1, Math.floor(width * part)) : 0;
        const picture = this.pictures.get(`bar:${id}:${filled}`, () => {
            const place = { x: -(width >> 1), y: -height };
            return [
                { sprite: back, ...place, layer: 0 },
                ...(filled > 0 ? [{ sprite: front, ...place, layer: 1, cutWidth: filled }] : []),
            ];
        });
        return { picture, barHeight: height };
    }

    private icon(id: number, frame: number): number {
        return this.pictures.get(`icon:${id}:${frame}`, () => {
            const sprite = this.cache.sprites.get(id, frame);
            return sprite ? [{ sprite, x: -(sprite.width >> 1), y: -sprite.height, layer: 0 }] : [];
        });
    }

    private speech(text: string): number {
        return this.pictures.get(`speech:${text}`, () => {
            const font = this.cache.fonts.get(BOLD_FONT);
            return font ? textParts(font, text, 0, 0, SPEECH_COLOR, 1) : [];
        });
    }
}
