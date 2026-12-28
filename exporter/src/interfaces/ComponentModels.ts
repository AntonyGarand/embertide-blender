import type { Model } from "../../vendor/rs/model/Model";
import type { Rectangle } from "../PictureStore";
import type { GameCache } from "../gameCache";
import type { Sprite } from "../sprites";
import { type Component, ModelKind } from "./Component";
import type { ItemIcons } from "./ItemIcons";
import { type View, drawModel } from "./drawModel";
import { lightPlainly } from "../models";
import { npcHead } from "./heads";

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
    private modelOf(component: Component): Model | undefined {
        const { modelKind, model, ownModel, item, itemCount } = component;
        if (ownModel) {
            return ownModel;
        }
        switch (modelKind) {
            case ModelKind.ITEM:
                return item >= 0 ? this.cache.objModels.getModel(item, itemCount) : undefined;
            case ModelKind.MODEL: {
                const data = model >= 0 ? this.cache.models.getModel(model) : undefined;
                return data && lightPlainly(this.cache, data);
            }
            case ModelKind.NPC_HEAD:
                return model >= 0 ? npcHead(this.cache, model) : undefined;
            default:
                return undefined;
        }
    }
}
