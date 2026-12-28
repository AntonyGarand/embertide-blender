import { clamp } from "../../util/MathUtil";
import { Camera } from "../Camera";
import type { CameraSample } from "./Recording";

export enum ReplayCameraMode {
    /** Orbits the recorded player. */
    FOLLOW = "follow",
    /** Sees what the player saw. */
    RECORDED = "recorded",
    FREE = "free",
}

export const MIN_ORBIT_DISTANCE = 2;
export const MAX_ORBIT_DISTANCE = 60;
const DEFAULT_ORBIT_DISTANCE = 12;
/** Height of the point looked at over the player's feet, in tiles. */
const TARGET_HEIGHT = 1;
const MIN_HEIGHT_ABOVE_GROUND = 0.4;
/** Stairs and hills move the target's height in steps; this evens them out. */
const HEIGHT_SMOOTHING_SECONDS = 0.15;
/** Farther than this in a frame is a jump, not a step. */
const MAX_SMOOTHED_STEP = 3;

/** A recorded view in the viewer's terms. */
export function toViewerCamera(sample: CameraSample) {
    return {
        x: sample.x,
        y: -sample.height / 128,
        z: sample.y,
        // The client turns the other way round, and looks down with a positive pitch.
        yaw: (((2048 - sample.yaw) % 2048) + 2048) % 2048,
        pitch: -sample.pitch,
        /** Vertical, in degrees. */
        fov:
            sample.scale > 0 && sample.viewportHeight > 0
                ? (2 * Math.atan(sample.viewportHeight / 2 / sample.scale) * 180) / Math.PI
                : undefined,
    };
}

export class ReplayCamera {
    orbitDistance = DEFAULT_ORBIT_DISTANCE;
    private currentMode = ReplayCameraMode.FOLLOW;
    private targetHeight?: number;
    /** The viewer's own field of view while a recorded one is used. */
    private savedFov?: number;

    constructor(private readonly camera: Camera) {}

    get mode(): ReplayCameraMode {
        return this.currentMode;
    }

    setMode(mode: ReplayCameraMode): void {
        this.currentMode = mode;
        if (mode !== ReplayCameraMode.RECORDED && this.savedFov !== undefined) {
            this.camera.fov = this.savedFov;
            this.savedFov = undefined;
            this.camera.updated = true;
        }
    }

    zoom(factor: number): void {
        this.orbitDistance = clamp(
            this.orbitDistance * factor,
            MIN_ORBIT_DISTANCE,
            MAX_ORBIT_DISTANCE,
        );
    }

    /** Starts out facing the way the player did. */
    lookLike(sample: CameraSample): void {
        const view = toViewerCamera(sample);
        this.camera.yaw = view.yaw;
        this.camera.pitch = clamp(view.pitch, -512, 512);
        this.camera.updated = true;
    }

    showRecorded(sample: CameraSample): void {
        const view = toViewerCamera(sample);
        this.savedFov ??= this.camera.fov;
        this.camera.fov = view.fov ?? this.savedFov;
        this.camera.yaw = view.yaw;
        this.camera.pitch = clamp(view.pitch, -512, 512);
        this.moveTo(view.x, view.y, view.z);
    }

    /**
     * Orbits a point given in tiles, `groundY` being its ground (negative is up).
     * The camera's own pitch and yaw stay the viewer's to change.
     */
    follow(
        x: number,
        groundY: number,
        z: number,
        elapsed: number,
        getGround: (x: number, z: number) => number | undefined,
    ): void {
        const height = groundY - TARGET_HEIGHT;
        const previous = this.targetHeight;
        this.targetHeight =
            previous === undefined || Math.abs(height - previous) > MAX_SMOOTHED_STEP
                ? height
                : height + (previous - height) * Math.exp(-elapsed / HEIGHT_SMOOTHING_SECONDS);

        const direction = Camera.getDirection(this.camera.pitch, this.camera.yaw);
        const cameraX = x - direction[0] * this.orbitDistance;
        const cameraZ = z - direction[2] * this.orbitDistance;
        let cameraY = this.targetHeight - direction[1] * this.orbitDistance;
        const ground = getGround(cameraX, cameraZ);
        if (ground !== undefined) {
            cameraY = Math.min(cameraY, ground - MIN_HEIGHT_ABOVE_GROUND);
        }
        this.moveTo(cameraX, cameraY, cameraZ);
    }

    private moveTo(x: number, y: number, z: number): void {
        const pos = this.camera.pos;
        if (pos[0] !== x || pos[1] !== y || pos[2] !== z) {
            pos[0] = x;
            pos[1] = y;
            pos[2] = z;
            this.camera.updatedPosition = true;
        }
        this.camera.updated = true;
    }
}
