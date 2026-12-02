/**
 * The balance bot's route policy (scripts/sim.ts; docs/design.md "Run structure", "Size, mass and
 * Lint", "Rooms (the House)" and "Builds"): the choices a reasonable player makes on a Floor, kept
 * apart from the bot's steering so they can be read and tested on their own. It decides:
 *
 * - **When to leave a Room** (`wantsToLeave`): near the top of its Doors' window, as before, unless
 *   a Lint Trader lies ahead and the Bunny is short of `BANK_PERKS` Perks' worth of Lint: then it
 *   keeps eating past the maximum (the surplus compacts into Lint on the way through) until it has
 *   that much, the Room's food runs out (no growth for `STALL_SECONDS`) or the doorway has been open
 *   `BANK_LINGER` s. In a Trader's Room it pays with mass for what it still wants while that keeps
 *   it at the next Door's minimum, eats back up, and leaves once there is nothing worth buying.
 * - **Which Door** (`chooseDoor`): each Door it can take is scored by fit (a Door it would
 *   overshoot loses the surplus beyond what it banked on purpose; one it is short of favours food)
 *   and by its Room type against the Run's state: a Trader by the Lint banked, a Stash and an Ambush
 *   by the Trinkets they would add (an Ambush less its risk, more so when short), a Feeding Room by
 *   its Perk draft and, when short of the window, its food. Plus a small bonus for a type not met yet
 *   this Run, a look one row ahead for a Trader while Lint is banked, and a small seeded jitter so
 *   equal scores do not always resolve the same way.
 * - **Perks** (`perkScore`): `PERK_VALUE` per shared Perk, `CHARACTER_PERK_VALUE` for the
 *   Character's own (they suit it), less for each stack held, little for one whose stats are capped,
 *   and Collector by how close a tag set is.
 * - **Trinkets** (`trinketScore`): by rarity, plus a bonus for each tag it advances towards a set
 *   bonus that the pool can still complete, the largest for the one that completes it.
 * - **Rerolls**: spent on a Perk or Trinket offer whose best is under `POOR_OFFER`.
 * - **The Lint Trader** (`shoppingList`): the best-scoring item it can pay for with Lint (Perks,
 *   Trinkets, a heal when hurt, Pickups only with Lint no later Trader could take), repeatedly; with
 *   mass on leaving, Perks and Trinkets only.
 *
 * Every number is the bot's, not the game's: a weight in units of "one Perk", tuned so the bot plays
 * like a player who reads the map. Randomness comes only from forks of the Run's seeded rng, so the
 * same seed takes the same route.
 */
import { currencyForVolume } from '../src/data/currency';
import { ROOM_REWARDS, type RoomKind } from '../src/data/floor';
import { TRADER } from '../src/data/trader';
import { TRINKET_TAGS, type TrinketTag } from '../src/data/trinkets';
import type { Run } from '../src/game/run';
import type { TraderOffer } from '../src/game/trader';
import { draftablePerks, perkCapped } from '../src/perks/draft';
import { perkRegistry } from '../src/perks';
import { availableTrinkets, trinketRegistry } from '../src/trinkets';

/** Shared Perks' worth to the bot, one Perk ≈ 1 (survival and growth first; Pickup Perks last). */
export const PERK_VALUE: Readonly<Record<string, number>> = {
  thick_fur: 1.4,
  regrowth: 1.3,
  second_wind: 1.2,
  glutton: 1.1,
  slippery: 1.0,
  sticky_fibers: 1.0,
  quick_dash: 1.0,
  static_field: 0.9,
  aerodynamic: 0.8,
  lucky_find: 0.4,
  hoarder: 0.3,
  collector: 0.4,
};
/** Any Character Perk: it suits the Character drafting it. */
export const CHARACTER_PERK_VALUE = 1.25;
/** Each stack held multiplies a Perk's worth by this. */
const STACK_DECAY = 0.75;
/** A Perk whose stats are all at the Character's cap keeps this share of its worth (Thick Fur still heals). */
const CAPPED_SHARE = 0.3;
/** Collector's bonus when a tag is one Trinket short of the 2-Trinket set it allows, or already there. */
const COLLECTOR_NEAR_SET = 0.8;
const COLLECTOR_SET_NOW = 2;

/** A Trinket's base worth by rarity. */
const TRINKET_RARITY_VALUE = { common: 1, rare: 1.2, epic: 1.4 } as const;
/** Per tag: the Trinket completes a set bonus, or advances a set (at least one held) the pool can still complete, or starts one. */
const SET_COMPLETES = 2;
const SET_ADVANCES = 0.6;
const SET_STARTS = 0.15;

/** The Trader's other wares: a heal at full use (restoring its whole share), and each Pickup. */
const HEAL_VALUE = 0.9;
const PICKUP_VALUE: Readonly<Record<string, number>> = { bubble_wrap: 0.5, glue_dab: 0.4, crumb_cake: 0.3, static_charge: 0.2, sugar_rush: 0.1, dust_cloud: 0.1 };
/** The Trader: buy nothing worth less than this. */
const MIN_BUY = 0.25;
/** Spend a reroll on an offer whose best is worth less than this. */
const POOR_OFFER = 0.9;

/** Door scoring. Room types, in Perks: an Ambush's risk, and what being short of the window adds (Feeding) or costs (Ambush). */
const AMBUSH_RISK = 0.6;
const SHORT_FEEDING = 1.5;
const SHORT_AMBUSH = 1;
/** A Room type not entered yet this Run (so Runs meet mixed Rooms, as a curious player's do). */
const VARIETY = 0.3;
/** Weight of the best Trader one row past a Door. */
const LOOKAHEAD = 0.5;
/** Spread of the seeded jitter added to each Door's score. */
const JITTER = 0.25;
/** A Trader whose Perks the Bunny can't pay for in Lint still sells for mass. */
const TRADER_MASS_ONLY = 0.5;
/** Most Perks' worth of Lint a Trader is valued at (its stall has 3 Perks and 2 Trinkets). */
const TRADER_CAP = 3;
/** Each share of a Door's maximum the Bunny would pass it by costs this much (in Perks per 100 % of the window top's volume). */
const OVERSHOOT_COST = 0.5;

/** Leaving: near the Doors' maximum (as before slice 13), or the doorway open this long. */
export const LEAVE_SHARE = 0.92;
export const FLOOR_LINGER = 45;
/** Banking Lint for a Trader ahead: up to this many Perks' worth, while the Room's food lasts (growth within `STALL_SECONDS`), at most `BANK_LINGER` s after the doorway opened. */
export const BANK_PERKS = 3;
export const STALL_SECONDS = 12;
export const BANK_LINGER = 90;
/** Growth smaller than this share of the radius does not count as eating (drift, a Tuft). */
const GROWTH_STEP = 0.01;

const perkPrice = TRADER.items.perk.price;

/** What the bot thinks a Perk is worth to this Run now. */
export function perkScore(run: Run, perkId: string): number {
  const def = perkRegistry.get(perkId);
  if (!def) return 0;
  let v = def.character ? CHARACTER_PERK_VALUE : (PERK_VALUE[perkId] ?? 0.8);
  if (perkId === 'collector') {
    // Collector's set needs 2: a tag held twice (short of its set) gets one now, a tag held once is a Trinket away.
    const held = TRINKET_TAGS.map((t) => run.tagCount(t)).filter((n) => n < run.setBonusCount);
    if (held.some((n) => n >= 2)) v += COLLECTOR_SET_NOW;
    else if (held.some((n) => n === 1)) v += COLLECTOR_NEAR_SET;
  }
  if (perkCapped(run, def)) v *= CAPPED_SHARE;
  return v * STACK_DECAY ** run.perkStacks(perkId);
}

/** What the bot thinks a Trinket is worth to this Run now (0 for one it has). */
export function trinketScore(run: Run, trinketId: string): number {
  const def = trinketRegistry.get(trinketId);
  if (!def || run.hasTrinket(trinketId)) return 0;
  let v: number = TRINKET_RARITY_VALUE[def.rarity];
  const need = run.setBonusCount;
  const pool = availableTrinkets(run).filter((t) => t.id !== trinketId);
  for (const tag of def.tags) {
    const held = run.tagCount(tag);
    if (held >= need) continue;
    if (held + 1 >= need) {
      v += SET_COMPLETES;
      continue;
    }
    // The rest of the set must still be in the pool.
    if (pool.filter((t) => (t.tags as readonly TrinketTag[]).includes(tag)).length < need - held - 1) continue;
    v += held > 0 ? SET_ADVANCES : SET_STARTS;
  }
  return v;
}

/** What one of the Trader's offers is worth (pickups only when `spendAll`: no later Trader could take the Lint). */
export function offerScore(run: Run, offer: TraderOffer, spendAll: boolean): number {
  const item = offer.item;
  if (item.kind === 'perk') return perkScore(run, item.id);
  if (item.kind === 'trinket') return trinketScore(run, item.id);
  if (item.kind === 'heal') {
    const b = run.bunny;
    const missing = b.maxRadius > 0 ? 1 - (b.radius / b.maxRadius) ** 3 : 0;
    return (Math.min(missing, TRADER.healShare) / TRADER.healShare) * HEAL_VALUE;
  }
  return spendAll ? (PICKUP_VALUE[item.id] ?? 0.1) : 0;
}

/** A Trader can be reached from the current Room's Doors (strictly ahead). */
export function traderAhead(run: Run): boolean {
  const f = run.floor;
  if (!f) return false;
  const seen = new Set<number>();
  const stack = f.doors.map((d) => d.to);
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    const node = f.graph.nodes[n]!;
    if (node.room.kind === 'trader') return true;
    for (const d of node.doors) stack.push(d.to);
  }
  return false;
}

/** Lint the Bunny would compact passing a Door of maximum `max` (real cm) now. */
export function surplusLint(run: Run, max: number): number {
  const r = run.bunny.realRadius;
  return Number.isFinite(max) && r > max ? currencyForVolume(r ** 3 - max ** 3, max) : 0;
}

/**
 * The Lint Trader's stall: the next offer to buy and how to pay, or null. Lint first (the best
 * item worth at least MIN_BUY it can afford); with `withMass` then mass, for a Perk or Trinket,
 * while paying keeps the Bunny at the Doors' minimum (so no Door shuts on it).
 */
export function nextPurchase(run: Run, withMass: boolean): { index: number; pay: 'currency' | 'mass' } | null {
  const f = run.floor;
  const stall = f?.trader;
  if (!f || !stall) return null;
  const spendAll = !traderAhead(run);
  // `Run.buy` refuses a Perk that is no longer draftable (e.g. a Trinket bought here capped its stat)
  // and a Trinket already held; skip those so a refused item cannot block the rest of the stall.
  const draftable = new Set(draftablePerks(run).map((p) => p.id));
  const buyable = (o: TraderOffer) =>
    !o.sold && (o.item.kind === 'perk' ? draftable.has(o.item.id) : o.item.kind === 'trinket' ? !run.hasTrinket(o.item.id) : true);
  const open = stall.map((o, index) => ({ o, index, v: offerScore(run, o, spendAll) })).filter(({ o, v }) => buyable(o) && v >= MIN_BUY);
  open.sort((a, b) => b.v - a.v || a.index - b.index);
  const lint = open.find(({ o }) => o.price <= run.currency);
  if (lint) return { index: lint.index, pay: 'currency' };
  if (!withMass) return null;
  const mass = open.find(({ o }) => o.mass && o.item.kind !== 'pickup' && run.radiusAfterMass(o.price) >= f.window.min && run.radiusAfterMass(o.price) >= run.bunny.coreRealRadius);
  return mass ? { index: mass.index, pay: 'mass' } : null;
}

/** The bot's Floor choices for one Run (see the file header). */
export class RoutePolicy {
  private roomIndex = -1;
  private lastGrowR = 0;
  private lastGrowAt = 0;

  /** `bankPerks`: Perks' worth of Lint to bank for a Trader ahead (default BANK_PERKS; `pnpm sim --bank=N`). */
  constructor(
    private readonly run: Run,
    private readonly bankPerks = BANK_PERKS,
  ) {}

  /** The best Perk on the current draft offer (rerolling a poor one when a reroll is left), or undefined. */
  pickPerk(): string | undefined {
    const d = this.run.perkDraft;
    if (!d.active) return undefined;
    const best = () => [...d.offer.perks].map((p) => ({ id: p.id, v: perkScore(this.run, p.id) })).sort((a, b) => b.v - a.v)[0];
    let pick = best();
    if (pick && pick.v < POOR_OFFER && d.rerollsLeft > 0 && d.reroll()) pick = best();
    return pick?.id;
  }

  /** The best Trinket on the current pick offer (rerolling a poor one when a reroll is left), or undefined. */
  pickTrinket(): string | undefined {
    const p = this.run.trinketPick;
    if (!p.active) return undefined;
    const best = () => [...p.offer.trinkets].map((t) => ({ id: t.id, v: trinketScore(this.run, t.id) })).sort((a, b) => b.v - a.v)[0];
    let pick = best();
    if (pick && pick.v < POOR_OFFER && p.canReroll && p.reroll()) pick = best();
    return pick?.id;
  }

  /** Lint the bot wants to bank in this Room before leaving (0: leave near the top of the window). */
  bankWanted(): number {
    const f = this.run.floor;
    if (!f || f.isBossRoom || !Number.isFinite(f.window.max) || !traderAhead(this.run)) return 0;
    return Math.max(0, this.bankPerks * perkPrice - this.run.currency);
  }

  /** Call every tick: tracks when the Bunny last grew in this Room (its food running out). */
  observe(): void {
    const f = this.run.floor;
    const r = this.run.bunny.realRadius;
    if (!f) return;
    if (f.roomIndex !== this.roomIndex || r < this.lastGrowR) {
      if (f.roomIndex !== this.roomIndex) this.lastGrowAt = this.run.time;
      this.roomIndex = f.roomIndex;
      this.lastGrowR = r;
    }
    if (r >= this.lastGrowR * (1 + GROWTH_STEP)) {
      this.lastGrowR = r;
      this.lastGrowAt = this.run.time;
    }
  }

  /** No growth in this Room for STALL_SECONDS: its food (in reach) is used up. */
  get stalled(): boolean {
    return this.run.time - this.lastGrowAt > STALL_SECONDS;
  }

  /** Resets the stall clock (after a purchase in mass, the bot eats back up). */
  ate(): void {
    this.lastGrowR = this.run.bunny.realRadius;
    this.lastGrowAt = this.run.time;
  }

  /**
   * The doorway is open and the bot is done with the Room: near the top of the window (or the
   * doorway open FLOOR_LINGER s), and when banking, holding the Lint it wants (or out of food, or
   * BANK_LINGER s).
   */
  wantsToLeave(openFor: number): boolean {
    const f = this.run.floor;
    if (!f || f.isBossRoom || !f.doorOpen || this.run.ended) return false;
    const r = this.run.bunny.realRadius;
    const nearTop = r >= f.goalRadius * LEAVE_SHARE || openFor > FLOOR_LINGER;
    if (!nearTop) return false;
    const bank = this.bankWanted();
    if (bank <= 0) return true;
    return surplusLint(this.run, f.window.max) >= bank || this.stalled || openFor > BANK_LINGER;
  }

  /** Door scores (−Infinity for one that doesn't take the Bunny), for the log and `chooseDoor`. */
  doorScores(visited: readonly RoomKind[]): number[] {
    const run = this.run;
    const f = run.floor;
    if (!f) return [];
    const r = run.bunny.realRadius;
    const jitter = run.rng.fork(`sim-route:${f.roomIndex}`);
    const plannedLint = run.currency + this.bankWanted();
    return f.doors.map((d, k) => {
      const noise = (jitter.next() - 0.5) * JITTER;
      if (!f.canTake(k, r)) return -Infinity;
      const kind = f.graph.nodes[d.to]!.room.kind;
      const short = r < d.window.min;
      const lint = run.currency + surplusLint(run, d.window.max);
      let v = this.roomValue(kind, lint, short);
      // Fit: surplus past what the bot banked on purpose is mass given up for nothing it wanted.
      if (Number.isFinite(d.window.max) && r > d.window.max) {
        const over = (r ** 3 - d.window.max ** 3) / d.window.max ** 3;
        const meant = Math.max(0, plannedLint - run.currency) / 100;
        v -= Math.max(0, over - meant) * OVERSHOOT_COST;
      }
      // The start Room (always Feeding) does not count as having met a type.
      if (!visited.slice(1).includes(kind)) v += VARIETY;
      // One row ahead: a Trader past this Room, while Lint is banked.
      if (lint >= perkPrice) {
        const next = f.graph.nodes[d.to]!.doors.some((n) => f.graph.nodes[n.to]!.room.kind === 'trader');
        if (next) v += LOOKAHEAD * this.roomValue('trader', lint, false);
      }
      return v + noise;
    });
  }

  /** The Door to go through: the best score among those that take the Bunny (the leftmost on a tie), or -1. */
  chooseDoor(visited: readonly RoomKind[]): number {
    const scores = this.doorScores(visited);
    let best = -1;
    scores.forEach((s, k) => {
      if (s > -Infinity && (best < 0 || s > scores[best]!)) best = k;
    });
    return best;
  }

  /** A Room type's worth to this Run, given the Lint it would arrive with and whether it is short of the window. */
  private roomValue(kind: RoomKind, lint: number, short: boolean): number {
    const run = this.run;
    const pool = availableTrinkets(run);
    const meanTrinket = pool.length ? pool.reduce((a, t) => a + trinketScore(run, t.id), 0) / pool.length : 0;
    switch (kind) {
      case 'feeding':
        return 1 + (short ? SHORT_FEEDING : 0);
      case 'ambush':
        return meanTrinket + ROOM_REWARDS.trinketLint.currency / perkPrice - AMBUSH_RISK - (short ? SHORT_AMBUSH : 0);
      case 'stash': {
        // Pick 1 of 3: about the best Trinket in the pool, a little less.
        const best = pool.reduce((a, t) => Math.max(a, trinketScore(run, t.id)), 0);
        return 0.85 * best + 0.15 * meanTrinket;
      }
      case 'trader':
        return lint >= TRADER.items.pickup.price ? Math.min(TRADER_CAP, lint / perkPrice) + TRADER_MASS_ONLY : TRADER_MASS_ONLY;
      default:
        return 0;
    }
  }
}

