import type { ArrayRef, BinaryWriter } from "./BinaryWriter";

/** A picture shown over something, or on the screen. */
export interface OverlayData {
    name: string;
    picture: number;
    /** What it hangs from; heights change while something moves. */
    at: "head" | "middle" | "screen";
    /** Height over that, in tiles. */
    above: number;
    /** Where the origin of the picture goes from there, in pixels right and up. */
    offset: [x: number, y: number];
    /** Stretches of ticks it is there: first, and one after the last. */
    visible: [number, number][];
}

/** The overlays of something. */
export interface OverlaySet {
    /** Tick and height of its head over the ground in tiles, at every change. */
    heights: ArrayRef;
    /** How far to bring them to the camera so that what they are over doesn't hide them. */
    reach: number;
    overlays: OverlayData[];
}

/** Tells for every tick which overlays there are; equal ones are written once. */
export class OverlayTrack {
    private readonly entries = new Map<string, OverlayData>();
    private readonly heights: number[] = [];
    private reach = 0;

    /** Has to be known by the time something is shown over it. */
    setHeight(tick: number, height: number, reach: number): void {
        if (this.heights[this.heights.length - 1] !== height) {
            this.heights.push(tick, height);
        }
        this.reach = Math.max(this.reach, reach);
    }

    show(tick: number, overlay: Omit<OverlayData, "visible">): void {
        const key = JSON.stringify(overlay);
        let entry = this.entries.get(key);
        if (!entry) {
            this.entries.set(key, (entry = { ...overlay, visible: [] }));
        }
        const last = entry.visible[entry.visible.length - 1];
        if (last && last[1] >= tick) {
            last[1] = tick + 1;
        } else {
            entry.visible.push([tick, tick + 1]);
        }
    }

    get overlays(): OverlayData[] {
        return [...this.entries.values()];
    }

    write(out: BinaryWriter): OverlaySet | null {
        const { overlays, reach } = this;
        return overlays.length > 0 ? { heights: out.floats(this.heights), reach, overlays } : null;
    }
}
