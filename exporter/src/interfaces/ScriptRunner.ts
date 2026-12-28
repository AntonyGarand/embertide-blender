import type { GameCache } from "../gameCache";
import { Component, ComponentType, type Listener } from "./Component";
import type { InterfaceSet } from "./InterfaceSet";
import { type Script, readScript } from "./Script";
import { ScriptArray } from "./ScriptArray";
import { INSTRUCTIONS } from "./instructions";

/** What scripts work with. They keep numbers, longs and all others apart. */
export type Value = number | bigint | string | ScriptArray | null;

/** Takes values from the runner, and gives those that it returns. */
export type Instruction = (
    run: ScriptRunner,
    operand: number,
) => Value | boolean | readonly Value[] | void;

/** The instructions that need to know where the script is, or its variables. */
enum Flow {
    PUSH_NUMBER = 0,
    PUSH_TEXT = 3,
    JUMP = 6,
    IF_NOT_EQUAL = 7,
    IF_EQUAL = 8,
    IF_LESS = 9,
    IF_GREATER = 10,
    RETURN = 21,
    IF_LESS_OR_EQUAL = 31,
    IF_GREATER_OR_EQUAL = 32,
    LOAD_NUMBER = 33,
    STORE_NUMBER = 34,
    LOAD_OBJECT = 35,
    STORE_OBJECT = 36,
    CALL = 40,
    DEFINE_ARRAY = 44,
    LOAD_ELEMENT = 45,
    STORE_ELEMENT = 46,
    SWITCH = 60,
    PUSH_LONG = 61,
    LOAD_LONG = 66,
    STORE_LONG = 67,
    IF_LONG_NOT_EQUAL = 68,
    IF_LONG_EQUAL = 69,
    IF_LONG_LESS = 70,
    IF_LONG_GREATER = 71,
    IF_LONG_LESS_OR_EQUAL = 72,
    IF_LONG_GREATER_OR_EQUAL = 73,
}

/** Arguments that stand for the component a script runs for. */
const EVENT_COMPONENT = -2147483645;
const EVENT_CHILD = -2147483643;
/** Type of values that are text. */
export const TEXT = 2;

const MAX_DEPTH = 50;
/** Scripts that need more wait for something that never happens. */
const MAX_STEPS = 5_000_000;

export class ScriptError extends Error {}

/** Runs the game's own scripts, as far as they are about interfaces. */
export class ScriptRunner {
    /** What instructions without the id of a component are about: there can be two. */
    readonly targets: (Component | undefined)[] = [];
    /** What was searched for last, in turns. */
    rows: number[] = [];
    nextRow = 0;
    children: Component[] = [];
    nextChild = 0;
    /** What the client remembers. */
    readonly numbersKept = new Map<number, number>();
    readonly textsKept = new Map<number, string>();

    private numbers: number[] = [];
    private objects: (string | ScriptArray | null)[] = [];
    private longs: bigint[] = [];
    private readonly scripts = new Map<number, Script | undefined>();
    private depth = 0;
    private steps = 0;

    constructor(
        readonly cache: GameCache,
        readonly interfaces: InterfaceSet,
    ) {}

    /** Runs a script for a component. Throws a `ScriptError` for what it can't do. */
    handle([id, ...values]: Listener, component: Component): void {
        this.targets.splice(0, 2, component, component);
        [this.numbers, this.objects, this.longs] = [[], [], []];
        this.depth = 0;
        this.steps = 0;
        for (const value of values) {
            const isEvent = value === EVENT_COMPONENT || value === EVENT_CHILD;
            const { id, child } = component;
            this.push(isEvent ? (value === EVENT_COMPONENT ? id : child) : value);
        }
        this.call(Number(id));
    }

    push(value: Value): void {
        if (typeof value === "number") {
            this.numbers.push(value | 0);
        } else if (typeof value === "bigint") {
            this.longs.push(BigInt.asIntN(64, value));
        } else {
            this.objects.push(value);
        }
    }

    number(): number {
        return pop(this.numbers);
    }

    /** In the order in which they were given. */
    take(count: number): number[] {
        return popMany(this.numbers, count);
    }

    long(): bigint {
        return pop(this.longs);
    }

    object(): string | ScriptArray | null {
        return pop(this.objects);
    }

    text(): string {
        const value = this.object();
        return typeof value === "string" ? value : "";
    }

    array(): ScriptArray {
        const value = this.object();
        if (value instanceof ScriptArray) {
            return value;
        }
        throw new ScriptError("There is no list");
    }

    /** A number, or a text if the type says so. */
    typed(type: number): number | string {
        return type === TEXT ? this.text() : this.number();
    }

    target(operand: number): Component {
        const target = this.targets[operand];
        if (!target) {
            throw new ScriptError("There is no component to work on");
        }
        return target;
    }

    /** By its id. Changes to one that doesn't exist have no effect. */
    component(): Component {
        const id = this.number();
        return this.interfaces.find(id) ?? new Component(id, ComponentType.LAYER);
    }

    private call(id: number): void {
        if (!this.scripts.has(id)) {
            this.scripts.set(id, readScript(this.cache.files.scripts, id));
        }
        const script = this.scripts.get(id);
        if (!script) {
            throw new ScriptError(`There is no script ${id}`);
        }
        if (++this.depth > MAX_DEPTH) {
            throw new ScriptError("Scripts keep calling each other");
        }
        this.run(script);
        this.depth--;
    }

    private run({ instructions, operands, switches, arguments: counts }: Script): void {
        const numbers = popMany(this.numbers, counts.numbers);
        const objects = popMany(this.objects, counts.objects);
        const longs = popMany(this.longs, counts.longs);
        for (let at = 0; ; at++) {
            if (++this.steps > MAX_STEPS) {
                throw new ScriptError("The script doesn't end");
            }
            const operand = operands[at];
            const index = Number(operand);
            switch (instructions[at]) {
                case Flow.PUSH_NUMBER:
                case Flow.PUSH_TEXT:
                case Flow.PUSH_LONG:
                    this.push(operand);
                    break;
                case Flow.LOAD_NUMBER:
                    this.push(numbers[index] ?? 0);
                    break;
                case Flow.STORE_NUMBER:
                    numbers[index] = this.number();
                    break;
                case Flow.LOAD_OBJECT:
                    this.push(objects[index] ?? null);
                    break;
                case Flow.STORE_OBJECT:
                    objects[index] = this.object();
                    break;
                case Flow.LOAD_LONG:
                    this.push(longs[index] ?? 0n);
                    break;
                case Flow.STORE_LONG:
                    longs[index] = this.long();
                    break;
                case Flow.DEFINE_ARRAY:
                    objects[index >> 16] = ScriptArray.ofLength(index & 0xffff, this.number());
                    break;
                case Flow.LOAD_ELEMENT:
                    this.push(elementAt(objects[index], this.number()));
                    break;
                case Flow.STORE_ELEMENT:
                    this.storeElement(objects[index]);
                    break;
                case Flow.CALL:
                    this.call(index);
                    break;
                case Flow.JUMP:
                    at += index;
                    break;
                case Flow.SWITCH:
                    at += switches[index].get(this.number()) ?? 0;
                    break;
                case Flow.RETURN:
                    return;
                default:
                    if (instructions[at] in COMPARISONS) {
                        at += this.compare(instructions[at]) ? index : 0;
                    } else {
                        this.perform(instructions[at], index);
                    }
            }
        }
    }

    private compare(instruction: number): boolean {
        const [isLong, test] = COMPARISONS[instruction];
        const second = isLong ? this.long() : this.number();
        const first = isLong ? this.long() : this.number();
        return test(first, second);
    }

    private storeElement(array: Value | undefined): void {
        const isText = array instanceof ScriptArray && array.isText;
        const value = isText ? this.text() : this.number();
        const index = this.number();
        elementAt(array, index);
        (array as ScriptArray).values[index] = value;
    }

    private perform(instruction: number, operand: number): void {
        const perform = INSTRUCTIONS.get(instruction);
        if (!perform) {
            throw new ScriptError(`Unknown instruction ${instruction}`);
        }
        const result = perform(this, operand);
        for (const value of Array.isArray(result) ? result : [result]) {
            if (value !== undefined) {
                this.push(typeof value === "boolean" ? Number(value) : value);
            }
        }
    }
}

type Comparison = [isLong: boolean, (a: number | bigint, b: number | bigint) => boolean];

const COMPARISONS: Record<number, Comparison> = {
    [Flow.IF_NOT_EQUAL]: [false, (a, b) => a !== b],
    [Flow.IF_EQUAL]: [false, (a, b) => a === b],
    [Flow.IF_LESS]: [false, (a, b) => a < b],
    [Flow.IF_GREATER]: [false, (a, b) => a > b],
    [Flow.IF_LESS_OR_EQUAL]: [false, (a, b) => a <= b],
    [Flow.IF_GREATER_OR_EQUAL]: [false, (a, b) => a >= b],
    [Flow.IF_LONG_NOT_EQUAL]: [true, (a, b) => a !== b],
    [Flow.IF_LONG_EQUAL]: [true, (a, b) => a === b],
    [Flow.IF_LONG_LESS]: [true, (a, b) => a < b],
    [Flow.IF_LONG_GREATER]: [true, (a, b) => a > b],
    [Flow.IF_LONG_LESS_OR_EQUAL]: [true, (a, b) => a <= b],
    [Flow.IF_LONG_GREATER_OR_EQUAL]: [true, (a, b) => a >= b],
};

function pop<T>(stack: T[]): T {
    return popMany(stack, 1)[0];
}

function popMany<T>(stack: T[], count: number): T[] {
    if (stack.length < count) {
        throw new ScriptError("The script takes more than there is");
    }
    return stack.splice(stack.length - count, count);
}

function elementAt(array: Value | undefined, index: number): number | string {
    const value = array instanceof ScriptArray ? array.values[index] : undefined;
    if (value === undefined) {
        throw new ScriptError("There is no such place in the list");
    }
    return value;
}
