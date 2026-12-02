/**
 * Trinket extension point (docs/design.md, "Trinkets (this Run only)"). A Trinket is special Debris
 * stuck in the fur for the rest of the Run that changes a rule; each has one or two tags, and three
 * sharing a tag give that tag's set bonus. Data (names, tags, rarity, numbers) is in
 * src/data/trinkets.ts; the eight House Trinkets are registered in ./trinkets.ts.
 *
 *   run.takeTrinket(id, source)  adds it (once per Run), calls def.apply(run) and emits trinketTaken
 *                                (and setBonusGained when a tag reaches SET_BONUS_COUNT).
 *   run.hasTrinket(id), run.tagCount(tag), run.hasSetBonus(tag)   what the rules read.
 *   ./system.ts                  the per-Run TrinketSystem (installed by createRun): every rule that
 *                                is not a plain stat modifier, reading run.hasTrinket / hasSetBonus as
 *                                it goes, so a Trinket taken later (or restored on Resume) needs no install step.
 *   ./pick.ts                    the Stash's pick-1-of-3 workflow (`run.trinketPick`).
 *   ./view.ts                    the Trinkets stuck in the fur (browser only).
 * Sources: a Stash (pick 1 of TRINKET_PICK_CHOICES), an Ambush's reward (one drawn at random) and
 * the Lint Trader's stall. None offers a Trinket the Run already has, or one an unlock adds that the
 * player hasn't bought (src/data/unlocks.ts).
 */
import { Registry } from '../core/registry';
import type { Rng } from '../core/rng';
import { getRarity, RARITIES } from '../data/keepsakes';
import { SET_BONUSES, TRINKET_RARITY_WEIGHT, type TrinketData } from '../data/trinkets';
import type { Run } from '../game/run';

export interface TrinketDef extends TrinketData {
  /** Called once when the Run takes it (and again on Resume): stat modifiers and Bunny flags. Rules with state live in ./system.ts. */
  apply(run: Run): void;
}

export const trinketRegistry = new Registry<TrinketDef>('trinket');

/** Where a Trinket came from (`trinketTaken`). `config`: `RunConfig.trinkets` (debug, tests, `pnpm sim --trinkets=`). */
export type TrinketSource = 'stash' | 'ambush' | 'trader' | 'config';

/**
 * Trinkets any source may offer this Run: in the pool (the starting Trinkets, plus those the Run's
 * unlocks add: `run.trinketUnlocked`, src/data/unlocks.ts) and not taken yet.
 */
export function availableTrinkets(run: Run): TrinketDef[] {
  return trinketRegistry.all().filter((t) => run.trinketUnlocked(t.id) && !run.hasTrinket(t.id));
}

/** Up to `count` distinct Trinkets from `pool`, weighted by rarity (TRINKET_RARITY_WEIGHT). */
export function drawTrinkets(pool: readonly TrinketDef[], count: number, rng: Rng): TrinketDef[] {
  let left = [...pool];
  const out: TrinketDef[] = [];
  while (out.length < count && left.length > 0) {
    const pick = rng.weighted(left, (t) => TRINKET_RARITY_WEIGHT[t.rarity]) ?? left[0]!;
    out.push(pick);
    left = left.filter((t) => t !== pick);
  }
  return out;
}

/** "Sharp · Magnetic · Common": a Trinket's tags and rarity, as the pick screen and the stall show them. */
export function trinketTagLine(id: string): string {
  const t = trinketRegistry.get(id);
  if (!t) return '';
  const rarity = RARITIES.find((r) => r.id === t.rarity) ?? getRarity(1);
  return [...t.tags.map((tag) => SET_BONUSES[tag].name), rarity.name].join(' · ');
}
