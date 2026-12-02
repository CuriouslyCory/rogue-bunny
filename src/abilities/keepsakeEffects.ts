/**
 * Keepsake effects in a Run (headless; installed with the Abilities, so they run in the browser,
 * `pnpm sim` and Vitest alike). Values: src/data/keepsakes.ts, added up per Loadout by
 * ./keepsakeParams.ts.
 *
 *   Number changes (every type that only edits an Ability number) go through the params modifier
 *   registered below: Long Strand, Quick Shed, Thick Clog, Dinner Bell, Reclaim (the Decoy gives
 *   back `volume` × the Bunny's volume more than it cost: ./decoy.ts), Dense Core, Lingering
 *   Mass, Collapse and Feast (both run by Amass from its params: ./amass.ts), Unmoved's channel
 *   guard, Live Wire, Long Reach, Arc, Static Cling and Grounding (added by Discharge below the
 *   cap stage).
 *
 *   Code effects, installed per Run by installKeepsakeEffects (AbilitySystem hooks), and again on
 *   keepsakeTuckedIn (a Keepsake tucked in mid-Run, `Run.tuckIn`):
 *     Unmoved          always-on stat modifiers below the cap stage: knockbackResistance + total,
 *                      suctionMultiplier × (1 − total).
 */
import type { Run } from '../game/run';
import type { System } from '../game/system';
import { applyLoadout, keepsakeTotals, type KeepsakeTotals } from './keepsakeParams';
import { addAbilityParamsModifier } from './params';
import type { AbilitySystem } from './system';

export const KEEPSAKE_SYSTEM_ID = 'keepsakes';
const UNMOVED_SOURCE = 'keepsake:unmoved';

// Every Run's Ability params get its Loadout's numbers (and the floors).
addAbilityParamsModifier((p, run) => applyLoadout(p, run.loadout));

/** Per-Run code effects (see file header). Order 95: right after the Ability System. */
export class KeepsakeEffects implements System {
  readonly id = KEEPSAKE_SYSTEM_ID;
  readonly order = 95;
  totals: KeepsakeTotals;

  constructor(private readonly system: AbilitySystem) {
    const run = system.run;
    this.totals = this.apply();
    // A Keepsake tucked in mid-Run: the Loadout only grows, so applying it again adds its effects.
    run.disposables.add(run.events.on('keepsakeTuckedIn', () => (this.totals = this.apply())));
  }

  /** Installs the current Loadout's code effects (again: Unmoved's modifiers are replaced, not stacked). */
  private apply(): KeepsakeTotals {
    const run = this.system.run;
    const k = keepsakeTotals(run.loadout);
    run.bunny.stats.removeSource(UNMOVED_SOURCE);
    if (k.unmovedKnockback > 0) run.bunny.stats.add({ stat: 'knockbackResistance', op: 'add', value: k.unmovedKnockback, source: UNMOVED_SOURCE });
    if (k.unmovedSuction > 0) run.bunny.stats.add({ stat: 'suctionMultiplier', op: 'mul', value: 1 - k.unmovedSuction, source: UNMOVED_SOURCE });
    return k;
  }

  update(): void {}

  dispose(): void {
    this.system.run.bunny.stats.removeSource(UNMOVED_SOURCE);
  }
}

/** Installs the Run's Keepsake effects for its Ability System (once). */
export function installKeepsakeEffects(system: AbilitySystem): KeepsakeEffects {
  const run = system.run;
  const existing = run.getSystem<KeepsakeEffects>(KEEPSAKE_SYSTEM_ID);
  if (existing) return existing;
  const fx = new KeepsakeEffects(system);
  run.addSystem(fx);
  return fx;
}

/** The Run's Keepsake effects, if installed. */
export function getKeepsakeEffects(run: Run): KeepsakeEffects | undefined {
  return run.getSystem<KeepsakeEffects>(KEEPSAKE_SYSTEM_ID);
}
