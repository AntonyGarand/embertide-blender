import { Component, type ComponentType, ModelKind } from "../Component";
import { type Instruction, ScriptError, type ScriptRunner, type Value } from "../ScriptRunner";
import { ScriptArray } from "../ScriptArray";

/** How a component tells or changes something about itself. */
type Action = (component: Component, run: ScriptRunner) => Value | boolean | void;

/** Actions on a component given by its id have a number this much higher. */
const BY_ID = 1000;

const ACTIONS: [number, Action][] = [
    [
        1000,
        (component, run) => {
            const [rawX, rawY, xMode, yMode] = run.take(4);
            Object.assign(component, { rawX, rawY, xMode, yMode });
        },
    ],
    [
        1001,
        (component, run) => {
            const [rawWidth, rawHeight, widthMode, heightMode] = run.take(4);
            Object.assign(component, { rawWidth, rawHeight, widthMode, heightMode });
        },
    ],
    [1003, (component, run) => void (component.hidden = isTrue(run))],
    [1100, (component, run) => void ([component.scrollX, component.scrollY] = run.take(2))],
    [1101, (component, run) => void (component.color = run.number())],
    [1102, (component, run) => void (component.filled = isTrue(run))],
    [1103, (component, run) => void (component.transparency = run.number())],
    [1104, (component, run) => void (component.lineWidth = run.number())],
    [1105, (component, run) => void (component.sprite = run.number())],
    [1106, (component, run) => void (component.angle = run.number())],
    [1107, (component, run) => void (component.tiled = isTrue(run))],
    [1108, (component, run) => setModel(component, ModelKind.MODEL, run.number())],
    [
        1109,
        (component, run) => {
            const [modelX, modelY, rotationX, rotationY, rotationZ, zoom] = run.take(6);
            Object.assign(component, { modelX, modelY, rotationX, rotationY, rotationZ, zoom });
        },
    ],
    [1111, (component, run) => void (component.orthographic = isTrue(run))],
    [1112, (component, run) => void (component.text = run.text())],
    [1113, (component, run) => void (component.font = run.number())],
    [
        1114,
        (component, run) => {
            [component.xAlign, component.yAlign, component.lineHeight] = run.take(3);
        },
    ],
    [1115, (component, run) => void (component.shadowed = isTrue(run))],
    [1116, (component, run) => void (component.outline = run.number())],
    [1117, (component, run) => void (component.spriteShadow = run.number())],
    [1118, (component, run) => void (component.flippedV = isTrue(run))],
    [1119, (component, run) => void (component.flippedH = isTrue(run))],
    [
        1120,
        (component, run) => void ([component.scrollWidth, component.scrollHeight] = run.take(2)),
    ],
    [1123, (component, run) => void (component.color2 = run.number())],
    [1124, (component, run) => void (component.transparencyBottom = run.number())],
    [1125, (component, run) => void (component.fillMode = run.number())],
    [1126, (component, run) => void (component.lineRises = isTrue(run))],
    [1200, (component, run) => setItem(component, run, 2)],
    [1201, (component, run) => setModel(component, ModelKind.NPC_HEAD, run.number())],
    [1202, (component) => setModel(component, ModelKind.PLAYER, -1)],
    [1205, (component, run) => setItem(component, run, 0)],
    [1212, (component, run) => setItem(component, run, 1)],
    [1408, (component, run) => void (component.onTimer = takeListener(run))],
    [1427, (component, run) => void (component.onResize = takeListener(run))],
    [1500, (component, run) => run.interfaces.boxOf(component).x],
    [1501, (component, run) => run.interfaces.boxOf(component).y],
    [1502, (component, run) => run.interfaces.boxOf(component).width],
    [1503, (component, run) => run.interfaces.boxOf(component).height],
    [1504, (component) => component.hidden],
    [1505, (component) => component.parent?.id ?? -1],
    [1506, (component) => component.parent?.id ?? -1],
    [1600, (component) => component.scrollX],
    [1601, (component) => component.scrollY],
    [1602, (component) => component.text],
    [1603, (component) => component.scrollWidth],
    [1604, (component) => component.scrollHeight],
    [1605, (component) => component.zoom],
    [1606, (component) => component.rotationX],
    [1607, (component) => component.rotationZ],
    [1608, (component) => component.rotationY],
    [1609, (component) => component.transparency],
    [1610, (component) => component.transparencyBottom],
    [1611, (component) => component.color],
    [1612, (component) => component.color2],
    [1700, (component) => component.item],
    [1701, (component) => (component.item === -1 ? 0 : component.itemCount)],
    [1702, (component) => component.child],
];

/** What waits for the player to do something. */
const LISTENERS = Array.from({ length: 41 }, (_, i) => 1400 + i).filter(
    (id) => id !== 1408 && id !== 1427,
);

export const COMPONENTS: [number, Instruction][] = [
    ...LISTENERS.map((id): [number, Action] => [id, (_, run) => void takeListener(run)]),
    ...ACTIONS,
].flatMap(([id, act]): [number, Instruction][] => [
    [id, (run, operand) => act(run.target(operand), run)],
    [id + BY_ID, (run) => act(run.component(), run)],
]);

COMPONENTS.push(
    [
        100,
        (run, operand) => {
            const [id, type, child] = run.take(4);
            run.targets[operand] = create(known(run.interfaces.find(id)), type, child);
        },
    ],
    [
        101,
        (run, operand) => {
            const { parent, child } = run.target(operand);
            delete parent?.children[child];
        },
    ],
    [102, (run) => void (run.component().children = [])],
    [
        105,
        (run, operand) => {
            const [id, from, to] = run.take(3);
            const parent = known(run.interfaces.find(id));
            const { child: _, parent: __, ...look } = known(parent.children[from]);
            run.targets[operand] = Object.assign(create(parent, look.type, to), look);
        },
    ],
    [
        106,
        (run, operand) => {
            const [type, child] = run.take(2);
            run.targets[operand] = create(run.target(operand), type, child);
        },
    ],
    [
        107,
        (run, operand) => {
            const [type, child] = run.take(2);
            run.targets[operand] = create(known(run.target(operand).parent), type, child);
        },
    ],
    [
        200,
        (run, operand) => {
            const [id, child] = run.take(2);
            return choose(run, operand, childOf(run, id, child));
        },
    ],
    [201, (run, operand) => choose(run, operand, run.interfaces.find(run.number()))],
    [202, (run, operand) => choose(run, operand, run.target(operand).parent)],
    [203, (run, operand) => void searchFrom(run, run.target(operand), run.number())],
    [204, (run) => run.children[run.nextChild++]?.child ?? -1],
    [
        205,
        (run) => {
            const [id, start] = run.take(2);
            searchFrom(run, run.interfaces.find(id), start);
        },
    ],
    [206, (run) => run.children[run.nextChild++]?.child ?? -1],
    [209, (run, operand) => run.target(operand).parent?.child ?? -1],
    [
        210,
        (run, operand) => {
            const [type, otherType] = run.take(2);
            const other = run.typed(otherType);
            const otherParam = run.number();
            const value = run.typed(type);
            const param = run.number();
            const inside = everyChild(run.interfaces.find(run.number()));
            const isWanted = (component: Component) =>
                hasParam(run, component, param, value) &&
                (otherParam === -1 || hasParam(run, component, otherParam, other));
            return choose(run, operand, inside.find(isWanted));
        },
    ],
    [
        211,
        (run) => {
            const [depth, id, child] = run.take(3);
            return search(run, childOf(run, id, child), depth);
        },
    ],
    [212, (run, operand) => search(run, run.target(operand), run.number())],
    [213, (run, operand) => choose(run, operand, run.children[run.nextChild++])],
    [214, (run) => run.children[run.nextChild++]?.child ?? -1],
    [
        215,
        (run) =>
            new ScriptArray(
                run.children.map(({ child }) => child),
                false,
            ),
    ],
    [
        216,
        (run) => {
            const value = run.typed(run.number());
            const param = run.number();
            run.children = run.children.filter((child) => hasParam(run, child, param, value));
            run.nextChild = 0;
            return run.children.length;
        },
    ],
    [222, (run, operand) => choose(run, 1 - operand, run.target(operand))],
    [1703, (run, operand) => paramOf(run, run.target(operand), run.number())],
    [
        1704,
        (run, operand) => {
            const value = run.typed(run.number());
            run.target(operand).params.set(run.number(), value);
        },
    ],
    // Whether another interface is in it.
    [2702, (run) => run.number() < 0],
    [
        2703,
        (run) => {
            const [param, id, child] = run.take(3);
            return paramOf(run, known(childOf(run, id, child)), param);
        },
    ],
    [
        2704,
        (run) => {
            const [id, child, type] = run.take(3);
            const value = run.typed(type);
            known(childOf(run, id, child)).params.set(run.number(), value);
        },
    ],
);

const isTrue = (run: ScriptRunner) => run.number() === 1;

function known(component: Component | undefined): Component {
    if (!component) {
        throw new ScriptError("There is no such component");
    }
    return component;
}

function create(parent: Component, type: ComponentType, child: number): Component {
    return (parent.children[child] = new Component(parent.id, type, parent, child));
}

/** Makes it the one that instructions are about, if there is one. */
function choose(run: ScriptRunner, operand: number, component?: Component): boolean {
    if (component) {
        run.targets[operand] = component;
    }
    return component !== undefined;
}

/** The component itself if there is no number of a child. */
function childOf(run: ScriptRunner, id: number, child: number): Component | undefined {
    const component = run.interfaces.find(id);
    return child === -1 ? component : component?.children[child];
}

const childrenOf = (component: Component) =>
    [...component.parts, ...component.children].filter((child) => child !== undefined);

function everyChild(component?: Component): Component[] {
    return component ? childrenOf(component).flatMap((child) => [child, ...everyChild(child)]) : [];
}

function searchFrom(run: ScriptRunner, component: Component | undefined, start: number): void {
    run.children = (component?.children ?? []).filter(
        (child) => child !== undefined && child.child > start,
    ) as Component[];
    run.nextChild = 0;
}

/** Finds those in a component, or with a depth of 2, also those in them. */
function search(run: ScriptRunner, component: Component | undefined, depth: number): number {
    run.children = depth === 1 && component ? childrenOf(component) : everyChild(component);
    run.nextChild = 0;
    return run.children.length;
}

function paramOf(run: ScriptRunner, component: Component, param: number): Value {
    return component.params.get(param) ?? run.cache.data.param(undefined, param);
}

function hasParam(run: ScriptRunner, component: Component, param: number, value: Value): boolean {
    return paramOf(run, component, param) === value;
}

function setModel(component: Component, modelKind: ModelKind, model: number): void {
    Object.assign(component, { modelKind, model });
}

function setItem(component: Component, run: ScriptRunner, itemCountMode: number): void {
    const [item, itemCount] = run.take(2);
    Object.assign(component, { modelKind: ModelKind.ITEM, item, itemCount, itemCountMode });
}

/** A script with its arguments, and the variables or such that it waits for. */
function takeListener(run: ScriptRunner): (number | string)[] | undefined {
    let types = run.text();
    if (types.endsWith("Y")) {
        run.take(run.number());
        types = types.slice(0, -1);
    }
    const values = [...types]
        .reverse()
        .map((type) => ("sWX".includes(type) ? run.object() : run.number()))
        .reverse();
    const script = run.number();
    return script === -1 ? undefined : [script, ...(values as (number | string)[])];
}
