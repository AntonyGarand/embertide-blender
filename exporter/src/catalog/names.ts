/** Names that Jagex uses, by id. Most are in words with underscores between them. */
export type InternalNames = Record<
    | "npc"
    | "scenery"
    | "effect"
    | "animation"
    | "interface"
    | "sprite"
    | "sound"
    | "music"
    | "jingle",
    string[]
> & {
    /** By the number of the interface, and of the component in it. */
    component: string[][];
};

/** Loads them only where they are needed, as there are many. */
export async function loadInternalNames(): Promise<InternalNames> {
    return (await import("../../data/names.json")).default;
}
