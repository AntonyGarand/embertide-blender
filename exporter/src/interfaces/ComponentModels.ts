import type { Model } from "../../vendor/rs/model/Model";
import { ModelData } from "../../vendor/rs/model/ModelData";
import type { Rectangle } from "../PictureStore";
import type { GameCache } from "../gameCache";
import type { Sprite } from "../sprites";
import { type Component, ModelKind } from "./Component";
import type { ItemIcons } from "./ItemIcons";
import { type View, drawModel } from "./drawModel";

/** Draws the models that are in interfaces. */
export class ComponentModels {
    constructor(
        private readonly cache: GameCache,
        private readonly icons: ItemIcons,
    ) {}

    /** Places are from the middle of the component. */
    draw(component: Component, room: Rectangle): Sprite | undefined {
        const model = this.modelOf(component);
        return model && drawModel(model, this.viewOf(component, model), room, this.cache.textures);
    }

    private viewOf(component: Component, model: Model): View {
        const { modelKind, item, itemCount, viewWidth, rawWidth } = component;
        if (modelKind === ModelKind.ITEM) {
            model.calculateBoundsCylinder();
            const view = this.icons.viewOf(item, itemCount, viewWidth || rawWidth);
            return { ...view, lift: model.height >> 1 };
        }
        return {
            x: component.modelX,
            y: component.modelY,
            pitch: component.rotationX,
            yaw: component.rotationY,
            roll: component.rotationZ,
            zoom: component.zoom,
            orthographic: component.orthographic,
        };
    }

    /** That of the player is left out, as there is none. */
    private modelOf({ modelKind, model, item, itemCount }: Component): Model | undefined {
        switch (modelKind) {
            case ModelKind.ITEM:
                return item >= 0 ? this.cache.objModels.getModel(item, itemCount) : undefined;
            case ModelKind.MODEL:
                return model >= 0 ? this.light(this.cache.models.getModel(model)) : undefined;
            case ModelKind.NPC_HEAD:
                return model >= 0 ? this.headOf(model) : undefined;
            default:
                return undefined;
        }
    }

    private headOf(npcId: number): Model | undefined {
        const { npcTypes, models, vars } = this.cache;
        const type = npcTypes.load(npcId);
        const shown = type.transforms ? type.transform(vars, npcTypes) : type;
        const parts = (shown?.chatheadModelIds ?? []).flatMap((id) => models.getModel(id) ?? []);
        if (!shown || parts.length === 0) {
            return undefined;
        }
        const head = ModelData.merge(parts, parts.length);
        shown.recolorFrom?.forEach((from, i) => head.recolor(from, shown.recolorTo[i]));
        shown.retextureFrom?.forEach((from, i) => head.retexture(from, shown.retextureTo[i]));
        return this.light(head);
    }

    private light(model: ModelData | undefined): Model | undefined {
        return model?.light(this.cache.textures, 64, 768, -50, -10, -50);
    }
}
