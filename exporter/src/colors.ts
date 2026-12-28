export type Rgb = readonly [number, number, number];

/** sRGB of a packed 16-bit colour: 6 bits hue, 3 saturation, 7 lightness. */
export function hslToRgb(hsl: number): Rgb {
    const hue = (hsl >> 10) / 64 + 1 / 128;
    const saturation = ((hsl >> 7) & 7) / 8 + 1 / 16;
    const lightness = (hsl & 127) / 128;

    let pure: Rgb;
    if (hue < 1 / 3) {
        pure = [6 * (1 / 3 - hue), 6 * hue, 0];
    } else if (hue < 2 / 3) {
        pure = [0, 6 * (2 / 3 - hue), 6 * (hue - 1 / 3)];
    } else {
        pure = [6 * (hue - 2 / 3), 0, 6 * (1 - hue)];
    }
    const channel = (value: number) => {
        const tinted = 2 * saturation * Math.min(value, 1) + 1 - saturation;
        const lit =
            lightness < 0.5
                ? lightness * tinted
                : (1 - lightness) * tinted + 2 * lightness - 1;
        return Math.round(255 * Math.max(0, Math.min(1, lit)));
    };
    return [channel(pure[0]), channel(pure[1]), channel(pure[2])];
}

const palette: Rgb[] = [];

export function paletteColor(hsl: number): Rgb {
    const index = hsl & 0xffff;
    return (palette[index] ??= hslToRgb(index));
}

export const WHITE: Rgb = [255, 255, 255];

/** How bright a lit corner of a textured face is; there is no colour to it. */
export function textureLight(light: number): Rgb {
    const value = Math.min(255, (light & 127) * 2);
    return [value, value, value];
}
