import { type Instruction, ScriptError } from "../ScriptRunner";

const ofNumbers =
    (count: number, calculate: (...numbers: number[]) => number | boolean): Instruction =>
    (run) =>
        calculate(...run.take(count));

const ofLongs =
    (calculate: (a: bigint, b: bigint) => bigint): Instruction =>
    (run) => {
        const b = run.long();
        return calculate(run.long(), b);
    };

function divide(a: number, b: number): number {
    if (b === 0) {
        throw new ScriptError("The script divides by zero");
    }
    return Math.trunc(a / b);
}

/** Computed without the limits of numbers in scripts. */
const scale = (a: number, b: number, c: number) => {
    divide(a, b);
    return Number((BigInt(c) * BigInt(a)) / BigInt(b));
};

/** The game has 16384 steps in a turn, and that many in a whole. */
const TURN = 16384;
const RADIANS = (2 * Math.PI) / TURN;
const maskOf = (low: number, high: number) => ((1 << (high - low + 1)) - 1) << low;

/** Places in the world are packed as a level with an x and y of 14 bits. */
const packPlace = (level: number, x: number, y: number) => (level << 28) | (x << 14) | y;

export const MATH: [number, Instruction][] = [
    [3309, ofNumbers(1, (place) => (place >> 14) & 0x3fff)],
    [3310, ofNumbers(1, (place) => place >> 28)],
    [3311, ofNumbers(1, (place) => place & 0x3fff)],
    [3325, ofNumbers(4, (place, x, level, y) => place + packPlace(level, x, y))],
    [4000, ofNumbers(2, (a, b) => a + b)],
    [4001, ofNumbers(2, (a, b) => a - b)],
    [4002, ofNumbers(2, Math.imul)],
    [4003, ofNumbers(2, divide)],
    // Pictures come out the same every time without chance.
    [4004, ofNumbers(1, () => 0)],
    [4005, ofNumbers(1, () => 0)],
    [4006, ofNumbers(5, (y0, y1, x0, x1, x) => y0 + divide((y1 - y0) * (x - x0), x1 - x0))],
    [4007, ofNumbers(2, (a, percent) => a + divide(a * percent, 100))],
    [4008, ofNumbers(2, (a, bit) => a | (1 << bit))],
    [4009, ofNumbers(2, (a, bit) => a & ~(1 << bit))],
    [4010, ofNumbers(2, (a, bit) => (a & (1 << bit)) !== 0)],
    [4011, ofNumbers(2, (a, b) => a - divide(a, b) * b)],
    [4012, ofNumbers(2, Math.pow)],
    [4013, ofNumbers(2, (a, b) => (b === 0 ? 2147483647 : Math.floor(a ** (1 / b))))],
    [4014, ofNumbers(2, (a, b) => a & b)],
    [4015, ofNumbers(2, (a, b) => a | b)],
    [4016, ofNumbers(2, Math.min)],
    [4017, ofNumbers(2, Math.max)],
    [4018, ofNumbers(3, scale)],
    [4025, ofNumbers(1, (a) => (a >>> 0).toString(2).replaceAll("0", "").length)],
    [4026, ofNumbers(2, (a, bit) => a ^ (1 << bit))],
    [4027, ofNumbers(3, (a, low, high) => a | maskOf(low, high))],
    [4028, ofNumbers(3, (a, low, high) => a & ~maskOf(low, high))],
    [4029, ofNumbers(3, (a, low, high) => (a & maskOf(low, high)) >>> low)],
    [
        4030,
        ofNumbers(4, (a, bits, low, high) => {
            const mask = maskOf(low, high);
            return (a & ~mask) | (Math.min(bits, mask >>> low) << low);
        }),
    ],
    [4032, ofNumbers(1, (angle) => Math.trunc(Math.sin(angle * RADIANS) * TURN))],
    [4033, ofNumbers(1, (angle) => Math.trunc(Math.cos(angle * RADIANS) * TURN))],
    [4035, ofNumbers(1, Math.abs)],
    [4037, ofLongs((a, b) => a + b)],
    [4038, ofLongs((a, b) => a - b)],
    [4039, ofLongs((a, b) => a * b)],
    [4040, ofLongs((a, b) => (b === 0n ? 0n : a / b))],
    [4041, ofLongs((a, b) => (a < b ? a : b))],
    [4042, ofLongs((a, b) => (a > b ? a : b))],
    [
        4043,
        (run) => {
            const [c, b, a] = [run.long(), run.long(), run.long()];
            return b === 0n ? 0n : (a * c) / b;
        },
    ],
    [4044, (run) => BigInt(run.number())],
    [
        4060,
        (run) => {
            const [a, b] = run.take(2);
            return BigInt(a) * BigInt(b);
        },
    ],
    [4062, (run) => Number(BigInt.asIntN(32, run.long()))],
];
