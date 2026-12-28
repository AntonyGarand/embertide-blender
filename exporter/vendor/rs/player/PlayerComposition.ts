/**
 * Canonical player-appearance ("composition") model — mirrors RuneLite's
 * `PlayerComposition` exactly.
 *
 * RuneLite exposes a single `getEquipmentIds()` array (one entry per
 * {@link KitType} slot) where each value encodes either an identity kit or an
 * item via two offsets:
 *
 * - `0`                 → nothing in that slot
 * - `KIT_OFFSET..ITEM_OFFSET-1` → identity-kit id (`value - KIT_OFFSET`)
 * - `>= ITEM_OFFSET`    → item id (`value - ITEM_OFFSET`)
 *
 * The browser builds the 3D model by iterating these slots the same way the
 * OSRS client does (see `PlayerModelLoader`), so this is a faithful 1:1 wire
 * copy of `PlayerComposition#getEquipmentIds()`. The live-stream protocol
 * ({@link ../../mapviewer/live/protocol}) re-exports these types.
 */

/** Offset added to identity-kit ids inside `equipmentIds`. */
export const KIT_OFFSET = 256;
/** Offset added to item ids inside `equipmentIds` (OSRS expanded the item space). */
export const ITEM_OFFSET = 2048;

/** Number of appearance slots (one per `KitType`). */
export const APPEARANCE_SLOT_COUNT = 12;

/**
 * Appearance slot order — matches RuneLite's `KitType` enum ordinals, which is
 * the order the client's player-update packet and `getEquipmentIds()` use.
 */
export const KIT_HEAD = 0;
export const KIT_CAPE = 1;
export const KIT_AMULET = 2;
export const KIT_WEAPON = 3;
export const KIT_TORSO = 4;
export const KIT_SHIELD = 5;
export const KIT_ARMS = 6;
export const KIT_LEGS = 7;
export const KIT_HAIR = 8;
export const KIT_HANDS = 9;
export const KIT_BOOTS = 10;
export const KIT_JAW = 11;

/** Indices into {@link PlayerAppearance.colors}. */
export const COLOR_SKIN = 0;
export const COLOR_HAIR = 1;
export const COLOR_TORSO = 2;
export const COLOR_LEGS = 3;
export const COLOR_FEET = 4;
export const COLOR_COUNT = 5;

/**
 * Full appearance / composition. Send this verbatim from the plugin:
 *
 * ```java
 * PlayerComposition c = player.getPlayerComposition();
 * appearance = new PlayerAppearance(
 *     c.getGender(),
 *     c.getEquipmentIds(),   // the raw 12-entry array
 *     c.getColors());        // the raw 5-entry array
 * ```
 *
 * - `gender`: 0 = male, 1 = female. Selects which worn-model variant the
 *   browser reads from each item.
 * - `equipmentIds`: length {@link APPEARANCE_SLOT_COUNT}; raw RuneLite values
 *   (kit / item offsets above). Pad missing trailing slots with 0.
 * - `colors`: length {@link COLOR_COUNT}; the palette look indices the player
 *   chose (skin/hair/top/bottom/feet). The browser resolves them via the
 *   client's `DESIGN_BODY_COLOR` / `DESIGN_HAIR_COLOR` tables.
 */
export interface PlayerAppearance {
    gender: number;
    equipmentIds: number[];
    colors: number[];
}

/**
 * Fallback appearance when a {@link PlayerState} arrives without one (older
 * plugin). All-zero `equipmentIds` means "no geometry", so the renderer falls
 * back to the 2D player marker rather than showing an empty player model.
 * Real plugins always send the full composition.
 */
export const DEFAULT_PLAYER_APPEARANCE: PlayerAppearance = {
    gender: 0,
    equipmentIds: new Array(APPEARANCE_SLOT_COUNT).fill(0),
    colors: [0, 0, 0, 0, 0],
};

/** Classify a raw equipmentId value. */
export function isKitId(value: number): boolean {
    return value >= KIT_OFFSET && value < ITEM_OFFSET;
}

export function isItemId(value: number): boolean {
    return value >= ITEM_OFFSET;
}

export function kitIdOf(value: number): number {
    return value - KIT_OFFSET;
}

export function itemIdOf(value: number): number {
    return value - ITEM_OFFSET;
}

/**
 * Legacy item offset used by `seq` (animation) hand-item fields. The seq
 * format predates the OSRS item-ID-space expansion and still encodes hand
 * items as `itemId + 512`, whereas modern {@link PlayerAppearance} equipmentIds
 * use {@link ITEM_OFFSET} (2048). The two are reconciled by
 * {@link withSeqHandItems}.
 */
export const SEQ_HAND_ITEM_OFFSET = 512;

/**
 * Apply a sequence's left/right hand-item overrides to an appearance,
 * returning a new (immutable) appearance. Mirrors the OSRS client, which
 * temporarily swaps the weapon/shield slots for the duration of an animation:
 *
 * - `leftHandItem`  → {@link KIT_WEAPON} (the viewer's screen-left hand =
 *   the character's right/weapon hand)
 * - `rightHandItem` → {@link KIT_SHIELD}
 *
 * Values use the seq's legacy encoding: `-1` = no override (leave the slot
 * as-is), `0` = hide the slot, `>= 512` = item id + 512, `256..511` = kit
 * id + 256. Item values are re-encoded to the modern `+2048` offset so the
 * result can be fed straight to {@link PlayerModelLoader}.
 */
export function withSeqHandItems(
    appearance: PlayerAppearance,
    leftHandItem: number,
    rightHandItem: number,
): PlayerAppearance {
    if (leftHandItem === -1 && rightHandItem === -1) {
        return appearance;
    }
    const equipmentIds = appearance.equipmentIds.slice();
    if (leftHandItem !== -1) {
        equipmentIds[KIT_WEAPON] = seqHandItemToEquipmentValue(leftHandItem);
    }
    if (rightHandItem !== -1) {
        equipmentIds[KIT_SHIELD] = seqHandItemToEquipmentValue(rightHandItem);
    }
    return { gender: appearance.gender, equipmentIds, colors: appearance.colors };
}

/** Convert a seq hand-item value (legacy `+512` item offset) to an equipmentId. */
function seqHandItemToEquipmentValue(seqValue: number): number {
    if (seqValue === 0) {
        return 0; // hide
    }
    if (seqValue >= SEQ_HAND_ITEM_OFFSET) {
        // Item: re-encode from +512 (seq) to +2048 (equipmentIds).
        return seqValue - SEQ_HAND_ITEM_OFFSET + ITEM_OFFSET;
    }
    // Kit (256..511) or a rare raw value — 256 offset is the same in both
    // encodings, so pass through unchanged.
    return seqValue;
}

/**
 * Normalise a possibly-absent/partial appearance off the wire into a complete,
 * renderer-safe {@link PlayerAppearance}. Pads `equipmentIds` to 12 and
 * `colors` to 5 so downstream index math never reads undefined.
 */
export function normaliseAppearance(appearance: PlayerAppearance | undefined): PlayerAppearance {
    if (!appearance) {
        return DEFAULT_PLAYER_APPEARANCE;
    }
    const equipmentIds = Array.from({ length: APPEARANCE_SLOT_COUNT }, (_, i) =>
        appearance.equipmentIds && appearance.equipmentIds[i] != null
            ? appearance.equipmentIds[i]
            : 0,
    );
    const colors = Array.from({ length: COLOR_COUNT }, (_, i) =>
        appearance.colors && appearance.colors[i] != null ? appearance.colors[i] : 0,
    );
    return {
        gender: appearance.gender === 1 ? 1 : 0,
        equipmentIds,
        colors,
    };
}
