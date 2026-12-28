import type { NpcType } from "../../vendor/rs/config/npctype/NpcType";
import type { ReplayActor } from "../../vendor/mapviewer/replay/Recording";
import type { RigSource } from "../RigStore";
import type { GameCache } from "../gameCache";
import { npcSource, playerSource, shownNpc } from "../models";
import { TICKS_PER_SECOND } from "../units";
import type { ClientLook } from "./ClientActor";
import type { Body } from "./Performer";
import { fighterOf, withoutNothing } from "./combat";
import { WEAPON_SLOT, appearanceOf, wornItems } from "./playerLook";
import type { Character, Look, Stance } from "./scenario";
import { weaponOf } from "./weapons";

const PLAYER_TURN_SPEED = 32;
/** For a model that can't be read. */
const USUAL_HEIGHT = 200;
const NOTHING = -1;

/** Works out what a look means: how someone stands, moves and fights. */
export class Wardrobe {
    private readonly heights = new Map<string, number>();

    constructor(private readonly cache: GameCache) {}

    dress(character: Character, look: Look): { body: Body; client: ClientLook } {
        const npc = "npc" in look ? shownNpc(this.cache, look.npc) : undefined;
        const usual = "player" in look ? this.playerStance(look) : stanceOf(npc);
        const size = npc?.size ?? 1;
        return {
            body: {
                npcId: "npc" in look ? look.npc : NOTHING,
                size,
                height: this.heightOf(look),
                fighter: fighterOf(this.cache, look, character),
            },
            client: {
                stance: { ...usual, ...withoutNothing(character.stance) },
                size,
                turnSpeed: npc?.rotationSpeed ?? PLAYER_TURN_SPEED,
                isAgile: npc?.isClickable ?? true,
            },
        };
    }

    /** Notes from when on someone has a look. */
    record(actor: ReplayActor, look: Look, clientTick: number): void {
        if ("player" in look) {
            const appearance = appearanceOf(this.cache, look.player);
            actor.appearances.push(clientTick / TICKS_PER_SECOND, appearance);
        }
    }

    private playerStance({ player }: Extract<Look, { player: unknown }>): Stance {
        return weaponOf(wornItems(this.cache, player).get(WEAPON_SLOT)).stance;
    }

    private heightOf(look: Look): number {
        const source = this.sourceOf(look);
        if (!source) {
            return USUAL_HEIGHT;
        }
        let height = this.heights.get(source.key);
        if (height === undefined) {
            const model = source.build();
            const tops = model
                ? Array.from({ length: model.verticesCount }, (_, i) => -model.verticesY[i])
                : [USUAL_HEIGHT];
            height = Math.max(...tops) * (source.scale?.[2] ?? 1);
            this.heights.set(source.key, height);
        }
        return height;
    }

    /** The model of a look, before colours are replaced. */
    sourceOf(look: Look): RigSource | undefined {
        return "npc" in look
            ? npcSource(this.cache, look.npc)
            : playerSource(this.cache, appearanceOf(this.cache, look.player), "Player", NOTHING);
    }
}

function stanceOf(npc: NpcType | undefined): Stance {
    return {
        idle: npc?.idleSeqId ?? NOTHING,
        turnLeft: npc?.turnLeftSeqId ?? NOTHING,
        turnRight: npc?.turnRightSeqId ?? NOTHING,
        walk: npc?.walkSeqId ?? NOTHING,
        walkBack: npc?.walkBackSeqId ?? NOTHING,
        walkLeft: npc?.walkLeftSeqId ?? NOTHING,
        walkRight: npc?.walkRightSeqId ?? NOTHING,
        run: npc?.runSeqId ?? NOTHING,
    };
}
