/**
 * Combat hooks shared by Pickups and Perks, installed once per Run (installCombatHooks):
 *
 * 1. One Bunny damage filter, evaluated in a fixed order:
 *      hiddenFromHazards (Dust Cloud) → amassing (Amass: × (1 − amassGuard)) → Spiky Dash while dashing
 *      → guards (Character Perks, in the order added) → shield (Bubble Wrap) → dodgeChance (Slippery)
 *      → revives (Second Wind: a hit that would take the Bunny below the Core leaves it at the Core
 *      instead, with REVIVE_IFRAMES of i-frames; it blocks the hit outright if the Bunny is already there).
 *    Blocked hits grant i-frames so continuous contact does not burn every charge at once.
 * 2. The `combat` System (order 290, before Hazards): Regrowth heals, Spiky Dash stuns
 *    (run.hazards.status.stun with cause 'spiky', emits hazardStunned). A Dash that lands on a
 *    weak point (`hazardDamaged`) stuns too, since that contact ends the Dash inside the Hazard
 *    update, where this System may not have seen it.
 * 3. Mass is health: the volume a landed hit sheds scatters on the floor as Tufts
 *    (`run.tufts.scatter` on `bunnyDamaged`, emits bunnyShed; src/hazards/shed.ts).
 *
 * Hazards must respect: damage only via bunny.damage(); skip targeting/suction while
 * bunny.hiddenFromHazards; skip movement/attacks while stunned (src/hazards/status.ts).
 */
import type { Rng } from '../core/rng';
import { HIT } from '../data/massHealth';
import { PERK_EFFECTS as FX } from '../data/perks';
import { TUNING } from '../data/tuning';
import type { Run } from '../game/run';
import type { System } from '../game/system';
import { HazardManager, type Hazard } from '../hazards';
import { isStunned } from '../hazards/status';

declare module '../core/events' {
  interface GameEvents {
    /** Bubble Wrap absorbed a hit. */
    shieldBlocked: { source: string };
    /** Slippery dodged a hit. */
    damageDodged: { source: string };
    /** Second Wind caught a hit that would have taken the Bunny below the Core (it is left at the Core). */
    bunnyRevived: { source: string };
    /** Spiky Dash stunned a Hazard. */
    hazardStunned: { hazardId: number; defId: string; seconds: number };
  }
}

export const COMBAT_SYSTEM_ID = 'combat';

/**
 * A hit blocker in the combat filter (Character Perks): return true to negate the hit. It runs
 * after Spiky Dash and before Bubble Wrap, and owns its own i-frames and events.
 */
export type CombatGuard = (amount: number, source: string) => boolean;
const REVIVE_IFRAMES = 2.5;
const SPIKY_IFRAMES = 0.5;

export class CombatSystem implements System {
  readonly id = COMBAT_SYSTEM_ID;
  readonly order = 290;
  /** Seconds accumulated towards the next Regrowth heal. */
  regrowthTimer = 0;
  /** Character Perk hit blockers (see CombatGuard), asked in order. */
  readonly guards: CombatGuard[] = [];
  private readonly dodgeRng: Rng;

  private readonly shedRng: Rng;

  constructor(private readonly run: Run) {
    this.dodgeRng = run.rng.fork('dodge');
    this.shedRng = run.rng.fork('hit-shed');
    run.disposables.add(
      run.events.on('bunnyDamaged', (e) => {
        if (!e.lethal && e.volume > 0 && !run.ended) run.tufts.scatter(run, this.shedRng, e.volume, run.bunny.x, run.bunny.z, e.source);
      }),
    );
    run.disposables.add(
      // Emitted while the Dash is still on, before the weak-point contact ends it.
      run.events.on('hazardDamaged', (e) => {
        if (e.cause !== 'dash' || e.health <= 0) return;
        const h = run.hazards.hazards.find((x) => x.id === e.hazardId);
        if (h) this.spikyStun(run, h);
      }),
    );
  }

  update(dt: number, run: Run): void {
    const b = run.bunny;
    const regrowth = run.perkStacks('regrowth');
    if (regrowth > 0) {
      this.regrowthTimer += dt;
      const interval = FX.regrowthInterval / regrowth;
      if (this.regrowthTimer >= interval) {
        this.regrowthTimer -= interval;
        b.heal(HIT.heartShare);
      }
    }

    if (!b.spikyDash || !b.dashing) return;
    for (const h of run.hazards.hazards) {
      if (HazardManager.touches(run, h)) this.spikyStun(run, h);
    }
  }

  /** Spiky Dash stuns `h` if the Bunny is dashing with it and `h` is not already stunned. */
  private spikyStun(run: Run, h: Hazard): void {
    const b = run.bunny;
    if (!b.spikyDash || !b.dashing || h.dead || isStunned(h)) return;
    run.hazards.status.stun(h, FX.spikyStun, 'spiky');
    b.invulnerable = Math.max(b.invulnerable, SPIKY_IFRAMES);
    run.events.emit('hazardStunned', { hazardId: h.id, defId: h.def.id, seconds: FX.spikyStun });
  }

  /** The combined damage filter (see file header). */
  filter = (amount: number, source: string): number => {
    const run = this.run;
    const b = run.bunny;
    if (b.hiddenFromHazards) return 0;
    // Amass: a channelling Tumble takes reduced damage (the rest of the chain still applies).
    if (b.amassing && b.amassGuard > 0) amount *= Math.max(0, 1 - b.amassGuard);
    if (b.spikyDash && b.dashing) {
      b.invulnerable = Math.max(b.invulnerable, SPIKY_IFRAMES);
      return 0;
    }
    for (const guard of this.guards) if (guard(amount, source)) return 0;
    if (b.shield > 0) {
      b.shield--;
      b.invulnerable = TUNING.invulnerability;
      run.events.emit('shieldBlocked', { source });
      return 0;
    }
    const dodge = b.stats.get('dodgeChance');
    if (dodge > 0 && this.dodgeRng.chance(dodge)) {
      b.invulnerable = TUNING.invulnerability * 0.5;
      run.events.emit('damageDodged', { source });
      return 0;
    }
    if (b.revives > 0 && b.wouldDie(amount)) {
      b.revives--;
      b.invulnerable = REVIVE_IFRAMES;
      run.events.emit('bunnyRevived', { source });
      // Left at the Core: the hit lands (bunny.damage keeps these longer i-frames) and its mass scatters as Tufts.
      return b.shareToCore();
    }
    return amount;
  };
}

/** Installs the combat filter (first in line) and system on a Run. Idempotent. */
export function installCombatHooks(run: Run): CombatSystem {
  const existing = run.getSystem<CombatSystem>(COMBAT_SYSTEM_ID);
  if (existing) return existing;
  const sys = new CombatSystem(run);
  run.bunny.damageFilters.unshift(sys.filter);
  run.addSystem(sys);
  return sys;
}
