import type { GameCache } from "../gameCache";
import { shownNpc } from "../models";
import { WEAPON_SLOT, wornItems } from "./playerLook";
import type { AttackStep, Character, Look } from "./scenario";
import { FLIGHTS, type Flight } from "./flights";
import { CAST_HEIGHT, type OwnGraphic, SPELLS, SPELL_RANGE, SPELL_SPEED } from "./spells";
import { ATTACK_TYPES, type AttackType, PARAM, STAFF_CATEGORY, weaponOf } from "./weapons";

/** Combat levels of an NPC, in the order of its file. */
const STAT = { attack: 0, defence: 1, strength: 2, hitpoints: 3, ranged: 4, magic: 5 } as const;
const USUAL_SPEED = 4;
/** Within these, a weapon is held and not shot. */
const LONGEST_REACH = 2;
/** Of arrows and bolts, which characters don't list: those of rune. */
const AMMUNITION_STRENGTH = 49;

export interface Fighter {
    hitpoints: number;
    levels: Record<"attack" | "defence" | "strength" | "ranged" | "magic", number>;
    /** Of the settings in the game's files, all together. */
    bonus(param: number): number;
    isNpc: boolean;
    speed: number;
    /** Tiles; 1 for next to each other. */
    range: number;
    type: AttackType;
    seq: number;
    block: number;
    death: number;
    sounds: { attack: number; hit: number; block: number; death: number };
    projectile?: { effect: number; flight: Flight };
    cast?: OwnGraphic;
    impact?: OwnGraphic;
    /** What a staff with a spell of its own hits for, over a third of one's level. */
    power?: number;
    holdsStaff: boolean;
}

/** One attack, with all that shows of it. */
export interface Attack {
    type: AttackType;
    range: number;
    speed: number;
    seq: number;
    /** On who attacks, on its way, and on whom it hits. */
    cast?: OwnGraphic;
    projectile?: { effect: number; flight: Flight };
    impact?: OwnGraphic;
    maxHit: number;
    /** Of the attack itself, and of what it does to its target. */
    sound: number;
    hitSound: number;
}

export function fighterOf(
    cache: GameCache,
    look: Look,
    { hitpoints, level, attack, block, death, sounds }: Character,
): Fighter {
    if ("npc" in look) {
        const { stats, params } = shownNpc(cache, look.npc) ?? cache.npcTypes.load(look.npc);
        const bonus = (param: number) => numberOf(params?.get(param));
        return {
            hitpoints: hitpoints || stats[STAT.hitpoints],
            levels: {
                attack: stats[STAT.attack],
                defence: stats[STAT.defence],
                strength: stats[STAT.strength],
                ranged: stats[STAT.ranged],
                magic: stats[STAT.magic],
            },
            bonus,
            isNpc: true,
            speed: bonus(PARAM.speed) || USUAL_SPEED,
            range: 1,
            type: "crush",
            ...{ seq: attack, block, death },
            sounds: { ...sounds, block: NOTHING },
            holdsStaff: false,
        };
    }

    const items = [...wornItems(cache, look.player).values()];
    const held = wornItems(cache, look.player).get(WEAPON_SLOT);
    const weapon = weaponOf(held);
    const { projectile, cast, impact, power } = weapon;
    const bonus = (param: number) =>
        items.reduce((sum, item) => sum + numberOf(item.params?.get(param)), 0);
    const range = numberOf(held?.params?.get(PARAM.range)) || 1;
    const type = attackTypeOf(bonus, range);
    return {
        hitpoints: hitpoints || level,
        levels: { attack: level, defence: level, strength: level, ranged: level, magic: level },
        bonus,
        isNpc: false,
        speed: numberOf(held?.params?.get(PARAM.speed)) || USUAL_SPEED,
        range,
        type,
        seq:
            attack !== NOTHING ? attack : (weapon.attacks[type] ?? weapon.attacks.other ?? NOTHING),
        block: block !== NOTHING ? block : weapon.block,
        death: death !== NOTHING ? death : HUMAN_DEATH,
        sounds: {
            ...HUMAN_SOUNDS[look.player.female ? "female" : "male"],
            attack: weapon.sound,
            ...withoutNothing(sounds),
        },
        ...{ projectile, cast, impact, power },
        holdsStaff: held?.category === STAFF_CATEGORY,
    };
}

const NOTHING = -1;
const HUMAN_DEATH = 836;
const HUMAN_SOUNDS = {
    male: { hit: 513, block: 511, death: 512 },
    female: { hit: 506, block: 511, death: 505 },
};

/** Leaves out what wasn't chosen. */
export const withoutNothing = <T extends object>(choices: T): Partial<T> =>
    Object.fromEntries(Object.entries(choices).filter(([, id]) => id !== NOTHING)) as Partial<T>;

/** What a weapon is best at. */
function attackTypeOf(bonus: Fighter["bonus"], range: number): AttackType {
    const isShot = range > LONGEST_REACH;
    const types = isShot ? (["ranged", "magic"] as const) : (["slash", "stab", "crush"] as const);
    const bonusOf = (type: AttackType) => bonus(PARAM.attack + ATTACK_TYPES.indexOf(type));
    return types.reduce((best, type) => (bonusOf(type) > bonusOf(best) ? type : best), types[0]);
}

export function planAttack(fighter: Fighter, step: AttackStep | undefined): Attack {
    const spell = SPELLS[step?.spell ?? ""];
    const plan: Attack = spell
        ? {
              type: "magic",
              range: SPELL_RANGE,
              speed: SPELL_SPEED,
              seq: fighter.holdsStaff ? spell.seqWithStaff : spell.seq,
              cast: graphicOf(spell.cast, CAST_HEIGHT),
              projectile:
                  spell.projectile === NOTHING
                      ? undefined
                      : { effect: spell.projectile, flight: FLIGHTS.magic },
              impact: graphicOf(spell.impact, spell.impactHeight),
              maxHit: spell.maxHit,
              sound: spell.sound,
              hitSound: spell.hitSound,
          }
        : {
              ...fighter,
              maxHit: maxHitOf(fighter),
              sound: fighter.sounds.attack,
              hitSound: NOTHING,
          };
    if (!step) {
        return plan;
    }
    if (step.projectile !== NOTHING) {
        const flight = plan.projectile?.flight ?? FLIGHTS.magic;
        plan.projectile = { effect: step.projectile, flight };
        plan.range = Math.max(plan.range, SPELL_RANGE);
        plan.type = LONG_TYPES.includes(plan.type) ? plan.type : "magic";
    }
    plan.seq = step.seq !== NOTHING ? step.seq : plan.seq;
    plan.maxHit = step.maxHit !== NOTHING ? step.maxHit : plan.maxHit;
    return plan;
}

const graphicOf = (effect: number, height: number): OwnGraphic | undefined =>
    effect === NOTHING ? undefined : { effect, height };

const LONG_TYPES: AttackType[] = ["ranged", "magic"];

/** Of magic that comes from no staff or spell that is known. */
const USUAL_POWER = -5;

/** The most that a fighter can hit for with what they wear, without potions or prayers. */
function maxHitOf({ type, levels, bonus, projectile, isNpc, power }: Fighter): number {
    if (type === "magic") {
        return Math.max(1, Math.floor(levels.magic / 3) + (power ?? USUAL_POWER));
    }
    const isRanged = type === "ranged";
    let strength = bonus(isRanged ? PARAM.rangedStrength : PARAM.strength);
    if (isRanged && !isNpc && projectile && strength === 0) {
        strength = AMMUNITION_STRENGTH;
    }
    const level = effective(isRanged ? levels.ranged : levels.strength, isNpc);
    return Math.max(1, Math.floor((level * (strength + 64) + 320) / 640));
}

const effective = (level: number, isNpc: boolean) => level + (isNpc ? 9 : 8);

/** What a hit does; `random` gives numbers from 0 to 1. */
export function rollDamage(
    attack: Attack,
    fighter: Fighter,
    target: Fighter,
    random: () => number,
): number {
    const index = ATTACK_TYPES.indexOf(attack.type);
    const { attack: melee, ranged, magic } = fighter.levels;
    const level = attack.type === "magic" ? magic : attack.type === "ranged" ? ranged : melee;
    const offence = effective(level, fighter.isNpc) * (attackBonus(fighter, index) + 64);
    const guard = attack.type === "magic" ? target.levels.magic : target.levels.defence;
    const defence = effective(guard, target.isNpc) * (target.bonus(PARAM.defence + index) + 64);
    const chance =
        offence > defence ? 1 - (defence + 2) / (2 * (offence + 1)) : offence / (2 * (defence + 1));
    return random() < chance ? Math.floor(random() * (attack.maxHit + 1)) : 0;
}

/** Game ticks from an attack to its hit, by the way it travels. */
export function hitDelay({ type, projectile }: Attack, tiles: number, isNpc: boolean): number {
    // Players come after NPCs in every tick, so what they do shows in the next one.
    const turn = isNpc ? 0 : 1;
    if (type === "magic") {
        return turn + 1 + Math.floor((1 + tiles) / 3);
    }
    if (type === "ranged") {
        const isThrown = projectile?.flight === FLIGHTS.thrown;
        return turn + 1 + Math.floor((isThrown ? tiles : 3 + tiles) / 6);
    }
    return turn;
}

const attackBonus = ({ bonus }: Fighter, index: number) => bonus(PARAM.attack + index);

const numberOf = (value: unknown) => (typeof value === "number" ? value : 0);
