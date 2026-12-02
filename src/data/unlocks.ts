/**
 * Unlocks (docs/design.md, "Meta progression"): Fluff spent in the Shop widens what a Run can offer
 * instead of raising stats. Each unlock here adds Trinkets to the pool every source draws from (a
 * Stash's pick, an Ambush's reward, the Lint Trader's stall; `availableTrinkets`). A fresh save keeps
 * the eight starting House Trinkets (three per tag, so every set bonus can be reached and a Stash
 * always has three to offer); each unlock adds a fourth Trinket to one tag. Room types (Elite, Odd
 * Room) join this list once they exist. Costs are starting values to tune.
 */
import type { TrinketId } from './trinkets';

export interface UnlockData {
  readonly id: string;
  /** Fluff it costs (bought once). */
  readonly cost: number;
  /** Trinkets it adds to the pool. */
  readonly trinkets: readonly TrinketId[];
}

export const UNLOCKS: readonly UnlockData[] = [
  { id: 'paper_clip', cost: 40, trinkets: ['paper_clip'] },
  { id: 'safety_pin', cost: 60, trinkets: ['safety_pin'] },
  { id: 'duct_tape', cost: 70, trinkets: ['duct_tape'] },
  { id: 'static_sock', cost: 120, trinkets: ['static_sock'] },
];

export function getUnlock(id: string): UnlockData | undefined {
  return UNLOCKS.find((u) => u.id === id);
}

/** The unlock that adds Trinket `trinketId` to the pool (undefined: it is in the starting pool). */
export function trinketUnlock(trinketId: string): UnlockData | undefined {
  return UNLOCKS.find((u) => u.trinkets.includes(trinketId as TrinketId));
}
