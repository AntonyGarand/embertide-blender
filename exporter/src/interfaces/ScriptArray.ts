const STRING_CODE = "s".charCodeAt(0);
const NUMBER_CODE = "i".charCodeAt(0);

/** A list that scripts share. Its length only changes when something is put in. */
export class ScriptArray {
    constructor(
        readonly values: (number | string)[],
        readonly isText: boolean,
    ) {}

    static ofLength(typeCode: number, length: number): ScriptArray {
        const isText = typeCode === STRING_CODE;
        const empty = isText ? "" : typeCode === NUMBER_CODE ? 0 : -1;
        return new ScriptArray(new Array(length).fill(empty), isText);
    }

    /** From one place up to another, where -1 is the end. */
    range(start: number, end: number): (number | string)[] {
        return this.values.slice(start, end === -1 ? undefined : end);
    }

    /** Puts the values in order, and those of another list in the same. */
    sort(other: ScriptArray | null): void {
        const order = this.values
            .map((_, i) => i)
            .sort((a, b) => compare(this.values[a], this.values[b]));
        for (const { values } of other ? [this, other] : [this]) {
            const before = [...values];
            order.forEach((from, to) => (values[to] = before[from]));
        }
    }
}

export function compare(a: number | string, b: number | string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}
