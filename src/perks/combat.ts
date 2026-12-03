/**
 * Combat hooks shared by Pickups, Perks and Trinkets, installed once per Run (installCombatHooks):
 *
 * 1. One Bunny damage filter, evaluated in a fixed order:
 *      hiddenFromHazards (Dust Cloud) → amassing (Amass: × (1 − amassGuard))
 *      → guards (in order: the Cactus Spine Trinket while dashing, Character Perks, the Balloon
 *        Trinket; src/trinkets/system.ts) → shield (Bubble Wrap) → dodgeChance (Slippery)
 *      → revives (Second Wind: a hit that would take the Bunny below the Core leaves it at the Core
 *      instead, with REVIVE_IFRAMES of i-frames; it blocks the hit outright if the Bunny is already there).
 *    Blocked hits grant i-frames so continuous contact does not burn every charge at once.
 * 2. The `combat` System (order 290, before Hazards): Regrowth. After a hit that lands, the Bunny
 *    regrows all the volume it shed, evenly over PERK_EFFECTS.regrowthSeconds. Tufts re-absorbed
 *    meanwhile count toward it instead of adding: each gives back only what the regrowth has still
 *    to restore (`run.tuftVolume`), so the hit's mass comes back once, whichever way. A new hit
 *    cancels the rest and starts its own; entering an Area (a new unit) drops it.
 * 3. Mass is health: the volume a landed hit sheds scatters on the floor as Tufts
 *    (`run.tufts.scatter` on `bunnyDamaged`, emits bunnyShed; src/hazards/shed.ts).
 *
 * Hazards must respect: damage only via bunny.damage(); skip targeting/suction while
 * bunny.hiddenFromHazards; skip movement/attacks while stunned (src/hazards/status.ts).
 */
import type { Rng } from '../core/rng';
import { PERK_EFFECTS as FX } from '../data/perks';
import { TUNING } from '../data/tuning';
import type { Run } from '../game/run';
import type { System } from '../game/system';

declare module '../core/events' {
  interface GameEvents {
    /** Bubble Wrap absorbed a hit. */
    shieldBlocked: { source: string };
    /** Slippery dodged a hit. */
    damageDodged: { source: string };
    /** Second Wind caught a hit that would have taken the Bunny below the Core (it is left at the Core). */
    bunnyRevived: { source: string };
    /** A Trinket (Cactus Spine, Balloon, Copper Coil) or the Sharp set stunned a Hazard (src/trinkets/system.ts). */
    hazardStunned: { hazardId: number; defId: string; seconds: number };
  }
}

export const COMBAT_SYSTEM_ID = 'combat';

/**
 * A hit blocker in the combat filter (Character Perks, Trinkets): return true to negate the hit.
 * Guards run after Amass and before Bubble Wrap, and own their own i-frames and events.
 */
export type CombatGuard = (amount: number, source: string) => boolean;
const REVIVE_IFRAMES = 2.5;

export class CombatSystem implements System {
  readonly id = COMBAT_SYSTEM_ID;
  readonly order = 290;
  /**
   * The Regrowth in progress (null: none): the volume (r³, world units) the hit shed, how much of it
   * has come back (regrown, or re-absorbed as Tufts) and the seconds since the hit.
   */
  regrowth: { total: number; credited: number; elapsed: number } | null = null;
  /** Hit blockers (see CombatGuard: Character Perks and Trinkets), asked in order. */
  readonly guards: CombatGuard[] = [];
  private readonly dodgeRng: Rng;

  private readonly shedRng: Rng;

  constructor(private readonly run: Run) {
    this.dodgeRng = run.rng.fork('dodge');
    this.shedRng = run.rng.fork('hit-shed');
    run.disposables.add(
      run.events.on('bunnyDamaged', (e) => {
        if (e.lethal || e.volume <= 0 || run.ended) return;
        run.tufts.scatter(run, this.shedRng, e.volume, run.bunny.x, run.bunny.z, e.source);
        // Regrowth: this hit's regrowth replaces any still running.
        if (run.perkStacks('regrowth') > 0) this.regrowth = { total: e.volume, credited: 0, elapsed: 0 };
      }),
    );
    run.tuftVolume = (volume) => this.claimTuft(volume);
    run.disposables.add(
      run.events.on('areaEntered', () => {
        this.regrowth = null;
      }),
    );
  }

  update(dt: number, run: Run): void {
    const g = this.regrowth;
    if (!g) return;
    const b = run.bunny;
    g.elapsed += dt;
    // Due by now: the shed volume × the share of the regrowth time gone, less what came back already.
    const due = g.total * Math.min(1, g.elapsed / FX.regrowthSeconds) - g.credited;
    if (due > 0 && b.alive) {
      b.setRadius(Math.cbrt(b.radius ** 3 + due));
      g.credited += due;
    }
    if (g.elapsed >= FX.regrowthSeconds) this.regrowth = null;
  }

  /** Regrowth: the part of a re-absorbed Tuft's `volume` that comes back (all of it with no regrowth running). */
  claimTuft(volume: number): number {
    const g = this.regrowth;
    if (!g) return volume;
    // Until the regrowth time is up, even once all of it is back (later Tufts then give nothing).
    const give = Math.max(0, Math.min(volume, g.total - g.credited));
    g.credited += give;
    return give;
  }

  /** The combined damage filter (see file header). */
  filter = (amount: number, source: string): number => {
    const run = this.run;
    const b = run.bunny;
    if (b.hiddenFromHazards) return 0;
    // Amass: a channelling Tumble takes reduced damage (the rest of the chain still applies).
    if (b.amassing && b.amassGuard > 0) amount *= Math.max(0, 1 - b.amassGuard);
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
