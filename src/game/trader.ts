/**
 * The Lint Trader's stall (docs/design.md, "Surplus becomes Lint"): a Trader Room's offers, drawn
 * from the Run's seed and the Room when it is entered (`Run.enterRoom`), kept on the Floor
 * (`floor.trader`) and in the snapshot (as item keys), and bought through `Run.buy`. Prices and
 * stock sizes are in src/data/trader.ts; the screen is src/ui/screens/trader.ts.
 */
import type { Rng } from '../core/rng';
import { TRADER, type TraderItemKind } from '../data/trader';
import { perkRegistry } from '../perks';
import { draftablePerks, draftPerks } from '../perks/draft';
import { pickupRegistry } from '../pickups';
import { availableTrinkets, drawTrinkets, trinketRegistry } from '../trinkets';
import type { Run } from './run';

/** One thing on the stall. */
export type TraderItem = { readonly kind: 'perk'; readonly id: string } | { readonly kind: 'trinket'; readonly id: string } | { readonly kind: 'pickup'; readonly id: string } | { readonly kind: 'heal' };

export interface TraderOffer {
  readonly item: TraderItem;
  /** Price in Lint (`TRADER.items[kind].price`). */
  readonly price: number;
  /** Mass is accepted at the same rate (`TRADER.items[kind].mass`). */
  readonly mass: boolean;
  /** Bought (each offer sells once). */
  sold: boolean;
}

/** How a purchase is paid: Lint (`run.currency`) or the Bunny's own mass at the same rate. */
export type TraderPayment = 'currency' | 'mass';

/**
 * Why `Run.buy` refused: `closed` (not in a Lint Trader's Room, or the Run is over), `sold`,
 * `unavailable` (no such offer, a Perk the Run can no longer take, or a Trinket it already has), `currency` (not enough
 * Lint), `mass` (mass not accepted for it, or paying would leave the Bunny below the size a hit kills
 * at), `full` (a heal with nothing to restore).
 */
export type TraderRefusal = 'closed' | 'sold' | 'unavailable' | 'currency' | 'mass' | 'full';

export type TraderResult = { ok: true; offer: TraderOffer; volume: number } | { ok: false; reason: TraderRefusal };

/** "perk:thick_fur", "trinket:thumbtack", "pickup:sugar_rush", "heal": how the snapshot keeps an item. */
export function itemKey(item: TraderItem): string {
  return item.kind === 'heal' ? 'heal' : `${item.kind}:${item.id}`;
}

/** The item a key names, or null for an unknown kind or id (a Perk, Trinket or Pickup no longer in the game). */
export function itemFromKey(key: string): TraderItem | null {
  if (key === 'heal') return { kind: 'heal' };
  const [kind, id] = key.split(':', 2) as [string, string | undefined];
  if (!id) return null;
  if (kind === 'perk' && perkRegistry.has(id)) return { kind, id };
  if (kind === 'trinket' && trinketRegistry.has(id)) return { kind, id };
  if (kind === 'pickup' && pickupRegistry.has(id)) return { kind, id };
  return null;
}

/** An unsold offer of `item` at its kind's price. */
export function offerFor(item: TraderItem): TraderOffer {
  const def = TRADER.items[item.kind as TraderItemKind];
  return { item, price: def.price, mass: def.mass, sold: false };
}

/**
 * A fresh stall: `TRADER.stock.perks` Perks drawn as a Perk draft draws them (weighted, distinct,
 * never one the Run can't take), `trinkets` distinct Trinkets the Run doesn't have (by rarity
 * weight), `heals` heals, and `pickups` distinct Pickups weighted by their spawn weight. Same Run
 * state and `rng`, same stall.
 */
export function stockTrader(run: Run, rng: Rng): TraderOffer[] {
  const out: TraderOffer[] = [];
  for (const p of draftPerks(draftablePerks(run), TRADER.stock.perks, rng)) out.push(offerFor({ kind: 'perk', id: p.id }));
  for (const t of drawTrinkets(availableTrinkets(run), TRADER.stock.trinkets, rng)) out.push(offerFor({ kind: 'trinket', id: t.id }));
  for (let i = 0; i < TRADER.stock.heals; i++) out.push(offerFor({ kind: 'heal' }));
  let pickups = [...pickupRegistry.all()];
  for (let i = 0; i < TRADER.stock.pickups && pickups.length > 0; i++) {
    const pick = rng.weighted(pickups, (p) => p.spawnWeight) ?? pickups[0]!;
    out.push(offerFor({ kind: 'pickup', id: pick.id }));
    pickups = pickups.filter((p) => p !== pick);
  }
  return out;
}

/** Name, icon and description of an item, for the screen and the sim's log. */
export function describeItem(item: TraderItem): { name: string; icon: string; description: string } {
  if (item.kind === 'heal') return TRADER.heal;
  const def = item.kind === 'perk' ? perkRegistry.get(item.id) : item.kind === 'trinket' ? trinketRegistry.get(item.id) : pickupRegistry.get(item.id);
  return { name: def?.name ?? item.id, icon: def?.icon ?? '?', description: def?.description ?? '' };
}
