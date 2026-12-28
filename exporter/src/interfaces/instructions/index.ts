import type { Instruction } from "../ScriptRunner";
import { COMPONENTS } from "./components";
import { GAME_DATA } from "./gameData";
import { IDLE } from "./idle";
import { LISTS } from "./lists";
import { MATH } from "./math";
import { TEXTS } from "./texts";

/** What each instruction does, by its number. */
export const INSTRUCTIONS: ReadonlyMap<number, Instruction> = new Map([
    ...IDLE,
    ...MATH,
    ...TEXTS,
    ...LISTS,
    ...GAME_DATA,
    ...COMPONENTS,
]);
