/** What comes of an action from the menu of an object, or of someone. */
export interface Use {
    /** Animation, or -1 to just stand there; it repeats for as long as they are busy. */
    seq: number;
    /** Game ticks that it takes. */
    ticks: number;
    /** Sound when it is done. */
    sound: number;
    /** Floors up or down that one gets to. */
    rises: number;
}

type Rule = readonly [
    action: RegExp,
    use: Partial<Use>,
    /** Only for objects with names like this. */
    name?: RegExp,
];

const NOTHING = -1;
const USUAL: Use = { seq: NOTHING, ticks: 1, sound: NOTHING, rises: 0 };

/** Animations of tools, by the first word of their name. */
const AXES: Record<string, number> = {
    bronze: 879,
    iron: 877,
    steel: 875,
    black: 873,
    mithril: 871,
    adamant: 869,
    rune: 867,
    dragon: 2846,
    infernal: 2117,
    crystal: 8324,
    gilded: 8303,
    "3rd": 7264,
};
const PICKAXES: Record<string, number> = {
    bronze: 625,
    iron: 626,
    steel: 627,
    black: 3873,
    mithril: 629,
    adamant: 628,
    rune: 624,
    dragon: 7139,
    infernal: 4482,
    crystal: 8347,
    gilded: 8313,
    "3rd": 7283,
};
const USUAL_METAL = "rune";

const PICK_UP = { seq: 827, ticks: 2, sound: 2582 };
const REACH = { seq: 832, ticks: 2 };

/** The first one that fits counts. */
const RULES: readonly Rule[] = [
    [/^climb[- ]?up|^walk[- ]?up|^go[- ]?up/i, { ticks: 1, rises: 1 }, /stair/i],
    [/^climb[- ]?down|^walk[- ]?down|^go[- ]?down/i, { ticks: 1, rises: -1 }, /stair/i],
    [/^climb$/i, { ticks: 1, rises: 1 }, /stair/i],
    [/^climb[- ]?up/i, { seq: 828, ticks: 2, rises: 1 }],
    [/^climb[- ]?down/i, { seq: 827, ticks: 2, rises: -1 }],
    [/^climb$/i, { seq: 828, ticks: 2, rises: 1 }, /ladder/i],
    [/^climb|^jump|^cross/i, { seq: 839, ticks: 2 }],
    [/^open|^unlock/i, { seq: 536, sound: 52 }, /chest|coffin|sarcophagus|crate/i],
    [/^close|^shut|^lock/i, { seq: 535, sound: 51 }, /chest|coffin|sarcophagus|crate/i],
    [/^open/i, { seq: 538, sound: 58 }, /cupboard|wardrobe|drawer|closet/i],
    [/^close|^shut/i, { seq: 539, sound: 57 }, /cupboard|wardrobe|drawer|closet/i],
    [/^open/i, { sound: 67 }, /gate/i],
    [/^close|^shut/i, { sound: 66 }, /gate/i],
    [/^open/i, { sound: 91, seq: 827 }, /trapdoor|trap door|manhole/i],
    [/^close|^shut/i, { sound: 90, seq: 827 }, /trapdoor|trap door|manhole/i],
    [/^open/i, { sound: 62 }],
    [/^close|^shut/i, { sound: 60 }],
    [/^milk/i, { seq: 2305, ticks: 5, sound: 372 }],
    [/^shear/i, { seq: 893, ticks: 3 }],
    [/^pickpocket/i, { seq: 881, ticks: 2 }],
    [/^cook|^use[- ]?range/i, { seq: 896, ticks: 4, sound: 2577 }],
    [/^use/i, { seq: 896, ticks: 4, sound: 2577 }, /range|stove|oven/i],
    [/^smelt|^use/i, { seq: 899, ticks: 4, sound: 2725 }, /furnace/i],
    [/^smith|^use/i, { seq: 898, ticks: 5, sound: 3771 }, /anvil/i],
    [/^spin/i, { seq: 13138, ticks: 3 }],
    [/^fill/i, { seq: 895, ticks: 2 }],
    [/^light|^burn|^tend/i, { seq: 733, ticks: 4 }],
    [/^pray|^recharge|^worship/i, { seq: 645, ticks: 3 }],
    [/^pull|^operate|^activate/i, { seq: 834, ticks: 2, sound: 2400 }],
    [/^push|^squeeze/i, { seq: 810, ticks: 2 }],
    [/^dig/i, { seq: 830, ticks: 2 }],
    [/^eat|^drink/i, { seq: 829, ticks: 3 }],
    [/^small net|^net/i, { seq: 621, ticks: 8 }],
    [/^big net/i, { seq: 620, ticks: 8 }],
    [/^cage/i, { seq: 619, ticks: 8 }],
    [/^harpoon/i, { seq: 618, ticks: 8 }],
    [/^bait|^lure|^rod/i, { seq: 622, ticks: 8 }],
    [/^pick/i, PICK_UP],
    [/^take/i, PICK_UP],
    [/^search|^steal|^loot|^check|^collect|^deposit|^investigate/i, REACH],
];

/** What happens when someone chooses an action, with what they hold. */
export function useOf(action: string, name: string, held: string | undefined): Use {
    if (/^chop|^cut/i.test(action)) {
        return { ...USUAL, seq: toolSeq(AXES, /\baxe$/i, held), ticks: 8, sound: 2734 };
    }
    if (/^mine/i.test(action)) {
        return { ...USUAL, seq: toolSeq(PICKAXES, /pickaxe/i, held), ticks: 8, sound: 3600 };
    }
    const rule = RULES.find(([word, , of]) => word.test(action) && (!of || of.test(name)));
    return { ...USUAL, ...rule?.[1] };
}

/** That of the tool someone holds. Without one, they have a good one with them. */
function toolSeq(seqs: Record<string, number>, kind: RegExp, held = ""): number {
    const metal = held.split(" ")[0].toLowerCase();
    return (kind.test(held) ? seqs[metal] : undefined) ?? seqs[USUAL_METAL];
}
