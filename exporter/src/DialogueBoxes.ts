import type { Model } from "../vendor/rs/model/Model";
import type { OverlayTrack } from "./OverlayTrack";
import { type Part, type PictureStore, movePart } from "./PictureStore";
import type { RigStore } from "./RigStore";
import type { GameCache } from "./gameCache";
import { type Component, readInterface } from "./interfaces/Component";
import { InterfacePainter } from "./interfaces/InterfacePainter";
import { InterfaceSet } from "./interfaces/InterfaceSet";
import { npcHead, playerHead } from "./interfaces/heads";
import type { Dialogue } from "./stage/Stage";
import { appearanceOf } from "./stage/playerLook";

/** The interface with someone's head on the left, for NPCs, and on the right. */
const LEFT_BOX = 231;
const RIGHT_BOX = 217;
/** Their components, which have the same numbers in both. */
const HEAD = 2;
const NAME = 4;
const CONTINUE = 5;
const TEXT = 6;
const CONTINUE_TEXT = "Click here to continue";

const BACKGROUND = 1017;
const BOX = { width: 519, height: 142 };
/** Of the client in its original size, which the box is made for. */
const CLIENT_HEIGHT = 503;
/** Heads talk with these: "chathap1", and "chatquiz1" to ask something. */
const TALKING = 567;
const ASKING = 554;
/** Brings the head in front of the box, which has fewer layers than this. */
const HEAD_LAYER = 60;

/** Draws the box at the bottom of the screen with what someone says, and their head. */
export class DialogueBoxes {
    private readonly heads = new Map<Dialogue, Model | undefined>();

    constructor(
        private readonly cache: GameCache,
        private readonly pictures: PictureStore,
        private readonly rigs: RigStore,
        private readonly dialogues: Dialogue[],
    ) {}

    addTo(track: OverlayTrack, tick: number): void {
        // There is only one box, so a new one takes the place of the last.
        const dialogue = this.dialogues.findLast(({ start, end }) => tick >= start && tick < end);
        if (!dialogue) {
            return;
        }
        const pictures = { Dialogue: this.box(dialogue), Chathead: this.head(dialogue, tick) };
        for (const [name, picture] of Object.entries(pictures)) {
            if (picture !== -1) {
                track.show(tick, {
                    ...{ name, picture, at: "bottom", above: 0, offset: [0, 0] },
                    viewHeight: CLIENT_HEIGHT,
                });
            }
        }
    }

    private box(dialogue: Dialogue): number {
        const { name, text } = dialogue;
        const key = JSON.stringify([boxOf(dialogue), name, text]);
        return this.pictures.get(`dialogue:${key}`, () => {
            const sprite = this.cache.sprites.get(BACKGROUND);
            const texts = this.paint(dialogue, {
                [NAME]: name,
                [CONTINUE]: CONTINUE_TEXT,
                [TEXT]: text,
            });
            return [
                ...(sprite ? [{ sprite, x: 0, y: 0, layer: 0 }] : []),
                ...texts.map((part) => ({ ...part, layer: part.layer + 1 })),
            ].map(toBottom);
        });
    }

    private head(dialogue: Dialogue, tick: number): number {
        const seqId = dialogue.text.trimEnd().endsWith("?") ? ASKING : TALKING;
        const timing = this.rigs.timing(seqId);
        const frame = timing?.frameAt((tick - dialogue.start) % timing.length) ?? 0;
        const key = JSON.stringify([dialogue.look, boxOf(dialogue), seqId, frame]);
        return this.pictures.get(`head:${key}`, () => {
            const head = this.headOf(dialogue);
            const { npcModels, seqTypes } = this.cache;
            const model = head && npcModels.transformNpcModel(head, seqTypes.load(seqId), frame);
            return this.paint(dialogue, {}, model).map((part) =>
                toBottom({ ...part, layer: part.layer + HEAD_LAYER }),
            );
        });
    }

    private headOf(dialogue: Dialogue): Model | undefined {
        const { cache } = this;
        const { look } = dialogue;
        if (!this.heads.has(dialogue)) {
            const head =
                "npc" in look
                    ? npcHead(cache, look.npc)
                    : playerHead(cache, appearanceOf(cache, look.player));
            this.heads.set(dialogue, head);
        }
        return this.heads.get(dialogue);
    }

    /** What is in the box, from its left upper corner. */
    private paint(dialogue: Dialogue, texts: Record<number, string>, head?: Model): Part[] {
        const { cache } = this;
        const components = readInterface(cache.files.interfaces, boxOf(dialogue));
        const find = (number: number): Component | undefined =>
            components.find(({ id }) => (id & 0xffff) === number);
        for (const [number, text] of Object.entries(texts)) {
            const component = find(Number(number));
            if (component) {
                component.text = text;
            }
        }
        const holder = find(HEAD);
        if (holder) {
            holder.ownModel = head;
        }
        const interfaces = new InterfaceSet(cache.files.interfaces, BOX);
        return new InterfacePainter(cache, interfaces)
            .paint(components)
            .flatMap(({ parts }) => parts);
    }
}

const boxOf = ({ look }: Dialogue) => ("npc" in look ? LEFT_BOX : RIGHT_BOX);

/** So that its place is that of the middle of its lower edge. */
const toBottom = (part: Part) => movePart(part, -BOX.width / 2, -BOX.height);
