import type { ObjType } from "../../vendor/rs/config/objtype/ObjType";
import { FLIGHTS, type Flight } from "./flights";
import type { Stance } from "./scenario";
import type { OwnGraphic } from "./spells";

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

export interface Weapon {
    stance: Stance;
    /** Animations by the way it is used; the one for "other" counts for all others. */
    attacks: Partial<Record<AttackType | "other", number>>;
    block: number;
    sound: number;
    /** What it shoots or throws, and how that flies. */
    projectile?: { effect: number; flight: Flight };
    /** What shows on who uses it, and on whom it hits. */
    cast?: OwnGraphic;
    impact?: OwnGraphic;
    /** Of a staff with a spell of its own: what it hits for over a third of one's level. */
    power?: number;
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
const ZAMORAKIAN: Stance = {
    idle: 1713,
    turnLeft: 1702,
    turnRight: 1702,
    walk: 1703,
    walkBack: 1704,
    walkLeft: 1706,
    walkRight: 1705,
    run: 1707,
};
const CROSSBOW_STANCE: Stance = { ...HUMAN, idle: 4591, walk: 4226, walkBack: 4227, run: 4228 };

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

const SILENCE = -1;
const UNARMED_BLOCK = 424;
const RUNE_ARROW = 15;
const BOLT = 27;
const CHINCHOMPA = 908;
/** Over the ground, in units. */
const HAND_HEIGHT = 92;
const CHEST_HEIGHT = 124;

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
const AXE: Weapon = {
    stance: HUMAN,
    attacks: { slash: 395, other: 401 },
    block: 397,
    sound: 2498,
};
const HALBERD: Weapon = {
    stance: POLEARM,
    attacks: { stab: 428, other: 440 },
    block: 430,
    sound: 2533,
};
const SPEAR: Weapon = {
    stance: POLEARM,
    attacks: { stab: 381, slash: 380, other: 382 },
    block: 383,
    sound: 2554,
};
const TWO_HANDED: Weapon = {
    stance: steady(2561, 2562, 2563),
    attacks: { crush: 406, other: 407 },
    block: 410,
    sound: 2503,
};
const CLAWS: Weapon = {
    stance: HUMAN,
    attacks: { stab: 1067, other: 393 },
    block: UNARMED_BLOCK,
    sound: 2548,
};
const BANNER: Weapon = {
    stance: {
        idle: 1421,
        walk: 1422,
        walkBack: 1423,
        walkLeft: 1424,
        walkRight: 1425,
        turnLeft: 1426,
        turnRight: 1426,
        run: 1427,
    },
    attacks: { other: 1428 },
    block: 1429,
    sound: 2556,
};
const BOW: Weapon = {
    stance: HUMAN,
    attacks: { other: 426 },
    block: UNARMED_BLOCK,
    sound: 2702,
    projectile: { effect: RUNE_ARROW, flight: FLIGHTS.arrow },
};
const CROSSBOW: Weapon = {
    stance: CROSSBOW_STANCE,
    attacks: { other: 7552 },
    block: UNARMED_BLOCK,
    sound: 2695,
    projectile: { effect: BOLT, flight: FLIGHTS.bolt },
};
const THROWN: Weapon = {
    stance: HUMAN,
    attacks: { other: 929 },
    block: UNARMED_BLOCK,
    sound: 2707,
    projectile: { effect: 214, flight: FLIGHTS.thrown },
};

/** The one of what spells are cast with, rather than with bare hands. */
export const STAFF_CATEGORY = 1;

/** By the category that the game's files give an item. */
const BY_CATEGORY = new Map<number, Weapon>([
    [STAFF_CATEGORY, STAFF],
    [21, SWORD],
    [24, THROWN],
    [25, DAGGER],
    [26, MACE],
    [35, AXE],
    [36, SPEAR],
    [37, CROSSBOW],
    [39, MACE],
    [42, BANNER],
    [61, TWO_HANDED],
    [64, BOW],
    [65, CLAWS],
    [66, HALBERD],
    [67, { stance: HUMAN, attacks: { other: 400 }, block: 397, sound: 1611 }],
    [92, MACE],
    [106, BOW],
    [150, { stance: steady(808, 1660, 1661), attacks: { other: 1658 }, block: 1659, sound: 2720 }],
    [273, HALBERD],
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
    [975, CROSSBOW],
    [
        1014,
        { stance: steady(7508, 7510, 7509), attacks: { other: 7511 }, block: 7512, sound: 2508 },
    ],
    [1193, { stance: { ...HUMAN, idle: 8057 }, attacks: { other: 8056 }, block: 435, sound: 2524 }],
    [1588, SPEAR],
    [2418, { ...DAGGER, attacks: { other: 13763 } }],
    [2447, { ...MACE, stance: steady(14248, 14245, 14246), attacks: { other: 14244 } }],
    [
        2543,
        {
            stance: { ...steady(15118, 15119, 15121), walkBack: 15120 },
            attacks: { other: 15122 },
            block: 15133,
            sound: 2508,
        },
    ],
    [
        2544,
        {
            stance: { ...steady(15135, 15136, 15138), walkBack: 15137 },
            attacks: { other: 15139 },
            block: 15141,
            sound: SILENCE,
        },
    ],
]);

/** A staff that has a spell of its own, with effects that come one after the other. */
const poweredStaff = (
    [cast, projectile, impact]: [number, number, number],
    power: number,
    changes: Partial<Weapon> = {},
): Weapon => ({
    ...STAFF,
    attacks: { other: 1167 },
    sound: SILENCE,
    projectile: { effect: projectile, flight: FLIGHTS.magic },
    cast: { effect: cast, height: HAND_HEIGHT },
    impact: { effect: impact, height: CHEST_HEIGHT },
    power,
    ...changes,
});

/** Weapons that aren't used like others of their category, by what is in their name. */
const BY_NAME: readonly (readonly [name: RegExp, weapon: Weapon])[] = [
    [
        /godsword/i,
        {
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
        },
    ],
    [/trident of the seas/i, poweredStaff([1251, 1252, 1253], -5)],
    [/trident of the swamp/i, poweredStaff([665, 1040, 1042], -2)],
    [/sanguinesti staff/i, poweredStaff([1540, 1539, 1541], -1)],
    [
        /tumeken's shadow/i,
        poweredStaff([2125, 2126, 2127], 1, {
            stance: { ...ZAMORAKIAN, idle: 9494 },
            attacks: { other: 9493 },
            sound: 6409,
        }),
    ],
    [
        /warped sceptre/i,
        poweredStaff([2567, 2569, 2568], -8, { stance: HUMAN, attacks: { other: 10501 } }),
    ],
    [/^(crystal|corrupted) staff/i, poweredStaff([1719, 1720, 1721], -5)],
    [
        /nightmare staff/i,
        { ...STAFF, stance: { ...POLEARM, idle: 4504 }, attacks: { other: 4505 } },
    ],
    [/ahrim's staff/i, { ...STAFF, attacks: { other: 2078 }, block: 2079 }],
    [/blowpipe/i, { ...THROWN, attacks: { other: 5061 }, sound: 2696 }],
    [
        /elder maul/i,
        { stance: steady(7518, 7520, 7519), attacks: { other: 7516 }, block: 7517, sound: 2508 },
    ],
    [
        /granite maul/i,
        { stance: steady(1662, 1663, 1664), attacks: { other: 1665 }, block: 1666, sound: 2714 },
    ],
    [
        /abyssal bludgeon/i,
        { stance: steady(1652, 3293, 2847), attacks: { other: 3298 }, block: 1666, sound: 2508 },
    ],
    [
        /abyssal dagger/i,
        {
            ...DAGGER,
            stance: { ...HUMAN, idle: 3296 },
            attacks: { stab: 3297, other: 3294 },
            block: 3295,
        },
    ],
    [
        /dharok's greataxe/i,
        {
            stance: steady(2065, 2064, 11466),
            attacks: { crush: 2067, other: 2066 },
            block: UNARMED_BLOCK,
            sound: 1319,
        },
    ],
    [
        /verac's flail/i,
        { stance: steady(2061, 2060, 824), attacks: { other: 2062 }, block: 2063, sound: 2508 },
    ],
    [/guthan's warspear/i, { ...SPEAR, attacks: { stab: 2080, slash: 2081, other: 2082 } }],
    [/torag's hammers/i, { ...MACE, attacks: { other: 2068 } }],
    [
        /karil's crossbow/i,
        { ...CROSSBOW, stance: steady(2074, 2076, 2077), attacks: { other: 2075 } },
    ],
    [
        /zamorakian spear/i,
        {
            stance: ZAMORAKIAN,
            attacks: { stab: 1711, slash: 1712, other: 1710 },
            block: 1709,
            sound: 2554,
        },
    ],
    [/dragon hunter lance/i, { ...SPEAR, attacks: { stab: 8288, slash: 8289, other: 8290 } }],
    [/ghrazi rapier/i, { ...SWORD, attacks: { stab: 8145, other: 390 } }],
    [/osmumten's fang/i, { ...SWORD, attacks: { stab: 9471, other: 390 } }],
    [/inquisitor's mace/i, { ...MACE, attacks: { stab: 400, other: 4503 } }],
    [
        /soulreaper axe/i,
        {
            ...AXE,
            stance: steady(10169, 10170, 11170),
            attacks: { crush: 10172, other: 10171 },
        },
    ],
    [
        /felling axe/i,
        { ...AXE, stance: steady(10598, 10599, 10600), attacks: { other: 10602 }, block: 10603 },
    ],
    [/macuahuitl/i, { ...MACE, attacks: { other: 10989 } }],
    [/mjolnir/i, STAFF],
    [/boxing gloves/i, { ...CLAWS, stance: steady(3677, 3680, 824), attacks: { other: 3678 } }],
    [
        /rubber chicken/i,
        { stance: steady(1832, 1830, 1831), attacks: { other: 1833 }, block: 1834, sound: 2257 },
    ],
    [/banner|vexillum/i, BANNER],
    [
        /venator bow/i,
        {
            ...BOW,
            stance: steady(9857, 9859, 9860),
            attacks: { other: 9858 },
            sound: 6797,
            projectile: { effect: 2291, flight: FLIGHTS.arrow },
        },
    ],
    [
        /bow of faerdhinen/i,
        { ...BOW, sound: 1352, projectile: { effect: 1887, flight: FLIGHTS.arrow } },
    ],
    [
        /crystal bow|corrupted bow/i,
        { ...BOW, sound: 1352, projectile: { effect: 249, flight: FLIGHTS.arrow } },
    ],
    [
        /atlatl/i,
        {
            ...THROWN,
            attacks: { other: 11057 },
            projectile: { effect: 2795, flight: FLIGHTS.thrown },
        },
    ],
];

/** What flies when something is thrown, by its metal. */
const THROWN_EFFECTS: readonly (readonly [name: RegExp, effects: Record<string, number>])[] = [
    [
        / dart/i,
        {
            bronze: 226,
            iron: 227,
            steel: 228,
            black: 34,
            mithril: 229,
            adamant: 230,
            rune: 231,
            amethyst: 1936,
            dragon: 1122,
        },
    ],
    [
        / knife/i,
        {
            bronze: 212,
            iron: 213,
            steel: 214,
            black: 215,
            mithril: 216,
            adamant: 217,
            rune: 218,
            dragon: 28,
        },
    ],
    [
        / thrownaxe/i,
        {
            bronze: 36,
            iron: 35,
            steel: 37,
            mithril: 38,
            adamant: 39,
            rune: 41,
            dragon: 1319,
        },
    ],
];

/** What goes with a weapon; without one, with bare hands. */
export function weaponOf(item: Pick<ObjType, "name" | "category"> | undefined): Weapon {
    if (!item) {
        return UNARMED;
    }
    const special = BY_NAME.find(([name]) => name.test(item.name))?.[1];
    return special ?? withOwnProjectile(BY_CATEGORY.get(item.category) ?? UNARMED, item.name);
}

function withOwnProjectile(weapon: Weapon, name: string): Weapon {
    const effects = THROWN_EFFECTS.find(([kind]) => kind.test(name))?.[1];
    const effect = effects?.[name.split(" ")[0].toLowerCase()];
    return weapon.projectile && effect !== undefined
        ? { ...weapon, projectile: { ...weapon.projectile, effect } }
        : weapon;
}
