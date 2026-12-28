import type { ReplayActor } from "../../vendor/mapviewer/replay/Recording";
import type { ClientActor } from "./ClientActor";
import type { Fighter } from "./combat";
import type { OwnEffect } from "./Stage";
import type { Mover } from "./PathFinder";
import type { AttackStep, Character, Look, Tile } from "./scenario";

/** A step and when it happens, in client ticks. */
export interface StepTimes {
    start?: number;
    end?: number;
}

/** Someone to attack until a step is done, or for good. */
export interface Fight {
    target: Performer;
    step?: AttackStep;
    times?: StepTimes;
    attacks: number;
    /** Game ticks in a row that they couldn't get any nearer. */
    stuck: number;
}

/** Where someone goes, tick after tick. */
export type Errand = { times: StepTimes } & (
    | { kind: "route"; tiles: Tile[]; run: boolean; arrive?: () => void }
    /** Straight to a tile; only the client knows how far they are. */
    | { kind: "glide" }
    /** Until they are next to someone. */
    | { kind: "meet"; target: Performer; run: boolean; stuck: number; arrive: () => void }
    /** Something that takes a while, and comes to nothing if they stop. */
    | { kind: "work" }
    | { kind: "follow"; target: Performer; run: boolean; until: number }
    | Wander
);

export interface Wander {
    kind: "wander";
    home: Tile;
    radius: number;
    goal?: Tile;
    until: number;
}

/** What someone looks like, and what follows from it. */
export interface Body {
    /** -1 for a player. */
    npcId: number;
    size: number;
    /** Of the model, in units. */
    height: number;
    fighter: Fighter;
}

/** A character, as the game's server knows them. */
export class Performer {
    /** South-west tile, and the one they were on before. */
    tile: Tile;
    lastTile: Tile;
    hitpoints: number;
    /** Client tick until which their health bar shows. */
    healthUntil = -1;
    isShown = true;
    isDead = false;
    errand?: Errand;
    fight?: Fight;
    /** Game ticks until they can attack again. */
    cooldown = 0;
    effects: OwnEffect[] = [];
    /** Client tick until which a step keeps them where they are. */
    busyUntil = 0;
    /** What they do for want of anything else. */
    roaming?: Wander;
    look: Look;

    constructor(
        readonly character: Character,
        readonly recorded: ReplayActor,
        readonly client: ClientActor,
        public body: Body,
    ) {
        const { x, y, plane } = character;
        this.tile = this.lastTile = { x, y, plane };
        this.hitpoints = body.fighter.hitpoints;
        this.look = character.look;
    }

    get name(): string {
        return this.character.name;
    }

    get isNpc(): boolean {
        return this.body.npcId !== -1;
    }

    get mover(): Mover {
        return { size: this.body.size, medium: this.character.medium };
    }

    get isThere(): boolean {
        return this.isShown && !this.isDead;
    }

    moveTo(tile: Tile, run: boolean): void {
        this.lastTile = this.tile;
        this.tile = tile;
        this.client.stepTo(tile, run);
    }

    covers(x: number, y: number): boolean {
        const { size } = this.body;
        const { tile } = this;
        return x >= tile.x && y >= tile.y && x < tile.x + size && y < tile.y + size;
    }

    /** Tiles between two characters: 0 if they are on the same, 1 if they are side by side. */
    distanceTo(other: Performer, from = this.tile): number {
        const [dx, dy] = this.gapTo(other, from);
        return Math.max(Math.abs(dx), Math.abs(dy));
    }

    /** How far it is to someone, east and north. */
    gapTo({ tile, body }: Performer, from = this.tile): [dx: number, dy: number] {
        const gap = (own: number, theirs: number) =>
            Math.max(0, theirs - (own + this.body.size - 1)) ||
            Math.min(0, theirs + body.size - 1 - own);
        return [gap(from.x, tile.x), gap(from.y, tile.y)];
    }

    /** The own tile that is closest to someone. */
    nearestTile({ tile }: Performer, from = this.tile): Tile {
        const near = (own: number, theirs: number) =>
            Math.min(Math.max(own, theirs), own + this.body.size - 1);
        return { x: near(from.x, tile.x), y: near(from.y, tile.y), plane: from.plane };
    }
}
