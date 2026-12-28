import type { PlayerAppearance } from "../../rs/player/PlayerComposition";

export type { PlayerAppearance };

export type Target = "player" | number;

export interface Position {
    x: number;
    y: number;
    level: number;
    offsetX?: number;
    offsetY?: number;
}

export interface SpotAnimState {
    id: number;
    delay: number;
    height: number;
}

// Appearance / composition types + constants are defined in the neutral
// rs/player layer (so the model builder doesn't depend on the transport) and
// re-exported here as the wire contract.
export {
    APPEARANCE_SLOT_COUNT,
    COLOR_COUNT,
    COLOR_FEET,
    COLOR_HAIR,
    COLOR_LEGS,
    COLOR_SKIN,
    COLOR_TORSO,
    DEFAULT_PLAYER_APPEARANCE,
    ITEM_OFFSET,
    KIT_AMULET,
    KIT_ARMS,
    KIT_BOOTS,
    KIT_CAPE,
    KIT_HAIR,
    KIT_HANDS,
    KIT_HEAD,
    KIT_JAW,
    KIT_LEGS,
    KIT_OFFSET,
    KIT_SHIELD,
    KIT_TORSO,
    KIT_WEAPON,
    isItemId,
    isKitId,
    itemIdOf,
    kitIdOf,
    normaliseAppearance,
} from "../../rs/player/PlayerComposition";

export interface PlayerState {
    /**
     * Atomic. The renderer treats `pos` as a whole-value replacement on
     * tick updates (`LiveWorld.applyTick` spreads `...t.player` shallowly),
     * so a partial {@link Position} in a tick delta would leave x/y
     * undefined. Publishers must always send the complete position when
     * sending any `pos` field — either omit `pos` entirely or include all
     * of `x`, `y`, `level` (plus `offsetX`/`offsetY` when sub-tile
     * precision matters).
     */
    pos: Position;
    orientation: number;
    seqId: number;
    seqFrame: number;
    seqDelay: number;
    poseSeqId: number;
    spotAnim: SpotAnimState | null;
    pathQueue: Position[];
    health: number;
    maxHealth: number;
    skullIcon: number;
    headIcon: number;
    name: string;
    combatLevel: number;
    isFemale: boolean;
    appearance?: PlayerAppearance;
}

/**
 * A nearby (non-local) human player. `index` is the RuneLite
 * `Player#getIndex()` — a stable identity for delta targeting. Carries the
 * full appearance + animation state so the browser can render the model and
 * animate it the same way as the local player.
 *
 * Health is optional: only present when a health bar is currently visible
 * (matches {@link NpcState.health} semantics).
 */
export interface NearbyPlayerState {
    index: number;
    pos: Position;
    orientation: number;
    seqId: number;
    seqFrame: number;
    seqDelay: number;
    poseSeqId: number;
    spotAnim: SpotAnimState | null;
    pathQueue: Position[];
    health: number | null;
    maxHealth: number | null;
    overheadText: string | null;
    name: string;
    combatLevel: number;
    team: number;
    appearance?: PlayerAppearance;
}

export interface NpcState {
    index: number;
    npcId: number;
    pos: Position;
    orientation: number;
    seqId: number;
    seqFrame: number;
    seqDelay: number;
    spotAnim: SpotAnimState | null;
    pathQueue: Position[];
    health: number | null;
    maxHealth: number | null;
    overheadText: string | null;
    dead: boolean;
}

export interface ProjectileState {
    id: number;
    graphicsId: number;
    startCycle: number;
    endCycle: number;
    start: Position;
    target: Target;
    targetPos: Position;
    slope: number;
    startHeight: number;
    endHeight: number;
    plane: number;
}

export interface GroundItemState {
    id: number;
    itemId: number;
    quantity: number;
    pos: Position;
    remainingCycles: number;
}

export interface ObjectState {
    objectId: number;
    pos: Position;
    type: number;
    orientation: number;
    seqId: number;
}

export interface SlotState {
    itemId: number;
    quantity: number;
}

export interface SkillsState {
    level: number[];
    xp: number[];
}

export interface HelloMessage {
    t: "hello";
    sessionId: string;
    pluginVersion: string;
    rsRevision: number;
    cacheName: string;
}

export interface SnapshotMessage {
    t: "snapshot";
    tick: number;
    cycle: number;
    player: PlayerState;
    npcs: NpcState[];
    players: NearbyPlayerState[];
    projectiles: ProjectileState[];
    groundItems: GroundItemState[];
    objects: ObjectState[];
    inventory: SlotState[];
    equipment: SlotState[];
    skills: SkillsState;
    runEnergy: number;
    prayerPoints: number;
    varplayers: Record<string, number>;
}

export interface TickMessage {
    t: "tick";
    tick: number;
    cycle: number;
    player?: Partial<PlayerState>;
    npcUpdates?: { upsert: NpcState[]; remove: number[] };
    playerUpdates?: { upsert: NearbyPlayerState[]; remove: number[] };
    projectiles?: { spawn: ProjectileState[]; remove: number[] };
    groundItems?: { spawn: GroundItemState[]; remove: number[] };
    objectUpdates?: { upsert: ObjectState[]; remove: string[] };
    inventory?: SlotState[] | null;
    equipment?: SlotState[] | null;
    skills?: { level: number[] | null; xp: number[] | null };
    runEnergy?: number;
    prayerPoints?: number;
    varplayerDelta?: Record<string, number>;
}

export interface HitsplatEvent {
    target: Target;
    type: number;
    amount: number;
    cycle: number;
}

export interface SpotanimEvent {
    target: Target;
    spotanimId: number;
    height: number;
    cycle: number;
    delay: number;
}

export interface ChatEvent {
    type: number;
    name: string;
    message: string;
}

export interface EventsMessage {
    t: "events";
    tick: number;
    hitsplats: HitsplatEvent[];
    spotanims: SpotanimEvent[];
    chat: ChatEvent[];
}

export type PluginMessage =
    | HelloMessage
    | SnapshotMessage
    | TickMessage
    | EventsMessage
    | ViewerActionMessage;

export type ClientCommand =
    | { t: "subscribe" }
    | { t: "resync" }
    | { t: "setVar"; key: string }
    | ViewerActionMessage;

export function packPosKey(pos: { x: number; y: number; level: number }): string {
    return `${pos.x},${pos.y},${pos.level}`;
}

// ---------------------------------------------------------------------------
// Viewer actions (bidirectional spectator broadcast)
// ---------------------------------------------------------------------------
//
// A `viewerAction` is a thin, transient spectator-originated frame that the
// broker fans out to every OTHER subscriber in the same session AND forwards
// upstream to the publisher (so the RuneLite plugin can surface it in-game).
//
// Identification is by world position (tile x/y/level), not by the renderer's
// internal `interactId`, because interactId is GPU-pick-buffer-derived and not
// guaranteed stable across viewers or across ticks. Each viewer resolves the
// position against its own LiveWorld when rendering.
//
// The `id` field is a stable identifier (callers use `${x}:${y}:${level}` for
// tiles and `${kind}:${x}:${y}:${level}` for entities) used for global undo:
// any viewer can revoke any active marker by sending the matching `un*` action.
//
// `color` is a CSS-style `#rrggbb` string owned by the originating viewer
// (see ViewerIdentity). It is informational; receivers render with it.

export type EntityKind = "npc" | "obj" | "loc" | "player";

export interface MarkTileAction {
    kind: "markTile";
    id: string;
    x: number;
    y: number;
    level: number;
    color: string;
}

export interface UnmarkTileAction {
    kind: "unmarkTile";
    id: string;
}

export interface HighlightEntityAction {
    kind: "highlightEntity";
    id: string;
    x: number;
    y: number;
    level: number;
    entityKind: EntityKind;
    color: string;
}

export interface UnhighlightEntityAction {
    kind: "unhighlightEntity";
    id: string;
}

/**
 * Free-form chat from a spectator to the game. Forwarded upstream by the
 * broker to the publisher (so the RuneLite plugin can render it in-game as
 * an overlay or chat-box line) and also to other spectators. The browser
 * does not yet render this; it is reserved for the publisher side.
 */
export interface SendMessageAction {
    kind: "sendMessage";
    id: string;
    text: string;
    color: string;
}

export type ViewerAction =
    | MarkTileAction
    | UnmarkTileAction
    | HighlightEntityAction
    | UnhighlightEntityAction
    | SendMessageAction;

export interface ViewerActionMessage {
    t: "viewerAction";
    action: ViewerAction;
}

/** Build the deterministic id used for tile markers (and undo lookup). */
export function tileMarkerId(x: number, y: number, level: number): string {
    return `tile:${x}:${y}:${level}`;
}

/** Build the deterministic id used for entity highlights (and undo lookup). */
export function entityHighlightId(
    entityKind: EntityKind,
    x: number,
    y: number,
    level: number,
): string {
    return `ent:${entityKind}:${x}:${y}:${level}`;
}
