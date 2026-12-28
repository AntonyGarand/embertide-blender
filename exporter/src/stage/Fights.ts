import { CLIENT_TICKS_PER_GAME_TICK } from "../units";
import type { Performance } from "./Performance";
import type { Fight, Performer } from "./Performer";
import type { Travel } from "./Travel";
import { type Attack, hitDelay, planAttack, rollDamage } from "./combat";
import type { AttackStep } from "./scenario";
import type { OwnGraphic } from "./spells";

const TICK = CLIENT_TICKS_PER_GAME_TICK;
/** Game ticks that a health bar shows after the last hit. */
const HEALTH_BAR_TICKS = 10;
/** Game ticks that someone without an animation for it takes to die. */
const USUAL_DEATH_TICKS = 3;
/** Game ticks after which someone gives up on a target they don't get to. */
const PATIENCE = 10;
/** Tiles away that a fight is heard. */
const SOUND_RANGE = 10;

/** Kinds of hits, as the game numbers them. */
const HIT = { block: 12, damage: 16, most: 43, heal: 6 } as const;
/** For what an amount is usually shown as. */
export const ANY_HIT = -1;

/** Fights by the rules of the game: who attacks when, and what that does. */
export class Fights {
    constructor(
        private readonly show: Performance,
        private readonly travel: Travel,
    ) {}

    /** What someone who fights does in a game tick. */
    goOn(performer: Performer, fight: Fight): void {
        const { show, travel } = this;
        const { target, step, times } = fight;
        if (!target.isThere) {
            show.interrupt(performer);
            return;
        }
        const attack = planAttack(performer.body.fighter, step);
        performer.client.target = target.client;
        if (!travel.reaches(performer, target, attack.range)) {
            const moves = travel.chase(performer, target, attack.range, step?.run ?? false);
            if (!travel.reaches(performer, target, attack.range)) {
                fight.stuck = moves ? 0 : fight.stuck + 1;
                if (fight.stuck >= PATIENCE) {
                    show.warn(`${performer.name} can't reach ${target.name}, and gives up`);
                    show.interrupt(performer);
                }
                return;
            }
        }
        fight.stuck = 0;
        if (performer.cooldown > 0) {
            return;
        }
        this.attack(performer, target, attack, step);
        fight.attacks++;
        if (step && step.times > 0 && fight.attacks >= step.times) {
            performer.fight = undefined;
            if (times) {
                times.end = show.now + attack.speed * TICK;
                show.at(times.end, () => {
                    if (!performer.fight && !performer.errand) {
                        performer.client.target = undefined;
                    }
                });
            }
        }
    }

    private attack(
        performer: Performer,
        target: Performer,
        attack: Attack,
        step: AttackStep | undefined,
    ): void {
        const { show } = this;
        const { now } = show;
        const { fighter } = performer.body;
        const { projectile, cast, impact } = attack;
        performer.cooldown = attack.speed;
        show.play(performer, attack.seq);
        show.playSound(performer, attack.sound, SOUND_RANGE);
        this.showOn(performer, cast);

        const tiles = performer.distanceTo(target);
        if (projectile) {
            const { delay, extra, ticksPerTile } = projectile.flight;
            const end = now + delay + Math.max(1, extra + ticksPerTile * tiles);
            show.shoot(performer, target, projectile.effect, projectile.flight, now + delay, end);
        }
        const count = performer.fight?.attacks ?? 0;
        const damage = step?.damage.length
            ? step.damage[count % step.damage.length]
            : rollDamage(attack, fighter, target.body.fighter, show.random);
        const ticks = hitDelay(attack, tiles, performer.isNpc);
        show.at(now + ticks * TICK, () => {
            if (target.isThere) {
                const isMost = damage > 0 && damage === attack.maxHit;
                this.showOn(target, impact);
                show.playSound(target, attack.hitSound, SOUND_RANGE);
                this.land(target, damage, isMost ? HIT.most : ANY_HIT, performer);
            }
        });
    }

    private showOn(performer: Performer, graphic: OwnGraphic | undefined): void {
        if (graphic) {
            this.show.showEffect(performer, graphic);
        }
    }

    /** A hit, with all that follows from it. */
    land(target: Performer, amount: number, type: number, source?: Performer): void {
        const { show } = this;
        const { fighter } = target.body;
        const { sounds } = fighter;
        const isHeal = type === HIT.heal;
        const usual = amount > 0 ? HIT.damage : HIT.block;
        show.world.stage.hit(target.recorded, show.now, amount, type === ANY_HIT ? usual : type);
        target.healthUntil = show.now + HEALTH_BAR_TICKS * TICK;
        target.hitpoints += isHeal ? amount : -amount;
        target.hitpoints = Math.min(Math.max(target.hitpoints, 0), fighter.hitpoints);
        if (target.hitpoints === 0) {
            // It shows for a moment how they lost.
            target.isDead = true;
            show.interrupt(target);
            show.at(show.now + TICK, () => this.die(target));
            return;
        }
        if (!isHeal) {
            show.playSound(target, amount > 0 ? sounds.hit : sounds.block, SOUND_RANGE);
            if (!target.client.action) {
                show.play(target, fighter.block);
            }
        }
        if (source && target.character.fightsBack && this.isIdle(target)) {
            target.fight = { target: source, attacks: 0, stuck: 0 };
            target.cooldown = Math.max(target.cooldown, Math.floor(fighter.speed / 2));
        }
    }

    /** Whether nothing that someone was told to do keeps them from fighting back. */
    private isIdle({ fight, errand }: Performer): boolean {
        return !fight && (!errand || (errand.times.end ?? Infinity) <= this.show.now);
    }

    /** Returns when they are gone. */
    die(performer: Performer): number {
        const { show } = this;
        show.interrupt(performer);
        performer.isDead = true;
        performer.client.action = undefined;
        const { death, sounds } = performer.body.fighter;
        const length = show.play(performer, death) ?? USUAL_DEATH_TICKS * TICK;
        show.playSound(performer, sounds.death, SOUND_RANGE);
        const end = show.now + length;
        show.at(end, () => {
            if (performer.isDead) {
                show.vanish(performer);
            }
        });
        return end;
    }
}
