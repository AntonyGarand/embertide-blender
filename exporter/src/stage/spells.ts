/** An effect on someone, and how high over the ground: in units. */
export interface OwnGraphic {
    effect: number;
    height: number;
}

export interface Spell {
    /** Animation without and with a staff. */
    seq: number;
    seqWithStaff: number;
    /** Effects: on who casts it, on its way, and on whom it hits. */
    cast: number;
    projectile: number;
    impact: number;
    /** Over the ground, in units. */
    impactHeight: number;
    maxHit: number;
    /** When it is cast, and when it hits. */
    sound: number;
    hitSound: number;
}

/** Of what someone who casts a spell has in their hands, in units. */
export const CAST_HEIGHT = 92;
const IMPACT_HEIGHT = 124;

const STRIKE = [711, 1162] as const;
const WAVE = [727, 1167] as const;
const SURGE = [7855, 7855] as const;
const ANCIENT = [1979, 1979] as const;

/** The effects of most spells come one after the other. */
const spell = (
    [seq, seqWithStaff]: readonly [number, number],
    cast: number,
    maxHit: number,
    [sound, hitSound]: [number, number],
): Spell => ({
    ...{ seq, seqWithStaff, cast, maxHit, sound, hitSound },
    projectile: cast + 1,
    impact: cast + 2,
    impactHeight: IMPACT_HEIGHT,
});
const barrage = (impact: number, maxHit: number, hitSound: number): Spell => ({
    ...{ seq: ANCIENT[0], seqWithStaff: ANCIENT[1], cast: -1, projectile: -1 },
    ...{ impact, impactHeight: 0, maxHit, sound: -1, hitSound },
});

/** By the names that the add-on lists. */
export const SPELLS: Record<string, Spell> = {
    windStrike: spell(STRIKE, 90, 2, [220, 221]),
    waterStrike: spell(STRIKE, 93, 4, [211, 212]),
    earthStrike: spell(STRIKE, 96, 6, [132, 133]),
    fireStrike: spell(STRIKE, 99, 8, [160, 161]),
    windBolt: spell(STRIKE, 117, 9, [218, 219]),
    waterBolt: spell(STRIKE, 120, 10, [209, 210]),
    earthBolt: spell(STRIKE, 123, 11, [130, 131]),
    fireBolt: spell(STRIKE, 126, 12, [157, 158]),
    windBlast: spell(STRIKE, 132, 13, [216, 217]),
    waterBlast: spell(STRIKE, 135, 14, [207, 208]),
    earthBlast: spell(STRIKE, 138, 15, [128, 129]),
    fireBlast: spell(STRIKE, 129, 16, [155, 156]),
    windWave: spell(WAVE, 158, 17, [222, 223]),
    waterWave: spell(WAVE, 161, 18, [213, 214]),
    earthWave: spell(WAVE, 164, 19, [134, 135]),
    fireWave: spell(WAVE, 155, 20, [162, 163]),
    windSurge: spell(SURGE, 1455, 21, [4028, 4027]),
    waterSurge: spell(SURGE, 1458, 22, [4030, 4029]),
    earthSurge: spell(SURGE, 1461, 23, [4025, 4026]),
    fireSurge: spell(SURGE, 1464, 24, [4032, 4031]),
    smokeBarrage: barrage(391, 27, 180),
    shadowBarrage: barrage(383, 28, 175),
    bloodBarrage: barrage(377, 29, 102),
    iceBarrage: barrage(369, 30, 168),
};
/** Tiles away that a spell can be cast from, and game ticks until the next one. */
export const SPELL_RANGE = 10;
export const SPELL_SPEED = 5;
