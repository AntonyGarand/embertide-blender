import type { GameCache } from "../gameCache";
import { type Component, type Listener, readInterface } from "./Component";
import { InterfacePainter, type Painting } from "./InterfacePainter";
import { InterfaceSet } from "./InterfaceSet";
import { ScriptError, ScriptRunner } from "./ScriptRunner";
import { windowFor } from "./windows";

/** Opens an interface as for a new player, and gives what is drawn, back to front. */
export function paintInterface(cache: GameCache, id: number, name: string): Painting[] {
    const { interfaces: index } = cache.files;
    const interfaces = new InterfaceSet(index, windowFor(name, readInterface(index, id)));
    const components = interfaces.group(id);
    const runner = new ScriptRunner(cache, interfaces);
    const listeners = ["onLoad", "onResize", "onTimer"] as const;
    for (const listener of listeners) {
        for (const component of components.flatMap(withChildren)) {
            run(runner, component[listener], component);
        }
    }
    return new InterfacePainter(cache, interfaces).paint(components);
}

const withChildren = (component: Component): Component[] => [
    component,
    ...component.children.flatMap((child) => (child ? withChildren(child) : [])),
];

/** What a script did until it fails stays. */
function run(runner: ScriptRunner, listener: Listener | undefined, component: Component): void {
    if (listener) {
        try {
            runner.handle(listener, component);
        } catch (error) {
            if (!(error instanceof ScriptError)) {
                throw error;
            }
        }
    }
}
