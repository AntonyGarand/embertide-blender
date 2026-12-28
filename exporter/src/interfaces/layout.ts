import type { Component } from "./Component";

/** Where something is in what holds it, or on the screen, in pixels. */
export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

type Size = Pick<Box, "width" | "height">;

/** How a width or height follows from that of the parent. */
enum SizeMode {
    ABSOLUTE = 0,
    /** What the parent leaves over. */
    MINUS = 1,
    /** A part of the parent. */
    SHARE = 2,
    /** In proportion to the other of the two. */
    ASPECT = 4,
}

/** What makes a whole for shares of a parent. */
const WHOLE = 1 << 14;

/** Where a component is in its parent; one without is in the window. */
export function boxOf(component: Component, window: Size): Box {
    const around = component.parent ? insideOf(component.parent, window) : window;
    const { rawX, rawY, rawWidth, rawHeight, widthMode, heightMode, xMode, yMode } = component;
    let width = sizeOf(rawWidth, widthMode, around.width);
    let height = sizeOf(rawHeight, heightMode, around.height);
    if (widthMode === SizeMode.ASPECT) {
        width = Math.trunc((height * rawWidth) / (rawHeight || 1));
    }
    if (heightMode === SizeMode.ASPECT) {
        height = Math.trunc((width * rawHeight) / (rawWidth || 1));
    }
    return {
        x: placeOf(rawX, xMode, width, around.width),
        y: placeOf(rawY, yMode, height, around.height),
        width,
        height,
    };
}

/** The room there is in a component: more than what shows if it scrolls. */
function insideOf(component: Component, window: Size): Size {
    const { scrollWidth, scrollHeight } = component;
    if (scrollWidth > 0 && scrollHeight > 0) {
        return { width: scrollWidth, height: scrollHeight };
    }
    const { width, height } = boxOf(component, window);
    return { width: scrollWidth || width, height: scrollHeight || height };
}

function sizeOf(raw: number, mode: SizeMode, around: number): number {
    switch (mode) {
        case SizeMode.MINUS:
            return around - raw;
        case SizeMode.SHARE:
            return (raw * around) >> 14;
        default:
            return raw;
    }
}

/** From the start, middle or end, in pixels or, for the next three modes, a share. */
function placeOf(raw: number, mode: number, size: number, around: number): number {
    const offset = mode >= 3 ? Math.floor((raw * around) / WHOLE) : raw;
    switch (mode % 3) {
        case 1:
            return ((around - size) >> 1) + offset;
        case 2:
            return around - size - offset;
        default:
            return offset;
    }
}
