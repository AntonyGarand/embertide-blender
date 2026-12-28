import type { ContourGroundInfo } from "../vendor/rs/config/loctype/LocModelLoader";
import { LocModelType } from "../vendor/rs/config/loctype/LocModelType";
import type { NpcType } from "../vendor/rs/config/npctype/NpcType";
import type { SpotAnimType } from "../vendor/rs/config/spotanimtype/SpotAnimType";
import { Model } from "../vendor/rs/model/Model";
import type { ModelData } from "../vendor/rs/model/ModelData";
import { withSeqHandItems } from "../vendor/rs/player/PlayerComposition";
import type { AppearanceChange } from "../vendor/mapviewer/replay/Recording";
import type { ColorChanges } from "./MeshStore";
import type { RigSource } from "./RigStore";
import type { GameCache } from "./gameCache";

/** Units a turn; `Model.rotate` turns clockwise seen from above. */
const FULL_TURN = 2048;
const EIGHTH_TURN = 256;
/** For both a sequence and its frame: the model as it was made. */
const STILL_SEQ = -1;

/** The game stretches width in both directions of the ground. */
const toScale = (width: number, height: number): [number, number, number] => [
    width / 128,
    width / 128,
    height / 128,
];

/** The same model with some colours replaced. */
export const withColors = (source: RigSource, colors: ColorChanges): RigSource => ({
    ...source,
    key: colors.size > 0 ? `${source.key}#${JSON.stringify([...colors])}` : source.key,
    colors,
});

/** What an NPC is for a new player: some change with quests and the like. */
export function shownNpc({ npcTypes, vars }: GameCache, npcId: number): NpcType | undefined {
    const type = npcTypes.load(npcId);
    return type.transforms ? type.transform(vars, npcTypes) : type;
}

export function npcSource(cache: GameCache, npcId: number): RigSource | undefined {
    const type = shownNpc(cache, npcId);
    if (!type?.modelIds) {
        return undefined;
    }
    return {
        key: `npc:${type.id}`,
        name: named(type.name, "NPC", type.id),
        build: () => {
            const stretched = cache.npcModels.getModel(type, STILL_SEQ, STILL_SEQ);
            // The loader keeps the model as it was before being stretched.
            return cache.npcModels.modelCache.get(type.id) ?? stretched;
        },
        scale: toScale(type.widthScale, type.heightScale),
    };
}

export function itemSource(cache: GameCache, itemId: number): RigSource {
    return {
        key: `item:${itemId}`,
        name: named(cache.objTypes.load(itemId).name, "Item", itemId),
        build: () => cache.objModels.getModel(itemId, 1),
    };
}

export function playerSource(
    cache: GameCache,
    appearance: AppearanceChange,
    name: string,
    seqId: number,
): RigSource {
    // Some animations put a tool in the player's hands.
    const seqType = seqId >= 0 ? cache.seqTypes.load(seqId) : undefined;
    const [left, right] = [seqType?.leftHandItem ?? -1, seqType?.rightHandItem ?? -1];
    const shown = withSeqHandItems(appearance, left, right);
    return {
        key: `player:${appearance.key}:${left},${right}`,
        name,
        build: () => cache.playerModels.getModel(shown, STILL_SEQ, STILL_SEQ),
    };
}

export function spotAnimSource(cache: GameCache, type: SpotAnimType): RigSource {
    return {
        key: `graphic:${type.id}`,
        name: `Graphic ${type.id}`,
        build: () => cache.playerModels.getSpotAnimModel(type, STILL_SEQ, 0),
        scale: toScale(type.widthScale, type.heightScale),
    };
}

/** A model by its own number, without what NPCs and others change about it. */
export function modelSource(cache: GameCache, modelId: number): RigSource {
    return {
        key: `model:${modelId}`,
        name: `Model ${modelId}`,
        build: () => {
            const model = cache.models.getModel(modelId);
            return model && lightPlainly(cache, model);
        },
    };
}

/** The light that models in interfaces have, and most that aren't on the map. */
export const lightPlainly = ({ textures }: GameCache, model: ModelData): Model =>
    model.light(textures, 64, 768, -50, -10, -50);

export interface LocShape {
    source: RigSource;
    /** Animation it plays all the time, or -1. */
    seqId: number;
    /** Turn of the object in Blender, in radians. */
    yaw: number;
}

/** An object that isn't part of the map's own mesh, because it moves or changes. */
export function locShape(
    cache: GameCache,
    locId: number,
    type: LocModelType,
    rotation: number,
    isPlayable: (seqId: number) => boolean,
    ground?: LocGround,
): LocShape | undefined {
    let locType = cache.locTypes.load(locId);
    if (locType.transforms) {
        const shown = locType.transform(cache.vars, cache.locTypes);
        if (!shown) {
            return undefined;
        }
        locType = shown;
    }
    const name = named(locType.name, "Object", locType.id);
    const key = `loc:${locType.id}:${type}:${rotation}`;
    const build = (ground?: ContourGroundInfo) =>
        cache.locModels.getModelAnimated(locType, type, rotation, STILL_SEQ, STILL_SEQ, ground);

    const seqId = locType.seqId !== -1 ? locType.seqId : (locType.randomSeqIds?.[0] ?? -1);
    if (!isPlayable(seqId)) {
        const follows = ground && locType.contourGroundType !== 0;
        return {
            source: {
                key: follows ? `${key}@${ground.key}` : key,
                name,
                build: () =>
                    build(
                        follows
                            ? {
                                  ...ground.info,
                                  type: locType.contourGroundType,
                                  param: locType.contourGroundParam,
                              }
                            : undefined,
                    ),
            },
            seqId: -1,
            yaw: 0,
        };
    }

    // Animations are made for the model before it was turned into place.
    const diagonal = rotation > 3 && type === LocModelType.NORMAL;
    const quarterTurns = rotation & 3;
    return {
        source: {
            key,
            name,
            build: () => {
                const turned = build();
                if (!turned) {
                    return undefined;
                }
                const model = Model.copyAnimated(turned, true, true);
                if (diagonal) {
                    model.rotate(FULL_TURN - EIGHTH_TURN);
                }
                if (quarterTurns === 1) {
                    model.rotate270();
                } else if (quarterTurns === 2) {
                    model.rotate180();
                } else if (quarterTurns === 3) {
                    model.rotate90();
                }
                return model;
            },
        },
        seqId,
        yaw: -(quarterTurns * Math.PI) / 2 - (diagonal ? Math.PI / 4 : 0),
    };
}

/** Heights around an object that may follow the ground. */
export interface LocGround {
    /** Tells apart places. */
    key: string;
    info: Omit<ContourGroundInfo, "type" | "param">;
}

export function locName(cache: GameCache, locId: number): string {
    return named(cache.locTypes.load(locId).name, "Object", locId);
}

export function named(name: string | undefined, fallback: string, id: number): string {
    return `${isNamed(name) ? name : fallback} (${id})`;
}

/** What players can't see the name of is often called "null". */
export const isNamed = (name: string | undefined): name is string => !!name && name !== "null";
