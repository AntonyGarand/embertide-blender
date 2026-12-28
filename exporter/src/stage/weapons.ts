import type { ObjType } from "../../vendor/rs/config/objtype/ObjType";
import type { Stance } from "./scenario";

/** What the game's files say about items and NPCs, by the number of the setting. */
export const PARAM = {
    /** The first of the bonuses for attack, and for defence. */
    attack: 0,
    defence: 5,
    strength: 10,
    rangedStrength: 12,
    range: 13,
    speed: 14,
} as const;

/** Ways to attack, in the order of the bonuses for them. */
export const ATTACK_TYPES = ["stab", "slash", "crush", "magic", "ranged"] as const;
export type AttackType = (typeof ATTACK_TYPES)[number];

/** How something flies: client ticks before it does and for each tile, and its heights. */
export interface Flight {
    delay: number;
    extra: number;
    ticksPerTile: number;
    startHeight: number;
    endHeight: number;
    slope: number;
    startOffset: number;
}

/** The first and last height of what is thrown, shot or cast, in units. */
const flight = (
    delay: number,
    extra: number,
    ticksPerTile: number,
    slope: number,
    [startHeight, endHeight]: [number, number],
    startOffset: number,
): Flight => ({ delay, extra, ticksPerTile, slope, startHeight, endHeight, startOffset });

export const FLIGHTS = {
    arrow: flight(41, 5, 5, 15, [160, 144], 11),
    bolt: flight(41, 5, 5, 5, [152, 144], 11),
    thrown: flight(32, 5, 5, 15, [160, 144], 11),
    magic: flight(51, -5, 10, 16, [172, 124], 64),
} as const;

export interface Weapon {
    stance: Stance;
    /** Animations by the way it is used; the one for "other" counts for all others. */
    attacks: Partial<Record<AttackType | "other", number>>;
    block: number;
    sound: number;
    /** What it shoots or throws, and how that flies. */
    projectile?: { effect: number; flight: Flight };
}

/** Animations of the game, by id. They come without names in its files. */
const HUMAN: Stance = {
    idle: 808,
    turnLeft: 823,
    turnRight: 823,
    walk: 819,
    walkBack: 820,
    walkLeft: 821,
    walkRight: 822,
    run: 824,
};
const POLEARM: Stance = {
    idle: 813,
    turnLeft: 1209,
    turnRight: 1209,
    walk: 1205,
    walkBack: 1206,
    walkLeft: 1207,
    walkRight: 1208,
    run: 1210,
};

/** For weapons that look the same in every direction. */
const steady = (idle: number, walk: number, run: number): Stance => ({
    ...HUMAN,
    idle,
    walk,
    walkBack: walk,
    walkLeft: walk,
    walkRight: walk,
    run,
});

const UNARMED_BLOCK = 424;
const ARROW = 15;
const BOLT = 27;
const KNIFE = 214;
const CHINCHOMPA = 908;

export const UNARMED: Weapon = {
    stance: HUMAN,
    attacks: { other: 422 },
    block: UNARMED_BLOCK,
    sound: 2566,
};
const STAFF: Weapon = { stance: POLEARM, attacks: { other: 419 }, block: 420, sound: 2556 };
const SWORD: Weapon = {
    stance: HUMAN,
    attacks: { stab: 386, other: 390 },
    block: 388,
    sound: 2500,
};
const DAGGER: Weapon = { ...SWORD, sound: 2549 };
const MACE: Weapon = {
    stance: HUMAN,
    attacks: { stab: 400, other: 401 },
    block: 403,
    sound: 2508,
};
const HALBERD: Weapon = {
    stance: POLEARM,
    attacks: { stab: 428, other: 440 },
    block: 430,
    sound: 2533,
};
const TWO_HANDED: Weapon = {
    stance: steady(2561, 2562, 2563),
    attacks: { crush: 406, other: 407 },
    block: 410,
    sound: 2503,
};
const GODSWORD: Weapon = {
    stance: {
        ...steady(7053, 7052, 7043),
        turnLeft: 7044,
        turnRight: 7044,
        walkLeft: 7048,
        walkRight: 7047,
    },
    attacks: { crush: 7054, other: 7045 },
    block: 7056,
    sound: 2503,
};
const BOW: Weapon = {
    stance: HUMAN,
    attacks: { other: 426 },
    block: UNARMED_BLOCK,
    sound: 2702,
    projectile: { effect: ARROW, flight: FLIGHTS.arrow },
};

/** By the category that the game's files give an item. */
const WEAPONS = new Map<number, Weapon>([
    [1, STAFF],
    [21, SWORD],
    [25, DAGGER],
    [26, MACE],
    [39, MACE],
    [35, { stance: HUMAN, attacks: { slash: 395, other: 401 }, block: 397, sound: 2498 }],
    [67, { stance: HUMAN, attacks: { other: 400 }, block: 397, sound: 1611 }],
    [36, { ...HALBERD, attacks: { stab: 381, slash: 380, other: 382 }, block: 383, sound: 2554 }],
    [66, HALBERD],
    [273, HALBERD],
    [61, TWO_HANDED],
    [65, { stance: HUMAN, attacks: { stab: 1067, other: 393 }, block: 424, sound: 2548 }],
    [150, { stance: steady(808, 1660, 1661), attacks: { other: 1658 }, block: 1659, sound: 2720 }],
    [1193, { stance: { ...HUMAN, idle: 8057 }, attacks: { other: 8056 }, block: 435, sound: 2524 }],
    [
        1014,
        { stance: steady(7508, 7510, 7509), attacks: { other: 7511 }, block: 7512, sound: 2508 },
    ],
    [64, BOW],
    [106, BOW],
    [
        37,
        {
            stance: { ...HUMAN, idle: 4591, walk: 4226, walkBack: 4227, run: 4228 },
            attacks: { other: 7552 },
            block: UNARMED_BLOCK,
            sound: 2695,
            projectile: { effect: BOLT, flight: FLIGHTS.bolt },
        },
    ],
    [
        24,
        {
            stance: HUMAN,
            attacks: { other: 929 },
            block: UNARMED_BLOCK,
            sound: 2707,
            projectile: { effect: KNIFE, flight: FLIGHTS.thrown },
        },
    ],
    [
        567,
        {
            stance: steady(7220, 7223, 7221),
            attacks: { other: 7555 },
            block: 7219,
            sound: 2699,
            projectile: { effect: BOLT, flight: FLIGHTS.bolt },
        },
    ],
    [
        572,
        {
            stance: steady(3175, 3177, 3178),
            attacks: { other: 7618 },
            block: 3176,
            sound: 359,
            projectile: { effect: CHINCHOMPA, flight: FLIGHTS.thrown },
        },
    ],
    [586, { stance: steady(5246, 5245, 824), attacks: { other: 5247 }, block: 388, sound: 733 }],
]);

/** What goes with a weapon; without one, with bare hands. */
export function weaponOf(item: ObjType | undefined): Weapon {
    if (!item) {
        return UNARMED;
    }
    return /godsword/i.test(item.name) ? GODSWORD : (WEAPONS.get(item.category) ?? UNARMED);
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
