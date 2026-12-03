/**
 * What the HUD's Trinket card shows (src/ui/trinketHud.ts), read from the Run: the Run's Trinkets in
 * the order taken (icon, name, tag names) and, for each tag at least one of them carries, how many
 * of the `setBonusCount` needed for its set bonus the Run has (SET_BONUS_COUNT, 2 with the Collector
 * Perk). Pure, so it is tested without a DOM.
 */
import { SET_BONUS_COUNT, SET_BONUSES, TRINKET_TAGS, type TrinketTag } from '../data/trinkets';
import { trinketRegistry } from '../trinkets';

/** The parts of a Run the card reads. */
export interface TrinketHudInput {
  readonly trinkets: readonly string[];
  tagCount(tag: TrinketTag): number;
  /** Trinkets sharing a tag that give its set bonus (missing: SET_BONUS_COUNT). */
  readonly setBonusCount?: number;
}

export interface TrinketHudRow {
  readonly id: string;
  readonly icon: string;
  readonly name: string;
  /** Tag names ("Sharp"), in the Trinket's order. */
  readonly tags: readonly string[];
  readonly description: string;
}

export interface TrinketSetProgress {
  readonly tag: TrinketTag;
  readonly icon: string;
  readonly name: string;
  readonly count: number;
  readonly need: number;
  /** The set bonus is on (count ≥ need). */
  readonly active: boolean;
  /** "2/3" (the count is capped at `need`). */
  readonly progress: string;
  /** "Sharp 2/3". */
  readonly label: string;
  readonly description: string;
}

export interface TrinketHudModel {
  readonly rows: readonly TrinketHudRow[];
  /** Tags the Run has at least one Trinket of, in TRINKET_TAGS order. */
  readonly sets: readonly TrinketSetProgress[];
}

export function trinketHudModel(run: TrinketHudInput): TrinketHudModel {
  const rows = run.trinkets.map((id): TrinketHudRow => {
    const def = trinketRegistry.get(id);
    return {
      id,
      icon: def?.icon ?? '✦',
      name: def?.name ?? id,
      tags: (def?.tags ?? []).map((tag) => SET_BONUSES[tag].name),
      description: def?.description ?? '',
    };
  });
  const sets: TrinketSetProgress[] = [];
  for (const tag of TRINKET_TAGS) {
    const count = run.tagCount(tag);
    if (count <= 0) continue;
    const set = SET_BONUSES[tag];
    const need = run.setBonusCount ?? SET_BONUS_COUNT;
    const progress = `${Math.min(count, need)}/${need}`;
    sets.push({ tag, icon: set.icon, name: set.name, count, need, active: count >= need, progress, label: `${set.name} ${progress}`, description: set.description });
  }
  return { rows, sets };
}
