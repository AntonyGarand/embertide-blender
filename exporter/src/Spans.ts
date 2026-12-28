/** A stretch of ticks: the first, and the one after the last. */
export type Span = [start: number, end: number];

/** When something is there. */
export class Spans {
    readonly list: Span[] = [];

    /** Spans have to be added in order; those that touch become one. */
    add(start: number, end: number): void {
        const last = this.list[this.list.length - 1];
        if (last && last[1] >= start) {
            last[1] = Math.max(last[1], end);
        } else {
            this.list.push([start, end]);
        }
    }

    /** The tick after the last one. */
    get end(): number {
        return this.list[this.list.length - 1]?.[1] ?? -Infinity;
    }
}
