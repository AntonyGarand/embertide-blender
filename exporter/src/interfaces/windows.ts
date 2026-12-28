import type { Component } from "./Component";
import type { Box } from "./layout";

type Size = Pick<Box, "width" | "height">;

/** The whole game at its smallest. */
const GAME: Size = { width: 765, height: 503 };
/** Where the world is, and most windows open. */
const MAIN: Size = { width: 512, height: 334 };
const SIDE: Size = { width: 190, height: 261 };
const CHAT: Size = { width: 519, height: 165 };

/** Those that fill the side panel without it being in their name or size. */
const SIDE_NAMES = new Set([
    "account",
    "autocast",
    "combat_interface",
    "friends",
    "ignore",
    "music",
    "questlist",
    "side_channels",
    "wornitems",
]);

/** The room that the game has for an interface: what it is made for isn't in its data. */
export function windowFor(name: string, components: Component[]): Size {
    if (name.startsWith("toplevel")) {
        return GAME;
    }
    if (name === "chatbox") {
        return CHAT;
    }
    // Those with a mode depend on the size of the window.
    const roots = components.filter(
        ({ parent, widthMode, heightMode }) => !parent && widthMode === 0 && heightMode === 0,
    );
    const width = Math.max(0, ...roots.map(({ rawX, rawWidth }) => rawX + rawWidth));
    const height = Math.max(0, ...roots.map(({ rawY, rawHeight }) => rawY + rawHeight));
    const isTall = width > 160 && height > 220;
    const fitsSide = isTall && width <= SIDE.width && height <= SIDE.height;
    if (SIDE_NAMES.has(name) || /side(_?panel)?$/.test(name) || fitsSide) {
        return SIDE;
    }
    return { width: Math.max(MAIN.width, width), height: Math.max(MAIN.height, height) };
}
