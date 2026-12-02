/** Permanent Shop Upgrades (bought with Fluff). Cost of level n+1 = baseCost × costGrowth^n, rounded to 5. */
import type { StatKey } from '../entities/stats';

export interface UpgradeData {
  id: string;
  name: string;
  icon: string;
  description: string;
  maxLevel: number;
  baseCost: number;
  costGrowth: number;
  /** Stat modifier applied per level (value × level for `add`, 1 + perLevel × level for `mul`). */
  stat: StatKey;
  op: 'add' | 'mul';
  perLevel: number;
}

/**
 * The kept Shop Upgrades (docs/design.md, "Shop Upgrades"). Extra Heart, Head Start and Pickup Luck
 * are gone; Fast Feet and Magnetism return as Keepsakes. Other Fluff buys unlocks (src/data/unlocks.ts).
 */
export const UPGRADES: readonly UpgradeData[] = [
  { id: 'wide_choice', name: 'Wide Choice', icon: '🃏', description: '4 Perk options instead of 3', maxLevel: 1, baseCost: 220, costGrowth: 1, stat: 'perkChoices', op: 'add', perLevel: 1 },
  { id: 'reroll', name: 'Reroll', icon: '🎲', description: 'One reroll of a Perk or Trinket choice per Run', maxLevel: 1, baseCost: 140, costGrowth: 1, stat: 'rerolls', op: 'add', perLevel: 1 },
];

export function getUpgrade(id: string): UpgradeData | undefined {
  return UPGRADES.find((u) => u.id === id);
}
