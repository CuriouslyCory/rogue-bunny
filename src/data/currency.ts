/**
 * The Run's currency (docs/design.md, "Surplus becomes Lint"): mass above a Door's maximum
 * compacts into it on the way through, the Ambush pays some, and the Lint Trader takes it (or the
 * Bunny's own mass at the same rate) for Perks, heals and Pickups. Lint left at the end of a Run adds
 * to its Fluff. It has no size and no health value.
 *
 * Code calls it `currency` (`run.currency`), so it is never confused with the Lint Character
 * (`'lint'`) or Lint Debris; the player-facing name is `CURRENCY.name`. Every number is a starting
 * value to tune with `pnpm sim`.
 */

export const CURRENCY = {
  /** What the player sees. */
  name: 'Lint',
  icon: '🧶',
  /**
   * The exchange rate between volume and Lint, both ways: a window-top Bunny is worth this much Lint.
   * A window-top Bunny is one at the top of the fit window the volume is measured against: the
   * maximum of the Door the surplus went through, or the Lint Trader's Doors' top (their maximum,
   * or for the Doors into the Boss Room, which have none, their minimum × the window width). So 1
   * Lint is 1 % of the volume of the biggest Bunny that fits, whatever the row, and a price means
   * the same share of the Bunny in every Room.
   */
  perWindowVolume: 100,
  /** Fluff per Lint left at the end of a Run (added before the victory, cleared-Area and Difficulty multipliers). */
  fluffPerUnit: 0.1,
} as const;

/** Volume is r³ (real cm³, without the 4/3 π), as everywhere in the growth rules. */
const r3 = (r: number) => r * r * r;

/**
 * Whole Lint a `volume` (real cm³ of r³) compacts into, measured against a window whose top is
 * `windowTop` (real cm): floor(volume / windowTop³ × `perWindowVolume`). 0 for no volume or a window
 * with no top.
 */
export function currencyForVolume(volume: number, windowTop: number): number {
  if (!(volume > 0) || !(windowTop > 0) || !Number.isFinite(windowTop)) return 0;
  // The epsilon keeps an exact multiple (e.g. 0.42 × 100) from flooring to one less.
  return Math.floor((volume / r3(windowTop)) * CURRENCY.perWindowVolume + 1e-9);
}

/** Volume (real cm³ of r³) that `amount` Lint stands for against a window whose top is `windowTop` (the inverse of `currencyForVolume`). */
export function volumeForCurrency(amount: number, windowTop: number): number {
  if (!(amount > 0) || !(windowTop > 0) || !Number.isFinite(windowTop)) return 0;
  return (amount * r3(windowTop)) / CURRENCY.perWindowVolume;
}

/** "42 Lint". */
export function formatCurrency(amount: number): string {
  return `${Math.max(0, Math.floor(amount))} ${CURRENCY.name}`;
}
