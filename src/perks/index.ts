/**
 * Perk extension point. The eleven shared Perks and the Character Perks are registered in ./perks.ts.
 * run.applyPerk(id) tracks stacks, calls def.apply(run, stacks) and emits perkApplied.
 * Typical apply: run.bunny.stats.add({ stat: 'speed', op: 'mul', value: 1.1, source: `perk:${id}` }).
 * Drafting (pick 1 of perkChoices per Room reward on a Floor, per Tier crossed off one) is run.perkDraft (./draft.ts), shown by
 * src/ui/screens/perkDraft.ts.
 */
import { Registry } from '../core/registry';
import type { StatKey } from '../entities/stats';
import type { Run } from '../game/run';

export interface PerkDef {
  id: string;
  name: string;
  description: string;
  /** Emoji / short glyph for the draft cards and HUD. */
  icon?: string;
  /** Can only be taken once per Run. */
  unique?: boolean;
  maxStacks?: number;
  /** Relative draft weight. */
  weight?: number;
  /** Character id: only Runs with that Character may take it (a Character Perk). */
  character?: string;
  /**
   * Stats this Perk only raises (or lowers, for floors). The draft hides it once every one is at
   * the Character's cap. Omit for Perks with any other effect (Thick Fur also heals).
   */
  capStats?: readonly StatKey[];
  /** Called each time the Perk is taken; `stacks` is the new stack count (1-based). */
  apply(run: Run, stacks: number): void;
}

export const perkRegistry = new Registry<PerkDef>('perk');

/** True if the Perk is for this Run's Character (shared Perks are for everyone). */
export function perkForRun(run: Run, perk: PerkDef): boolean {
  return !perk.character || perk.character === run.config.characterId;
}

/** Perks that may still be offered in this Run (another Character's Perks never are). */
export function availablePerks(run: Run): PerkDef[] {
  return perkRegistry.all().filter((p) => {
    if (!perkForRun(run, p)) return false;
    const stacks = run.perkStacks(p.id);
    if (p.unique && stacks > 0) return false;
    return p.maxStacks === undefined || stacks < p.maxStacks;
  });
}
