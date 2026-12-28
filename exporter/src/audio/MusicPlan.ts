/** A track that starts to play. It goes on until it is over or another one starts. */
export interface MusicCue {
    track: number;
    tick: number;
}

/** Decides what plays, as someone goes from place to place. */
export class MusicPlan {
    readonly cues: MusicCue[] = [];

    /** @param lengthOf Ticks a track takes. */
    constructor(private readonly lengthOf: (track: number) => number) {}

    /**
     * @param places Tracks of each area they are in, the most telling first. Without any,
     * what was playing goes on.
     */
    addTick(tick: number, places: number[][]): void {
        const current = this.cues[this.cues.length - 1];
        const fits = places.find((tracks) => tracks.includes(current?.track));
        if (places.length > 0 && !fits) {
            this.cues.push({ track: places[0][0], tick });
        } else if (current && tick >= current.tick + this.lengthOf(current.track)) {
            // Those of a place take turns.
            const turns = fits ?? [current.track];
            const next = turns[(turns.indexOf(current.track) + 1) % turns.length];
            this.cues.push({ track: next, tick });
        }
    }
}
