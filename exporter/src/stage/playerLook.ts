import type { ObjType } from "../../vendor/rs/config/objtype/ObjType";
import {
    APPEARANCE_SLOT_COUNT,
    ITEM_OFFSET,
    KIT_ARMS,
    KIT_BOOTS,
    KIT_HAIR,
    KIT_HANDS,
    KIT_JAW,
    KIT_LEGS,
    KIT_OFFSET,
    KIT_TORSO,
    KIT_WEAPON,
} from "../../vendor/rs/player/PlayerComposition";
import type { AppearanceChange } from "../../vendor/mapviewer/replay/Recording";
import type { GameCache } from "../gameCache";
import type { PlayerLook } from "./scenario";

export const WEAPON_SLOT = KIT_WEAPON;

/** Parts of the body of a new player, by the slot that hides them. */
const BODIES = {
    male: [
        [KIT_HAIR, 0],
        [KIT_JAW, 10],
        [KIT_TORSO, 18],
        [KIT_ARMS, 26],
        [KIT_HANDS, 33],
        [KIT_LEGS, 36],
        [KIT_BOOTS, 42],
    ],
    female: [
        [KIT_HAIR, 45],
        [KIT_TORSO, 56],
        [KIT_ARMS, 61],
        [KIT_HANDS, 67],
        [KIT_LEGS, 70],
        [KIT_BOOTS, 79],
    ],
} as const;

/** The slot an item goes in, or -1; and those it takes up besides that. */
export const slotOf = ({ op13 }: ObjType): number => op13;
const hiddenBy = ({ op14, op27 }: ObjType): number[] => [op14, op27].filter((slot) => slot !== -1);

/** What a player wears, by slot. The last one counts if several go in the same. */
export function wornItems({ objTypes }: GameCache, { items }: PlayerLook): Map<number, ObjType> {
    const worn = new Map<number, ObjType>();
    for (const id of items) {
        const item = objTypes.load(id);
        const slot = slotOf(item);
        if (slot === -1) {
            continue;
        }
        // A bow leaves no hand for a shield, and the other way round.
        for (const [other, { op14 }] of worn) {
            if (hiddenBy(item).includes(other) || op14 === slot) {
                worn.delete(other);
            }
        }
        worn.set(slot, item);
    }
    return worn;
}

export function appearanceOf(cache: GameCache, look: PlayerLook): AppearanceChange {
    const equipmentIds: number[] = new Array(APPEARANCE_SLOT_COUNT).fill(0);
    for (const [slot, kit] of BODIES[look.female ? "female" : "male"]) {
        const chosen = slot === KIT_HAIR ? look.hair : slot === KIT_JAW ? look.beard : -1;
        equipmentIds[slot] = KIT_OFFSET + (chosen === -1 ? kit : chosen);
    }
    const worn = wornItems(cache, look);
    for (const item of worn.values()) {
        hiddenBy(item).forEach((slot) => (equipmentIds[slot] = 0));
    }
    for (const [slot, { id }] of worn) {
        equipmentIds[slot] = ITEM_OFFSET + id;
    }
    const { colors } = look;
    const gender = look.female ? 1 : 0;
    return {
        gender,
        equipmentIds,
        colors,
        npcId: -1,
        key: JSON.stringify([gender, equipmentIds, colors]),
    };
}
