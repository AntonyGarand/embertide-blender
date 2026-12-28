/**
 * Player-appearance ("look") colour tables — copied verbatim from the OSRS
 * client (`PlayerEntity`/`PlayerComposition`). These are the exact HSL face
 * colours the renderer recolours body-part + equipment models with.
 *
 * `colors[i]` from {@link ./PlayerComposition} selects an entry in
 * `DESIGN_BODY_COLOR[i]` (index 0 is the "default" the models are authored
 * with, so the client recolours `DESIGN_BODY_COLOR[i][0] → DESIGN_BODY_COLOR[i][chosen]`).
 * Hair (`colors[1]`) additionally uses {@link DESIGN_HAIR_COLOR}.
 *
 * Do not edit these by hand — they are stable client constants.
 */

// prettier-ignore
export const DESIGN_HAIR_COLOR: number[] = [
    9104, 10275, 7595, 3610, 7975, 8526, 918, 38802,
    24466, 10145, 58654, 5027, 1457, 16565, 34991, 25486,
];

/**
 * Per-colour-type look palettes. Index into the outer array by colour type
 * (0=skin, 1=hair, 2=torso/top, 3=legs/bottom, 4=feet); index into the inner
 * array by the chosen look value.
 */
// prettier-ignore
export const DESIGN_BODY_COLOR: number[][] = [
    // skin
    [6798, 107, 10283, 16, 4797, 7744, 5799, 4634, 33697, 22433, 2983, 54193],
    // hair
    [8741, 12, 64030, 43162, 7735, 8404, 1701, 38430, 24094, 10153, 56621, 4783, 1341, 16578, 35003, 25239],
    // torso (top)
    [25238, 8742, 12, 64030, 43162, 7735, 8404, 1701, 38430, 24094, 10153, 56621, 4783, 1341, 16578, 35003],
    // legs (bottom)
    [4626, 11146, 6439, 12, 4758, 10270],
    // feet
    [4550, 4537, 5681, 5673, 5790, 6806, 8076, 4574],
];

/**
 * Resolve a (type, lookIndex) pair to the concrete HSL recolour TARGET. The
 * matching "from" (default) colour is {@link defaultColor}. Out-of-range
 * indices clamp to 0, which means "no recolour" (keeps the authored colour).
 */
export function resolvePlayerColor(type: number, lookIndex: number): number {
    const palette = DESIGN_BODY_COLOR[type];
    if (!palette || palette.length === 0) {
        return 0;
    }
    if (lookIndex < 0 || lookIndex >= palette.length) {
        lookIndex = 0;
    }
    return palette[lookIndex];
}

/** The default (index-0) HSL colour for a type — the "from" of the recolour. */
export function defaultColor(type: number): number {
    const palette = DESIGN_BODY_COLOR[type];
    return palette && palette.length > 0 ? palette[0] : 0;
}

export const PLAYER_COLOR_TYPES = DESIGN_BODY_COLOR.length;
