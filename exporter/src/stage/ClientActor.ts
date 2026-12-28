import type { SeqType } from "../../vendor/rs/config/seqtype/SeqType";
import type { SeqTiming } from "../SeqTiming";
import { UNITS_PER_TILE } from "../units";
import type { Stance, Tile } from "./scenario";

const FULL_TURN = 2048;
/** Client ticks that someone turns on the spot before their feet move. */
const TICKS_BEFORE_SHUFFLE = 25;
/** Tiles between two places that are walked, rather than jumped. */
const MAX_WALK_TILES = 2;
/** Units a client tick. */
const SPEED = { turning: 2, walk: 4, late: 6, latest: 8, run: 8 };

/** What an animation does to someone on the move, from the game's files. */
const HOLDS_STILL = 0;
const ENDS_WHEN_MOVING = 1;
const LEAVES_LEGS = 2;

export interface ClientLook {
    stance: Stance;
    /** Tiles along each side. */
    size: number;
    /** Units a client tick; 0 for what never turns. */
    turnSpeed: number;
    /** Slows down while it turns, and only hurries once it is far behind. */
    isAgile: boolean;
}

interface Playing {
    seq: SeqType;
    timing: SeqTiming;
    /** Client ticks since it began, and how many it lasts. */
    elapsed: number;
    length: number;
    /** Steps it still had to take when it began. */
    stepsLeft: number;
}

interface Glide {
    from: { x: number; y: number };
    to: Tile;
    elapsed: number;
    length: number;
    isFast: boolean;
}

/**
 * Someone as the game client shows them. The server only tells on which tile they are
 * after every game tick; how they get there, turn and move is up to the client.
 */
export class ClientActor {
    /** Of the middle, in 1/128 tiles. */
    x = 0;
    y = 0;
    orientation: number;
    /** How they stand or move. */
    pose: number;
    /** What they do besides that. */
    action?: Playing;
    /** Whom they look at, whatever they do. */
    target?: ClientActor;

    private goal: number;
    private readonly route: (Tile & { run: boolean })[] = [];
    private glide?: Glide;
    /** Client ticks that they stood still for an animation, to catch up on. */
    private held = 0;
    private turned = 0;

    constructor(
        public look: ClientLook,
        tile: Tile,
        orientation: number,
    ) {
        this.orientation = this.goal = orientation;
        this.pose = look.stance.idle;
        this.jumpTo(tile);
    }

    get isMoving(): boolean {
        return this.route.length > 0 || this.glide !== undefined;
    }

    jumpTo(tile: Tile): void {
        [this.x, this.y] = this.middleOf(tile);
        this.route.length = 0;
        this.glide = undefined;
    }

    /** What the server tells: the next tile they go to. */
    stepTo(tile: Tile, run: boolean): void {
        if (this.action?.seq && whileMoving(this.action.seq).standing === ENDS_WHEN_MOVING) {
            this.action = undefined;
        }
        this.route.push({ ...tile, run });
    }

    /** Goes straight to a tile, which nothing in the game does. */
    glideTo(tile: Tile, clientTicks: number, isFast: boolean): void {
        this.route.length = 0;
        const from = { x: this.x, y: this.y };
        this.glide = { from, to: tile, elapsed: 0, length: clientTicks, isFast };
    }

    /** Whether it starts: what matters more isn't interrupted. */
    animate(seq: SeqType, timing: SeqTiming, length: number): boolean {
        if (this.action && this.action.seq.forcedPriority > seq.forcedPriority) {
            return false;
        }
        this.action = { seq, timing, elapsed: -1, length, stepsLeft: this.route.length };
        return true;
    }

    turnTo(orientation: number): void {
        this.goal = orientation & (FULL_TURN - 1);
    }

    /** Goes on by one client tick. */
    update(): void {
        this.pose = this.look.stance.idle;
        if (this.glide) {
            this.slide(this.glide);
        } else if (this.route.length > 0) {
            this.walk();
        }
        this.turn();
        const { action } = this;
        if (action && ++action.elapsed > action.length) {
            this.action = undefined;
        }
    }

    /** Frame of the animation that they show. */
    get actionFrame(): number {
        const { action } = this;
        if (!action) {
            return 0;
        }
        // The client holds the first one for a tick more.
        const position = Math.max(0, action.elapsed - 1);
        const { length, loopStart } = action.timing;
        const isRepeating = position >= length;
        return action.timing.frameAt(
            isRepeating ? loopStart + ((position - length) % (length - loopStart)) : position,
        );
    }

    private slide(glide: Glide): void {
        const [x, y] = this.middleOf(glide.to);
        const { from, elapsed, length, isFast } = glide;
        const part = Math.min(1, (elapsed + 1) / length);
        this.goal = directionTo(x - from.x, y - from.y) ?? this.goal;
        this.x = from.x + (x - from.x) * part;
        this.y = from.y + (y - from.y) * part;
        const { walk, run } = this.look.stance;
        this.pose = isFast && run !== -1 ? run : walk;
        glide.elapsed++;
        if (part === 1) {
            this.glide = undefined;
        }
    }

    private walk(): void {
        const { action, route, look } = this;
        if (action) {
            const { moving, standing } = whileMoving(action.seq);
            if ((action.stepsLeft > 0 ? moving : standing) === HOLDS_STILL) {
                this.held++;
                return;
            }
        }
        const [{ run, ...tile }] = route;
        const [x, y] = this.middleOf(tile);
        const [dx, dy] = [x - this.x, y - this.y];
        const farthest = MAX_WALK_TILES * UNITS_PER_TILE;
        if (Math.max(Math.abs(dx), Math.abs(dy)) > farthest) {
            [this.x, this.y] = [x, y];
            route.shift();
            return;
        }
        this.goal = directionTo(dx, dy) ?? this.goal;
        this.pose = this.walkPose();
        let speed = this.walkSpeed();
        if (run) {
            speed *= 2;
        }
        if (speed >= SPEED.run && this.pose === look.stance.walk && look.stance.run !== -1) {
            this.pose = look.stance.run;
        }
        this.x += Math.sign(dx) * Math.min(Math.abs(dx), speed);
        this.y += Math.sign(dy) * Math.min(Math.abs(dy), speed);
        if (this.x === x && this.y === y) {
            route.shift();
            if (action && action.stepsLeft > 0) {
                action.stepsLeft--;
            }
        }
    }

    /** By how far they are still turned away from where they go. */
    private walkPose(): number {
        const { walk, walkBack, walkLeft, walkRight } = this.look.stance;
        const angle = turnBetween(this.orientation, this.goal);
        let pose = walkBack;
        if (Math.abs(angle) <= FULL_TURN / 8) {
            pose = walk;
        } else if (angle > 0 && angle < (FULL_TURN * 3) / 8) {
            pose = walkRight;
        } else if (angle < 0 && angle >= (-FULL_TURN * 3) / 8) {
            pose = walkLeft;
        }
        return pose === -1 ? walk : pose;
    }

    /** They hurry when they are behind on where the server says they are. */
    private walkSpeed(): number {
        const { route, look, target } = this;
        const steps = route.length + (look.isAgile ? 0 : 1);
        let speed = SPEED.walk;
        if (look.isAgile && this.orientation !== this.goal && !target && look.turnSpeed !== 0) {
            speed = SPEED.turning;
        }
        if (steps > 2) {
            speed = SPEED.late;
        }
        if (steps > 3) {
            speed = SPEED.latest;
        }
        if (this.held > 0 && route.length > 1) {
            speed = SPEED.latest;
            this.held--;
        }
        return speed;
    }

    private turn(): void {
        const { target, look } = this;
        const { turnSpeed, stance } = look;
        if (turnSpeed === 0) {
            return;
        }
        if (target && target !== this) {
            this.goal = directionTo(target.x - this.x, target.y - this.y, true) ?? this.goal;
        }
        const angle = turnBetween(this.orientation, this.goal);
        if (angle === 0) {
            this.turned = 0;
            return;
        }
        this.turned++;
        const isDone = Math.abs(angle) <= turnSpeed;
        this.orientation = isDone
            ? this.goal
            : (this.orientation + Math.sign(angle) * turnSpeed) & (FULL_TURN - 1);
        const isShuffling = !isDone || this.turned > TICKS_BEFORE_SHUFFLE;
        if (this.pose === stance.idle && isShuffling) {
            const pose = angle > 0 ? stance.turnRight : stance.turnLeft;
            this.pose = pose === -1 ? stance.walk : pose;
        }
    }

    private middleOf({ x, y }: Tile): [x: number, y: number] {
        const half = this.look.size / 2;
        return [(x + half) * UNITS_PER_TILE, (y + half) * UNITS_PER_TILE];
    }
}

/** What an animation does to someone who was on the move, and to someone who wasn't. */
function whileMoving({ masks, precedenceAnimating, priority }: SeqType) {
    const usual = masks ? LEAVES_LEGS : HOLDS_STILL;
    return {
        moving: precedenceAnimating === -1 ? usual : precedenceAnimating,
        standing: priority === -1 ? usual : priority,
    };
}

/** Of 2048, clockwise from south; undefined for nowhere. On the way they go by eighths. */
export function directionTo(dx: number, dy: number, isExact = false): number | undefined {
    if (dx === 0 && dy === 0) {
        return undefined;
    }
    const [east, north] = isExact ? [dx, dy] : [Math.sign(dx), Math.sign(dy)];
    const turn = Math.round((Math.atan2(-east, -north) * FULL_TURN) / (2 * Math.PI));
    return turn & (FULL_TURN - 1);
}

/** The short way round, from -1024 to 1024. */
export function turnBetween(from: number, to: number): number {
    const turn = (to - from) & (FULL_TURN - 1);
    return turn > FULL_TURN / 2 ? turn - FULL_TURN : turn;
}
