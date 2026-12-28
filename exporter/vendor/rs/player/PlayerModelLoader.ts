import { IdkType } from "../config/idktype/IdkType";
import { IdkTypeLoader } from "../config/idktype/IdkTypeLoader";
import { ObjType } from "../config/objtype/ObjType";
import { ObjTypeLoader } from "../config/objtype/ObjTypeLoader";
import { SeqType } from "../config/seqtype/SeqType";
import { SeqTypeLoader } from "../config/seqtype/SeqTypeLoader";
import { SpotAnimType } from "../config/spotanimtype/SpotAnimType";
import { Model } from "../model/Model";
import { ModelData } from "../model/ModelData";
import { ModelLoader } from "../model/ModelLoader";
import { SeqFrameLoader } from "../model/seq/SeqFrameLoader";
import { SkeletalSeqLoader } from "../model/skeletal/SkeletalSeqLoader";
import { TextureLoader } from "../texture/TextureLoader";
import { DESIGN_BODY_COLOR, DESIGN_HAIR_COLOR } from "./PlayerColors";
import {
    APPEARANCE_SLOT_COUNT,
    KIT_ARMS,
    KIT_BOOTS,
    KIT_HAIR,
    KIT_HANDS,
    KIT_HEAD,
    KIT_LEGS,
    KIT_TORSO,
    PlayerAppearance,
    isItemId,
    isKitId,
    itemIdOf,
    kitIdOf,
    withSeqHandItems,
} from "./PlayerComposition";

// Lighting constants used by the OSRS client when lighting a player
// composition (`calculateNormals(64, 850, -30, -50, -30, true)`).
const PLAYER_AMBIENT = 64;
const PLAYER_CONTRAST = 850;

/** Appearance signatures we've already logged (avoids log spam every frame). */
const loggedSignature = new Set<string>();
/** Per-kit diagnostics we've already logged (avoids repeat spam). */
const loggedKit = new Set<number>();

/**
 * Body-part slots that should fall back to a default kit (scanned from the
 * IDK cache) when `equipmentIds[slot] == 0`. Without this, a player whose
 * plugin only streams equipped items — not the kit values for the default
 * body parts — would render headless, armless, etc. Cape / amulet / weapon
 * / shield / jaw are deliberately excluded: those default to "nothing".
 */
const DEFAULT_BODY_PART_SLOTS: ReadonlySet<number> = new Set([
    KIT_HEAD,
    KIT_TORSO,
    KIT_ARMS,
    KIT_LEGS,
    KIT_HAIR,
    KIT_HANDS,
    KIT_BOOTS,
]);

/**
 * Assembles a 3D player model from a {@link PlayerAppearance}, faithfully
 * reproducing the OSRS client's `PlayerComposition`/`PlayerEntity` model
 * building:
 *
 * 1. Iterate the 12 appearance slots; for each, add either the identity-kit
 *    body-part model(s) (kit value) or the item's worn model (item value).
 * 2. Recolour skin/hair/clothes using the client's `DESIGN_BODY_COLOR` /
 *    `DESIGN_HAIR_COLOR` tables.
 * 3. Light the merged model (`ambient=64, contrast=850`) — `light()` also
 *    builds the animation label tables (`computeAnimationTables`).
 * 4. Animate per-frame via a clone + `animate()` / `animateSkeletal()`.
 *
 * The base (unanimated, lit) model is cached per appearance-signature so only
 * the per-frame clone+animate runs each tick.
 */
export class PlayerModelLoader {
    private modelCache = new Map<string, Model>();

    /**
     * First valid kit ID per body-part slot, lazily scanned from the IDK
     * cache on first use. Used to fill in default body parts when the
     * plugin only streams equipped items.
     */
    private defaultKits: Map<number, number> | null = null;

    constructor(
        readonly idkTypeLoader: IdkTypeLoader,
        readonly objTypeLoader: ObjTypeLoader,
        readonly modelLoader: ModelLoader,
        readonly textureLoader: TextureLoader,
        readonly seqTypeLoader: SeqTypeLoader,
        readonly seqFrameLoader: SeqFrameLoader,
        readonly skeletalSeqLoader: SkeletalSeqLoader | undefined,
        /**
         * Whether an empty body slot means the source left it out, rather than
         * that something worn hides it (a full helm hides the hair).
         */
        readonly fillEmptyBodyParts: boolean = true,
    ) {}

    /**
     * Build (or fetch from cache) the lit base model for an appearance, then
     * clone + animate it for the requested seq/frame. Returns undefined if the
     * appearance produced no geometry (e.g. all-zero equipmentIds) so the
     * caller can fall back to the 2D player marker.
     */
    getModel(appearance: PlayerAppearance, seqId: number, frame: number): Model | undefined {
        const seqType = seqId !== -1 ? this.seqTypeLoader.load(seqId) : undefined;

        // A seq may force a specific weapon/shield (or hide them) for the
        // duration of the animation — e.g. woodcutting seqs put the axe in
        // the weapon hand via leftHandItem. Apply that override to the
        // appearance before building the base model so the tool actually
        // appears. Mirrors the OSRS client's PlayerComposition swap.
        const effectiveAppearance = seqType
            ? withSeqHandItems(appearance, seqType.leftHandItem, seqType.rightHandItem)
            : appearance;

        const signature = appearanceSignature(effectiveAppearance);
        let model = this.modelCache.get(signature);
        if (!model) {
            model = this.buildBaseModel(effectiveAppearance);
            if (!model) {
                return undefined;
            }
            this.modelCache.set(signature, model);
        }

        if (seqType && frame !== -1) {
            model = this.transformModel(model, seqType, frame);
        } else {
            model = Model.copyAnimated(model, true, true);
        }
        return model;
    }

    /**
     * Build (or fetch from cache) the lit base model for a spotanim, then
     * clone + animate it for the requested frame and translate it by the
     * per-instance height offset. Mirrors {@link getModel}'s structure: the
     * base (unanimated) model is cached under a spotanim-prefixed signature
     * so repeat ticks only pay for the clone+animate+translate.
     *
     * The height offset is baked into the (already cloned) per-frame model
     * via `translate(0, -height, 0)` — Y is negative-up in scene coords, so
     * subtracting raises the spotanim above the terrain by `height` units.
     */
    getSpotAnimModel(spotAnimType: SpotAnimType, frame: number, height: number): Model | undefined {
        const signature = "spotanim:" + spotAnimType.id;
        let base = this.modelCache.get(signature);
        if (!base) {
            const md = this.modelLoader.getModel(spotAnimType.modelId);
            if (!md) {
                return undefined;
            }
            // Apply the spotanim's own recolour / retexture (e.g. team colours).
            if (spotAnimType.recolorFrom) {
                for (let i = 0; i < spotAnimType.recolorFrom.length; i++) {
                    md.recolor(spotAnimType.recolorFrom[i], spotAnimType.recolorTo[i]);
                }
            }
            if (spotAnimType.retextureFrom) {
                for (let i = 0; i < spotAnimType.retextureFrom.length; i++) {
                    md.retexture(spotAnimType.retextureFrom[i], spotAnimType.retextureTo[i]);
                }
            }
            // OSRS applies spotanim ambient/contrast on top of the same
            // 64/850 baseline used for players.
            base = md.light(
                this.textureLoader,
                PLAYER_AMBIENT + spotAnimType.ambient,
                PLAYER_CONTRAST + spotAnimType.contrast,
                -30,
                -50,
                -30,
            );
            this.modelCache.set(signature, base);
        }

        let model: Model;
        const seqType =
            spotAnimType.sequenceId >= 0
                ? this.seqTypeLoader.load(spotAnimType.sequenceId)
                : undefined;
        if (seqType && frame >= 0) {
            model = this.transformModel(base, seqType, frame);
        } else {
            model = Model.copyAnimated(base, true, true);
        }
        if (height !== 0) {
            model.translate(0, -height, 0);
        }
        return model;
    }

    /** Build and light the (unanimated) composite model for an appearance. */
    private buildBaseModel(appearance: PlayerAppearance): Model | undefined {
        const parts: ModelData[] = [];
        const female = appearance.gender !== 0;
        let kitCount = 0;
        let itemCount = 0;
        const defaults = this.fillEmptyBodyParts ? this.getDefaultKits() : new Map();
        let usedFallback = false;

        for (let slot = 0; slot < APPEARANCE_SLOT_COUNT; slot++) {
            const value = appearance.equipmentIds[slot] ?? 0;
            const partsBefore = parts.length;
            if (isKitId(value)) {
                this.addKitModels(parts, kitIdOf(value));
                if (parts.length > partsBefore) kitCount++;
            } else if (isItemId(value)) {
                this.addWornItemModel(parts, itemIdOf(value), female);
                if (parts.length > partsBefore) itemCount++;
            }
            // Fallback: if nothing was added for a core body-part slot
            // (head/torso/arms/legs/hair/hands/boots) — whether because the
            // plugin sent 0, sent a value our parser doesn't recognise, or
            // sent a kit/item that failed to load — fill in a default kit
            // so the player isn't missing body parts. Without this a player
            // with no headgear ends up headless, and a fully-unequipped
            // player is invisible.
            if (
                this.fillEmptyBodyParts &&
                parts.length === partsBefore &&
                DEFAULT_BODY_PART_SLOTS.has(slot)
            ) {
                const defaultKitId = defaults.get(slot);
                if (defaultKitId !== undefined) {
                    this.addKitModels(parts, defaultKitId);
                    if (parts.length > partsBefore) {
                        kitCount++;
                        usedFallback = true;
                    }
                }
            }
        }

        if (usedFallback && !loggedSignature.has(appearanceSignature(appearance) + "|fallback")) {
            loggedSignature.add(appearanceSignature(appearance) + "|fallback");
            console.info(
                `[PlayerModelLoader] used default-kit fallback for some body parts. equipmentIds:`,
                appearance.equipmentIds,
                "-> defaults map:",
                Array.from(defaults.entries()),
            );
        }

        // One-time diagnostic per appearance so the user (and us) can see what
        // reached the builder. This pinpoints whether invisible players are a
        // data issue (0 kits/items resolved → no geometry) or a render issue
        // (geometry built but still not on screen).
        const sig = appearanceSignature(appearance);
        if (!loggedSignature.has(sig)) {
            loggedSignature.add(sig);
            console.info(
                `[PlayerModelLoader] appearance gender=${appearance.gender} slots(kit=${kitCount},item=${itemCount}) -> ${parts.length} model part(s) resolved`,
                "equipmentIds:",
                appearance.equipmentIds,
            );
        }

        if (parts.length === 0) {
            return undefined;
        }

        const merged = ModelData.merge(parts, parts.length);
        this.applyAppearanceColors(merged, appearance);

        return merged.light(this.textureLoader, PLAYER_AMBIENT, PLAYER_CONTRAST, -30, -50, -30);
    }

    /**
     * Scan the IDK cache and pick, for each body-part slot in
     * {@link DEFAULT_BODY_PART_SLOTS}, the lowest kit ID that actually has
     * modelIds. Cached after the first call. Used to fill in default body
     * parts when the plugin didn't stream kit values for them.
     */
    private getDefaultKits(): Map<number, number> {
        if (this.defaultKits) {
            return this.defaultKits;
        }
        const map = new Map<number, number>();
        const count = this.idkTypeLoader.getCount();
        for (let id = 0; id < count; id++) {
            let idk: IdkType;
            try {
                idk = this.idkTypeLoader.load(id);
            } catch {
                continue;
            }
            if (!idk || !DEFAULT_BODY_PART_SLOTS.has(idk.bodyPartyId)) {
                continue;
            }
            if (!idk.modelIds || idk.modelIds.length === 0) {
                continue;
            }
            // First kit wins — lowest ID is the canonical "default" look
            // (matches OSRS's kit ordering: e.g. idk 0 = first male head).
            if (!map.has(idk.bodyPartyId)) {
                map.set(idk.bodyPartyId, id);
            }
        }
        this.defaultKits = map;
        console.info(
            `[PlayerModelLoader] default body-part kits scanned from ${count} IDK entries:`,
            Array.from(map.entries()).map(([slot, id]) => `slot${slot}=kit${id}`),
        );
        return map;
    }

    /**
     * Load an identity kit's body-part model(s). Mirrors the client's
     * `IdkType.getModel()`: merge the kit's `modelIds`, then apply the kit's
     * own recolour (recol_s → recol_d). Without the kit recolour body parts
     * would render with raw authored colours instead of the kit's palette.
     */
    private addKitModels(parts: ModelData[], kitId: number): void {
        let idk: IdkType;
        try {
            idk = this.idkTypeLoader.load(kitId);
        } catch (e) {
            if (!loggedKit.has(kitId)) {
                loggedKit.add(kitId);
                console.warn(`[PlayerModelLoader] kit ${kitId}: load threw`, e);
            }
            return;
        }
        if (!idk || !idk.modelIds || idk.modelIds.length === 0) {
            if (!loggedKit.has(kitId)) {
                loggedKit.add(kitId);
                console.warn(
                    `[PlayerModelLoader] kit ${kitId}: no modelIds (idk not in cache, or decode produced none). bodyPartyId=${idk?.bodyPartyId}`,
                );
            }
            return;
        }

        const kitParts: ModelData[] = [];
        for (const modelId of idk.modelIds) {
            const md = this.modelLoader.getModel(modelId);
            if (md) {
                kitParts.push(md);
            }
        }

        if (!loggedKit.has(kitId)) {
            loggedKit.add(kitId);
            console.info(
                `[PlayerModelLoader] kit ${kitId}: modelIds=[${idk.modelIds.join(",")}] -> ${kitParts.length}/${idk.modelIds.length} resolved`,
            );
        }

        if (kitParts.length === 0) {
            return;
        }

        // Apply the kit's own recolour to every part of the kit.
        if (idk.recolorFrom) {
            for (const md of kitParts) {
                for (let i = 0; i < idk.recolorFrom.length; i++) {
                    md.recolor(idk.recolorFrom[i], idk.recolorTo[i]);
                }
            }
        }

        parts.push(...kitParts);
    }

    /**
     * Build the worn model for an equipped item, selecting the gender variant.
     * Mirrors the client's `ObjType.getWornModel(gender)`: merge the primary
     * worn model with the secondary (sleeves) and tertiary, apply the gender
     * vertical offset, then apply the item's own recolour.
     *
     * Field mapping (this repo ← client): maleModel=manwear, maleModel1=
     * manwear2, maleModel2=manwear3. The "head" worn model fields
     * (maleHeadModel/manhead) are ONLY for the portrait head render, NOT the
     * full body, so they are intentionally not used here.
     */
    private addWornItemModel(parts: ModelData[], itemId: number, female: boolean): void {
        let obj: ObjType;
        try {
            obj = this.objTypeLoader.load(itemId);
        } catch {
            return;
        }
        if (!obj) {
            return;
        }

        const primary = female ? obj.femaleModel : obj.maleModel;
        if (primary < 0) {
            // The item has no worn model for this gender (e.g. a note/placeholder).
            return;
        }

        const itemParts: ModelData[] = [];
        const primaryMd = this.modelLoader.getModel(primary);
        if (primaryMd) {
            itemParts.push(primaryMd);
        }

        const secondary = female ? obj.femaleModel1 : obj.maleModel1;
        if (secondary >= 0) {
            const md = this.modelLoader.getModel(secondary);
            if (md) {
                itemParts.push(md);
            }
        }

        const tertiary = female ? obj.femaleModel2 : obj.maleModel2;
        if (tertiary >= 0) {
            const md = this.modelLoader.getModel(tertiary);
            if (md) {
                itemParts.push(md);
            }
        }

        if (itemParts.length === 0) {
            return;
        }

        // The gender vertical offset (client: `translate(manwearOffsetY, 0, 0)`
        // — first arg is Y). This repo's translate is (x, y, z), so the Y shift
        // goes in the second argument.
        const offsetY = female ? obj.femaleOffset : obj.maleOffset;
        for (const md of itemParts) {
            // Item's own recolour (e.g. trimmed armour, team capes).
            if (obj.recolorFrom) {
                for (let i = 0; i < obj.recolorFrom.length; i++) {
                    md.recolor(obj.recolorFrom[i], obj.recolorTo[i]);
                }
            }
            if (obj.retextureFrom) {
                for (let i = 0; i < obj.retextureFrom.length; i++) {
                    md.retexture(obj.retextureFrom[i], obj.retextureTo[i]);
                }
            }
            if (offsetY !== 0) {
                md.translate(0, offsetY, 0);
            }
            parts.push(md);
        }
    }

    /**
     * Recolour skin/hair/clothes from the player's chosen look indices, using
     * the client's exact `DESIGN_BODY_COLOR` / `DESIGN_HAIR_COLOR` tables. A
     * look of 0 means "default" → no recolour (keeps the authored colour).
     */
    private applyAppearanceColors(merged: ModelData, appearance: PlayerAppearance): void {
        for (let part = 0; part < DESIGN_BODY_COLOR.length; part++) {
            const look = appearance.colors[part] ?? 0;
            if (look === 0) {
                continue;
            }
            const palette = DESIGN_BODY_COLOR[part];
            if (!palette || look >= palette.length) {
                continue;
            }
            merged.recolor(palette[0], palette[look]);
            if (part === 1 && look < DESIGN_HAIR_COLOR.length) {
                // Hair also has a separate palette slot in the client.
                merged.recolor(DESIGN_HAIR_COLOR[0], DESIGN_HAIR_COLOR[look]);
            }
        }
    }

    private transformModel(model: Model, seqType: SeqType, frame: number): Model {
        if (seqType.isSkeletalSeq()) {
            const skeletalSeq = this.skeletalSeqLoader?.load(seqType.skeletalId);
            if (!skeletalSeq) {
                return Model.copyAnimated(model, true, true);
            }
            model = Model.copyAnimated(model, !skeletalSeq.hasAlphaTransform, true);
            model.animateSkeletal(skeletalSeq, frame);
        } else {
            if (!seqType.frameIds || seqType.frameIds.length === 0) {
                return Model.copyAnimated(model, true, true);
            }
            const seqFrame = this.seqFrameLoader.load(seqType.frameIds[frame]);
            if (seqFrame) {
                model = Model.copyAnimated(
                    model,
                    !seqFrame.hasAlphaTransform,
                    !seqFrame.hasColorTransform,
                );
                model.animate(seqFrame, undefined, seqType.op14);
            }
        }
        return model;
    }

    clearCache(): void {
        this.modelCache.clear();
        this.defaultKits = null;
    }
}

/**
 * Stable signature for an appearance so the base model cache hits across ticks
 * (appearance rarely changes; animation changes every frame and is handled by
 * the clone+animate step, not the cache key).
 */
export function appearanceSignature(appearance: PlayerAppearance): string {
    return (
        appearance.gender +
        "|" +
        appearance.equipmentIds.join(",") +
        "|" +
        appearance.colors.join(",")
    );
}
