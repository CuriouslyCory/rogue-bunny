/**
 * The Lint Trader's stall (docs/design.md, "Surplus becomes Lint" and "Rooms (the House)"): what a
 * Trader Room stocks and what it charges, in Lint (src/data/currency.ts). Paying with mass costs the
 * same Lint's worth of the Bunny's volume (`volumeForCurrency` against the Trader's Doors). Every
 * number is a starting value to tune with `pnpm sim`.
 */

/** What the stall can sell (src/game/trader.ts `stockTrader`). */
export type TraderItemKind = 'perk' | 'trinket' | 'heal' | 'pickup';

export interface TraderItemDef {
  /** Price in Lint. */
  readonly price: number;
  /** The Bunny's mass is accepted at the same rate (not for a heal: it would trade mass for mass). */
  readonly mass: boolean;
}

export const TRADER = {
  /**
   * Offers per stall, drawn from the Run's seed and the Room (the Perks as a Perk draft draws them,
   * never one the Run can't take; the Trinkets by rarity weight, never one the Run has).
   */
  stock: { perks: 3, trinkets: 2, heals: 1, pickups: 2 },
  items: {
    perk: { price: 30, mass: true },
    trinket: { price: 40, mass: true },
    heal: { price: 15, mass: false },
    pickup: { price: 12, mass: true },
  } satisfies Record<TraderItemKind, TraderItemDef>,
  /** A heal restores this share of the Bunny's volume (never past its largest size this Run, as every heal). */
  healShare: 0.25,
  heal: { name: 'Fresh Fluff', icon: '🩹', description: 'Regrow 25% of your size' },
} as const;
