import type { CacheIndex } from "../../vendor/rs/cache/CacheIndex";
import { type Component, readInterface } from "./Component";
import { type Box, boxOf } from "./layout";

/** The interfaces that scripts can get at, which are read when first asked for. */
export class InterfaceSet {
    private readonly groups = new Map<number, Map<number, Component>>();

    constructor(
        private readonly index: CacheIndex,
        /** The room there is for an interface. */
        readonly window: { width: number; height: number },
    ) {}

    group(id: number): Component[] {
        return [...this.open(id).values()];
    }

    find(id: number): Component | undefined {
        return this.open(id >> 16).get(id);
    }

    boxOf(component: Component): Box {
        return boxOf(component, this.window);
    }

    private open(id: number): Map<number, Component> {
        let components = this.groups.get(id);
        if (!components) {
            components = new Map(
                readInterface(this.index, id).map((component) => [component.id, component]),
            );
            this.groups.set(id, components);
        }
        return components;
    }
}
