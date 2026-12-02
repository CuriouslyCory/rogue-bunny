/**
 * Shared Keepsake effects in a Run (headless; installed by `installGameplay` after the Trinket rules,
 * so they run in the browser, `pnpm sim` and Vitest alike, Abilities installed or not). Values and
 * wording: src/data/sharedKeepsakes.ts.
 *
 *   Shared Keepsakes in the Loadout   their rarity-scaled effects: stat modifiers (source
 *                                     `keepsake:shared`, below the Character's cap like a Perk) and
 *                                     wider weak points (`bunny.weakPointWiden`). The Trinket rules they
 *                                     carry fire through `run.hasTrinketRule` (src/trinkets/system.ts);
 *                                     Paper Clip's reach is set here, as its Trinket's `apply` does.
 *   Stitched Ability Keepsakes        their tag's own effect at ABILITY_TAG_SHARE, the same way, and
 *                                     the written specials (ABILITY_TAG_SPECIALS): the Discharging Decoy
 *                                     stuns Hazards near the Decoy when one clogs on it or shoots it.
 *
 * Applied at install and again on keepsakeTuckedIn (the Loadout only grows; modifiers and the widening
 * are replaced, not stacked).
 */
import { effectValue, getKeepsakeType, rarityValue, type Loadout } from '../data/keepsakes';
import { ABILITY_TAG_SHARE, abilitySpecial, DECOY_DISCHARGE, getSharedKeepsake, SHARED_EFFECT_STATS, TAG_EFFECTS, type SharedEffectKey } from '../data/sharedKeepsakes';
import { TRINKET_EFFECTS } from '../data/trinkets';
import type { Run } from '../game/run';
import type { System } from '../game/system';
import { bodyRadius } from '../hazards/readout';

export const SHARED_KEEPSAKE_SYSTEM_ID = 'sharedKeepsakes';
const SOURCE = 'keepsake:shared';

export interface SharedKeepsakeTotals {
  /** Every effect, added up over the Loadout. */
  effects: Record<SharedEffectKey, number>;
  /** The Paper Clip rule (Tufts and scrap pulled in from its reach). */
  paperClip: boolean;
  /** A Lint Keepsake stitched with Charged: the Decoy discharges when it is hit. */
  decoyDischarge: boolean;
}

/** What a Loadout's shared Keepsakes and stitched tags add up to (Ability effects are ./keepsakeParams.ts's). */
export function sharedKeepsakeTotals(loadout: Loadout | undefined): SharedKeepsakeTotals {
  const effects: Record<SharedEffectKey, number> = { widen: 0, magnet: 0, dashCooldown: 0, guard: 0, speed: 0, knockback: 0, dashSpeed: 0 };
  let paperClip = false;
  let decoyDischarge = false;
  for (const k of loadout ?? []) {
    const t = getKeepsakeType(k.type);
    if (!t) continue;
    const shared = getSharedKeepsake(k.type);
    if (shared) {
      for (const key of Object.keys(shared.effects) as SharedEffectKey[]) effects[key] += effectValue(shared, key, k.rarity);
      if (shared.rules.includes('paper_clip')) paperClip = true;
    } else if (k.tag) {
      const e = TAG_EFFECTS[k.tag];
      effects[e.key] += rarityValue(k.rarity, e.value.common * ABILITY_TAG_SHARE, e.value.mythic * ABILITY_TAG_SHARE);
      if (abilitySpecial(t.characterId, k.tag)?.id === 'decoy_discharge') decoyDischarge = true;
    }
  }
  return { effects, paperClip, decoyDischarge };
}

/** Per-Run shared Keepsake effects (see the file header). Order 296: right after the Trinket rules. */
export class SharedKeepsakeEffects implements System {
  readonly id = SHARED_KEEPSAKE_SYSTEM_ID;
  readonly order = 296;
  totals: SharedKeepsakeTotals;
  /** Radians this System added to `bunny.weakPointWiden` (taken back before applying again). */
  private widened = 0;

  constructor(private readonly run: Run) {
    this.totals = this.apply();
    run.disposables.add(run.events.on('keepsakeTuckedIn', () => (this.totals = this.apply())));
    run.disposables.add(
      run.events.on('abilityEnded', (e) => {
        if (e.ability !== 'decoy' || (e.reason !== 'clogged' && e.reason !== 'shot') || !this.totals.decoyDischarge) return;
        this.discharge(e.x, e.z);
      }),
    );
  }

  private apply(): SharedKeepsakeTotals {
    const run = this.run;
    const b = run.bunny;
    const t = sharedKeepsakeTotals(run.loadout);
    b.stats.removeSource(SOURCE);
    for (const [key, s] of Object.entries(SHARED_EFFECT_STATS) as Array<[keyof typeof SHARED_EFFECT_STATS, (typeof SHARED_EFFECT_STATS)[keyof typeof SHARED_EFFECT_STATS]]>) {
      const v = t.effects[key];
      if (v <= 0) continue;
      if (s.op === 'add') b.stats.add({ stat: s.stat, op: 'add', value: v, source: SOURCE });
      else b.stats.add({ stat: s.stat, op: 'mul', value: s.op === 'mul' ? 1 + v : 1 - v, source: SOURCE });
    }
    const widen = (t.effects.widen * Math.PI) / 180;
    b.weakPointWiden += widen - this.widened;
    this.widened = widen;
    if (t.paperClip) b.scrapMagnet = Math.max(b.scrapMagnet, TRINKET_EFFECTS.paperClipReach);
    return t;
  }

  /** Discharging Decoy: stuns every Hazard within reach of where the Decoy popped. */
  private discharge(x: number, z: number): void {
    const run = this.run;
    const reach = DECOY_DISCHARGE.radius * run.bunny.radius;
    let n = 0;
    for (const h of run.hazards.hazards) {
      if (h.dead || h.intangible) continue;
      if (Math.hypot(h.x - x, h.z - z) - bodyRadius(h) > reach) continue;
      if (!run.hazards.status.stun(h, DECOY_DISCHARGE.stun, 'trinket')) continue;
      run.events.emit('hazardStunned', { hazardId: h.id, defId: h.def.id, seconds: DECOY_DISCHARGE.stun });
      n++;
    }
    if (n > 0) run.events.emit('trinketTriggered', { trinketId: 'keepsake:decoy_discharge' });
  }

  update(): void {}

  dispose(): void {
    this.run.bunny.stats.removeSource(SOURCE);
    this.run.bunny.weakPointWiden -= this.widened;
    this.widened = 0;
  }
}

/** Installs the Run's shared Keepsake effects (once). */
export function installSharedKeepsakeEffects(run: Run): SharedKeepsakeEffects {
  const existing = run.getSystem<SharedKeepsakeEffects>(SHARED_KEEPSAKE_SYSTEM_ID);
  if (existing) return existing;
  const fx = new SharedKeepsakeEffects(run);
  run.addSystem(fx);
  return fx;
}

/** The Run's shared Keepsake effects, if installed. */
export function getSharedKeepsakeEffects(run: Run): SharedKeepsakeEffects | undefined {
  return run.getSystem<SharedKeepsakeEffects>(SHARED_KEEPSAKE_SYSTEM_ID);
}
