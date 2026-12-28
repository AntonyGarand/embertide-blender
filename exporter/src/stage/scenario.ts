import type { InstanceChunk } from "../../vendor/rs/scene/RecordedScene";
import type { MapLoc } from "../AreaMap";

/** What someone made up: who is where, and what they do. */
export interface Scenario {
    map: StageMap;
    /** Decides everything that is left to chance. */
    seed: number;
    /** Game ticks it lasts at least. */
    ticks: number;
    /** Whether to add the music of the place. */
    music: boolean;
    characters: Character[];
    steps: Step[];
}

/** A square part of the world. */
export interface StageMap {
    /** South-west tile. */
    x: number;
    y: number;
    /** Tiles along each side. */
    size: number;
    /** Leaves out all that is there, for an empty floor. */
    isFlat: boolean;
    /** Objects that were taken away from the map, and added to it. */
    removed: MapLoc[];
    placed: MapLoc[];
    /** What was there in a recording, instead of what usually is. */
    recorded?: {
        /** Of an instance: the pieces of the map that it is put together from. */
        chunks: InstanceChunk[] | null;
        locs: MapLoc[];
    };
}

export interface PlayerLook {
    female: boolean;
    /** What they wear and hold. */
    items: number[];
    /** Styles of hair and beard, or -1 for what new players have. */
    hair: number;
    beard: number;
    /** Of hair, top, legs, feet and skin: a number of the choices the game has. */
    colors: number[];
}

/** One of the two is an NPC. */
export type Look = { npc: number } | { player: PlayerLook };

/** How someone stands and moves: animations, or -1 where there is none. */
export interface Stance {
    idle: number;
    turnLeft: number;
    turnRight: number;
    walk: number;
    walkBack: number;
    walkLeft: number;
    walkRight: number;
    run: number;
}

export type Medium = "land" | "water" | "ghost";

export interface Tile {
    x: number;
    y: number;
    plane: number;
}

export const isSameTile = (a: Tile, b: Tile) => a.x === b.x && a.y === b.y && a.plane === b.plane;

export interface Character extends Tile {
    id: string;
    name: string;
    look: Look;
    /** Of 2048 a turn, clockwise from south. */
    facing: number;
    /** 0 for as many as the game gives. */
    hitpoints: number;
    /** Of all combat skills of a player. */
    level: number;
    fightsBack: boolean;
    /** Tiles from where they are that they walk around in with nothing else to do; 0 to stay. */
    wanders: number;
    /** Starts to stand or walk somewhere in the animation, so that a crowd isn't in step. */
    isOutOfStep: boolean;
    medium: Medium;
    /** In place of what goes with the look. */
    stance: Partial<Stance>;
    /** Animations in a fight; -1 for what goes with the weapon. */
    attack: number;
    block: number;
    death: number;
    /** Sounds of the same; -1 for the usual ones. */
    sounds: { attack: number; hit: number; death: number };
    /** Colours of the model that are replaced, in the game's numbers. */
    colors: [from: number, to: number][];
}

/** When a step starts; `delay` comes on top. */
export type Start =
    /** Once the character is done with its step before this one. */
    | "next"
    /** Once the step above is done. */
    | "after"
    /** Together with the step above. */
    | "with"
    /** At a tick. */
    | "at";

interface BaseStep {
    actor: string;
    start: Start;
    /** Game ticks. */
    at: number;
    delay: number;
    /** Leaves the rules of the game: starts between ticks, and isn't stopped by anything. */
    isFree: boolean;
}

type StepDetails =
    | ({ kind: "walk"; run: boolean; speed: number } & Tile)
    | ({ kind: "teleport" } & Tile)
    | { kind: "follow"; target: string; run: boolean; ticks: number }
    | { kind: "wander"; radius: number; ticks: number }
    | { kind: "wait"; ticks: number }
    | { kind: "face"; target: string | null; facing: number }
    | AnimateStep
    | { kind: "say"; text: string; ticks: number }
    /** Says something in the box for that, instead of over their head. */
    | { kind: "talk"; text: string; target: string; ticks: number }
    | UseStep
    | AttackStep
    | { kind: "hit"; amount: number; type: number }
    | { kind: "die" }
    | { kind: "effect"; effect: number; height: number; tile: Tile | null }
    | { kind: "projectile"; effect: number; target: string; ticks: number }
    | { kind: "sound"; sound: number }
    | { kind: "icons"; prayer: number; skull: number }
    | { kind: "become"; look: Look }
    | { kind: "hide" }
    | { kind: "show" }
    | SceneryStep
    | { kind: "drop"; item: number; quantity: number }
    | { kind: "take"; item: number };

/** Something of the map that goes, comes, or turns into something else. */
export interface MapChange {
    before: MapLoc | null;
    after: MapLoc | null;
}

export interface SceneryStep extends MapChange {
    kind: "scenery";
    /** After which it is as it was again; 0 to stay. */
    ticks: number;
}

export interface AnimateStep {
    kind: "animate";
    seq: number;
    times: number;
    ticks: number;
    /** Frame of the animation to start at, and whether to stay there. */
    frame: number;
    isFrozen: boolean;
}

/** Goes to something, or someone, and does what the game offers there. */
export interface UseStep {
    kind: "use";
    /** Of the menu, like "Open". */
    action: string;
    /** An object of the map, and the other half of what it is a part of, like a gate. */
    objects: UsedObject[];
    /** Someone, if it isn't an object. */
    target: string;
    run: boolean;
    /** How long it takes; 0 for the usual. */
    ticks: number;
    /** After which the object is as it was again; 0 to stay. */
    returns: number;
    /** -1 for what goes with the action. */
    seq: number;
}

export interface UsedObject {
    loc: MapLoc;
    /** What it turns into: the same to stay as it is, or -1 to be gone. */
    into: number;
}

export interface AttackStep {
    kind: "attack";
    target: string;
    /** 0 for until one of them is dead. */
    times: number;
    run: boolean;
    /** Name of a spell, or empty to use what the character holds. */
    spell: string;
    /** What each hit does, over and over; empty to leave it to chance. */
    damage: number[];
    /** -1 for what the game would give. */
    seq: number;
    projectile: number;
    maxHit: number;
}

export type Step = BaseStep & StepDetails;
export type StepKind = Step["kind"];
export type StepOf<K extends StepKind> = Extract<Step, { kind: K }>;
