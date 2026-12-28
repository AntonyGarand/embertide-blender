import type { ObjType } from "../../vendor/rs/config/objtype/ObjType";
import type { Model } from "../../vendor/rs/model/Model";
import { ModelData } from "../../vendor/rs/model/ModelData";
import { DESIGN_BODY_COLOR, DESIGN_HAIR_COLOR } from "../../vendor/rs/player/PlayerColors";
import {
    ITEM_OFFSET,
    KIT_OFFSET,
    type PlayerAppearance,
} from "../../vendor/rs/player/PlayerComposition";
import type { GameCache } from "../gameCache";
import { lightPlainly, shownNpc } from "../models";

/** What an identity kit, an item or an NPC changes about its models. */
type Changes = Partial<
    Pick<ObjType, "recolorFrom" | "recolorTo" | "retextureFrom" | "retextureTo">
>;

/** The place of hair among the colours of a player; its second colour is in another list. */
const HAIR = 1;

/** The head of an NPC, as it is next to what they say. */
export function npcHead(cache: GameCache, npcId: number): Model | undefined {
    const type = shownNpc(cache, npcId);
    return type && lit(cache, partsOf(cache, type.chatheadModelIds ?? [], type));
}

/** That of a player, with what they wear on it. */
export function playerHead(cache: GameCache, look: PlayerAppearance): Model | undefined {
    const parts = look.equipmentIds.flatMap((id) => {
        if (id >= ITEM_OFFSET) {
            const item = cache.objTypes.load(id - ITEM_OFFSET);
            const models = look.gender
                ? [item.femaleHeadModel, item.femaleHeadModel2]
                : [item.maleHeadModel, item.maleHeadModel2];
            return partsOf(cache, models, item);
        }
        const kit = id >= KIT_OFFSET ? cache.idkTypes.load(id - KIT_OFFSET) : undefined;
        return kit ? partsOf(cache, kit.ifModelIds, kit) : [];
    });
    return lit(cache, parts, (head) =>
        DESIGN_BODY_COLOR.forEach((colors, part) => {
            const chosen = look.colors[part] ?? 0;
            if (chosen > 0 && chosen < colors.length) {
                head.recolor(colors[0], colors[chosen]);
                if (part === HAIR) {
                    head.recolor(DESIGN_HAIR_COLOR[0], DESIGN_HAIR_COLOR[chosen]);
                }
            }
        }),
    );
}

function partsOf({ models }: GameCache, ids: number[], changes: Changes): ModelData[] {
    const { recolorFrom, recolorTo = [], retextureFrom, retextureTo = [] } = changes;
    return ids
        .filter((id) => id >= 0)
        .flatMap((id) => models.getModel(id) ?? [])
        .map((part) => {
            recolorFrom?.forEach((from, i) => part.recolor(from, recolorTo[i]));
            retextureFrom?.forEach((from, i) => part.retexture(from, retextureTo[i]));
            return part;
        });
}

function lit(
    cache: GameCache,
    parts: ModelData[],
    change?: (head: ModelData) => void,
): Model | undefined {
    if (parts.length === 0) {
        return undefined;
    }
    const head = ModelData.merge(parts, parts.length);
    change?.(head);
    return lightPlainly(cache, head);
}
