/**
 * Lint and the Lint Trader through `createRun` (Phase 1 slice 4, docs/design.md "Surplus becomes
 * Lint" and "Meta progression"): a Door's surplus compacts into an exact amount of Lint, the
 * Trader's seeded stall sells for Lint or mass at the same rate (mass can take the Bunny below the
 * Doors' minimum), purchases it can't pay for are refused, and Lint left over adds Fluff.
 */
import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents } from '../core/events';
import { CURRENCY, currencyForVolume, volumeForCurrency } from '../data/currency';
import { TRADER } from '../data/trader';
import type { RoomKind } from '../data/floor';
import { fluffForRun } from '../meta/fluff';
import { availablePerks } from '../perks';
import { creditStatsOf } from '../meta/savedRuns';
import { floorPaths, generateFloorGraph } from '../world/floorGraph';
import { createRun, type GameplayRules } from './assembly';
import type { Run } from './run';
import { itemKey, offerFor } from './trader';

const DT = 1 / 60;
const QUIET: GameplayRules = { hazards: false, pickups: false, abilities: false };

function record<K extends keyof GameEvents>(run: Run, name: K): Array<GameEvents[K]> {
  const out: Array<GameEvents[K]> = [];
  run.events.on(name, (e) => out.push(e));
  return out;
}

/** A Run standing in a Room of `kind` (seeded Floor, walked to with `enterRoom` at each row's minimum), and the seed. */
function inRoom(kind: RoomKind, from = 0): { run: Run; seed: string } {
  for (let i = from; i < from + 400; i++) {
    const seed = `lint-${i}`;
    const graph = generateFloorGraph(seed);
    const path = floorPaths(graph).find((p) => p.some((n) => graph.nodes[n]!.room.kind === kind));
    if (!path) continue;
    const run = createRun(new EventBus(), { seed, characterId: 'lint' }, QUIET);
    for (const n of path.slice(1)) {
      const node = graph.nodes[n]!;
      run.bunny.setRadius(graph.windows[node.row]!.min / run.bunny.unit);
      run.enterRoom(n);
      if (node.room.kind === kind) return { run, seed };
    }
  }
  throw new Error(`no seed with a ${kind} Room`);
}

/** Sets the Bunny's real radius (cm); its largest size this Run follows. */
const sizeTo = (run: Run, realRadius: number) => run.bunny.setRadius(realRadius / run.bunny.unit);

describe('Lint from surplus', () => {
  it('is floor(surplus volume / the Door maximum³ × 100)', () => {
    // 9 cm through a Door whose maximum is 8 cm: 729 − 512 = 217 cm³, 217 / 512 = 42.4 %.
    expect(CURRENCY.perWindowVolume).toBe(100);
    expect(currencyForVolume(9 ** 3 - 8 ** 3, 8)).toBe(42);
    expect(currencyForVolume(0.42 * 8 ** 3, 8)).toBe(42);
    expect(currencyForVolume(0, 8)).toBe(0);
    expect(currencyForVolume(100, Infinity)).toBe(0);
    expect(volumeForCurrency(42, 8)).toBeCloseTo(0.42 * 512, 9);
  });

  it('going through a Door compacts the exact surplus into Lint and leaves the Bunny at the maximum', () => {
    const run = createRun(new EventBus(), { seed: 'surplus', characterId: 'lint' }, QUIET);
    const f = run.floor!;
    const passed = record(run, 'doorPassed');
    const changed = record(run, 'currencyChanged');
    const door = f.doors[0]!;
    const max = door.window.max;
    f.goalProgress = f.goalTarget;
    sizeTo(run, max * 1.1);
    // Opened directly: a tick would let the Bunny absorb the start Room's Debris first.
    run.openDoor();
    const lint = Math.floor(((1.1 ** 3 - 1) * 100) + 1e-9); // 33.1 % of the maximum's volume
    expect(lint).toBe(33);
    expect(run.passDoor(0)).toBe(true);
    expect(passed).toHaveLength(1);
    expect(passed[0]!.surplus).toBeCloseTo((max * 1.1) ** 3 - max ** 3, 6);
    expect(passed[0]!.currency).toBe(lint);
    expect(run.currency).toBe(lint);
    expect(run.currencyEarned).toBe(lint);
    expect(changed).toEqual([{ amount: lint, total: lint, source: 'surplus' }]);
    expect(run.bunny.realRadius).toBeCloseTo(max, 9);
  });

  it('a Bunny inside the window keeps its size and gets no Lint', () => {
    const run = createRun(new EventBus(), { seed: 'surplus', characterId: 'lint' }, QUIET);
    const f = run.floor!;
    f.goalProgress = f.goalTarget;
    const max = f.doors[0]!.window.max;
    sizeTo(run, max * 0.99);
    run.openDoor();
    expect(run.passDoor(0)).toBe(true);
    expect(run.currency).toBe(0);
    expect(run.bunny.realRadius).toBeCloseTo(max * 0.99, 9);
  });
});

describe('the Lint Trader', () => {
  it('stocks a seeded stall on entry: Perks, a heal and Pickups', () => {
    const { run, seed } = inRoom('trader');
    const stall = run.floor!.trader!;
    const kinds = stall.map((o) => o.item.kind);
    expect(kinds.filter((k) => k === 'perk')).toHaveLength(TRADER.stock.perks);
    expect(kinds.filter((k) => k === 'heal')).toHaveLength(TRADER.stock.heals);
    expect(kinds.filter((k) => k === 'pickup')).toHaveLength(TRADER.stock.pickups);
    expect(new Set(stall.map((o) => itemKey(o.item))).size).toBe(stall.length);
    for (const o of stall) expect(o.price).toBe(TRADER.items[o.item.kind].price);
    // The same seed and path stock the same stall.
    const again = inRoom('trader', Number(seed.slice('lint-'.length)));
    expect(again.seed).toBe(seed);
    expect(again.run.floor!.trader!.map((o) => itemKey(o.item))).toEqual(stall.map((o) => itemKey(o.item)));
    // Only a Trader's Room has a stall.
    expect(inRoom('stash').run.floor!.trader).toBeNull();
  });

  it('sells for Lint: the Perk is applied once, and an offer sells once', () => {
    const { run } = inRoom('trader');
    const stall = run.floor!.trader!;
    const i = stall.findIndex((o) => o.item.kind === 'perk');
    const item = stall[i]!.item as { kind: 'perk'; id: string };
    const bought = record(run, 'traderPurchase');
    run.currency = 100;
    const r = run.buy(i);
    expect(r.ok).toBe(true);
    expect(run.perkStacks(item.id)).toBe(1);
    expect(run.currency).toBe(100 - TRADER.items.perk.price);
    expect(run.currencySpent).toBe(TRADER.items.perk.price);
    expect(stall[i]!.sold).toBe(true);
    expect(bought).toEqual([{ room: run.floor!.roomIndex, index: i, item: `perk:${item.id}`, price: TRADER.items.perk.price, paid: 'currency', volume: 0 }]);
    expect(run.buy(i)).toEqual({ ok: false, reason: 'sold' });
    expect(run.perkStacks(item.id)).toBe(1);
  });

  it('replaces a pending draft offer when a purchase takes a Perk\'s last stack', () => {
    const { run } = inRoom('trader');
    // Two Perks no stat cap hides from the draft (Regrowth, and Thick Fur, which also heals).
    run.floor!.trader = [offerFor({ kind: 'perk', id: 'regrowth' })];
    const i = 0;
    const id = 'regrowth';
    const def = availablePerks(run).find((p) => p.id === id)!;
    const max = def.unique ? 1 : def.maxStacks!;
    // Leave the bought Perk one stack short and one other Perk open, so the offer holds both.
    const other = availablePerks(run).find((p) => p.id === 'thick_fur')!;
    for (const p of availablePerks(run)) {
      if (p.id === other.id) continue;
      const cap = p.unique ? 1 : (p.maxStacks ?? 1);
      const keep = p.id === id ? cap - 1 : cap;
      while (run.perkStacks(p.id) < keep) run.applyPerk(p.id, true);
    }
    run.perkDraft.queue(1);
    const { serial, perks } = run.perkDraft.offer;
    expect(perks.map((p) => p.id).sort()).toEqual([id, other.id].sort());

    run.currency = 100;
    expect(run.buy(i).ok).toBe(true);
    expect(run.perkStacks(id)).toBe(max);
    // The stale offer is gone; the new one still waits for its pick and leaves the bought-out Perk off.
    expect(run.perkDraft.offer.serial).not.toBe(serial);
    expect(run.perkDraft.offer.perks.map((p) => p.id)).toEqual([other.id]);
    expect(run.perkDraft.active).toBe(true);
    expect(run.perkDraft.choose(id, serial)).toBe(false);
    expect(run.perkDraft.choose(id)).toBe(false);
    expect(run.perkStacks(id)).toBe(max);
    expect(run.perkDraft.choose(other.id)).toBe(true);
  });

  it('refuses a purchase without enough Lint, and changes nothing', () => {
    const { run } = inRoom('trader');
    const stall = run.floor!.trader!;
    const i = stall.findIndex((o) => o.item.kind === 'perk');
    run.currency = TRADER.items.perk.price - 1;
    const radius = run.bunny.realRadius;
    expect(run.buy(i)).toEqual({ ok: false, reason: 'currency' });
    expect(run.currency).toBe(TRADER.items.perk.price - 1);
    expect(stall[i]!.sold).toBe(false);
    expect(run.perkVersion).toBe(0);
    expect(run.bunny.realRadius).toBe(radius);
  });

  it('sells for mass at the same rate, which can drop the Bunny below the Doors\' minimum until it regrows', () => {
    const { run } = inRoom('trader');
    const f = run.floor!;
    const stall = f.trader!;
    const i = stall.findIndex((o) => o.item.kind === 'perk');
    const price = stall[i]!.price;
    const min = f.window.min;
    sizeTo(run, min * 1.3);
    run.update(DT);
    expect(f.doorOpen).toBe(true);
    const before = run.bunny.realRadius ** 3;
    // 1 Lint of mass is 1 % of the volume of a Bunny at the top of the Trader's Doors' window.
    const volume = (price / CURRENCY.perWindowVolume) * f.goalRadius ** 3;
    expect(run.massPrice(price)).toBeCloseTo(volume, 6);
    const r = run.buy(i, 'mass');
    expect(r).toMatchObject({ ok: true, volume: expect.closeTo(volume, 6) });
    expect(run.currency).toBe(0);
    expect(run.currencySpent).toBe(0);
    expect(run.bunny.realRadius ** 3).toBeCloseTo(before - volume, 6);
    // Now below the Doors' minimum: the doorway stays open, but no Door takes the Bunny.
    expect(run.bunny.realRadius).toBeLessThan(min);
    expect(f.regrow).toBe(true);
    expect(f.firstDoorFor(run.bunny.realRadius)).toBe(-1);
    expect(run.passDoor()).toBe(false);
    // Grown back to the minimum, it can leave.
    sizeTo(run, min);
    run.update(DT);
    expect(f.regrow).toBe(false);
    expect(run.passDoor()).toBe(true);
  });

  it('refuses mass that would leave the Bunny below the size a hit kills at, and mass for a heal', () => {
    const { run } = inRoom('trader');
    const stall = run.floor!.trader!;
    const perk = stall.findIndex((o) => o.item.kind === 'perk');
    const heal = stall.findIndex((o) => o.item.kind === 'heal');
    // The Trader's window top is well above the start; a Bunny under the price's volume can't pay it.
    sizeTo(run, Math.cbrt(run.massPrice(stall[perk]!.price)) * 0.99);
    const radius = run.bunny.realRadius;
    expect(run.buy(perk, 'mass')).toEqual({ ok: false, reason: 'mass' });
    expect(run.bunny.realRadius).toBe(radius);
    expect(stall[perk]!.sold).toBe(false);
    run.currency = 0;
    sizeTo(run, run.floor!.window.max);
    run.bunny.damage(0.2, 'test');
    expect(run.buy(heal, 'mass')).toEqual({ ok: false, reason: 'mass' });
    expect(run.buy(heal)).toEqual({ ok: false, reason: 'currency' });
  });

  it('a heal restores a share of the volume (never past the Run\'s largest size); a Pickup activates', () => {
    const { run } = inRoom('trader');
    const stall = run.floor!.trader!;
    const heal = stall.findIndex((o) => o.item.kind === 'heal');
    const pickup = stall.findIndex((o) => o.item.kind === 'pickup');
    run.currency = 1000;
    expect(run.buy(heal)).toEqual({ ok: false, reason: 'full' });
    sizeTo(run, run.floor!.window.max);
    run.bunny.damage(0.4, 'test');
    const v = run.bunny.realRadius ** 3;
    expect(run.buy(heal).ok).toBe(true);
    expect(run.bunny.realRadius ** 3).toBeCloseTo(v * (1 + TRADER.healShare), 6);
    const id = (stall[pickup]!.item as { id: string }).id;
    expect(run.buy(pickup, 'mass').ok).toBe(true);
    // An instant Pickup applies at once; a timed one is listed among the active effects.
    const timed = run.pickups.active.some((e) => e.def.id === id);
    expect(timed || ['bubble_wrap', 'crumb_cake'].includes(id)).toBe(true);
  });

  it('only sells in a Trader\'s Room', () => {
    const run = createRun(new EventBus(), { seed: 'no-stall', characterId: 'lint' }, QUIET);
    run.currency = 100;
    expect(run.buy(0)).toEqual({ ok: false, reason: 'closed' });
  });

  it('keeps the Lint and the stall through Save & quit', () => {
    const { run } = inRoom('trader');
    const stall = run.floor!.trader!;
    run.currency = 80;
    run.currencyEarned = 80;
    const i = stall.findIndex((o) => o.item.kind === 'perk');
    expect(run.buy(i).ok).toBe(true);
    const snap = run.toSnapshot();
    expect(snap.currency).toEqual({ held: 50, earned: 80, spent: 30 });
    const back = createRun(new EventBus(), { seed: snap.seed, characterId: snap.characterId, resume: snap }, QUIET);
    expect(back.currency).toBe(50);
    expect(back.currencyEarned).toBe(80);
    expect(back.currencySpent).toBe(30);
    expect(back.floor!.trader!.map((o) => [itemKey(o.item), o.sold])).toEqual(stall.map((o) => [itemKey(o.item), o.sold]));
    expect(back.buy(i)).toEqual({ ok: false, reason: 'sold' });
  });
});

describe('Lint left over', () => {
  it('adds CURRENCY.fluffPerUnit Fluff a Lint, before the multipliers', () => {
    const stats = { maxRadius: 0, debrisAbsorbed: 0, tierReached: 1 };
    expect(fluffForRun('died', stats)).toBe(4);
    expect(fluffForRun('died', { ...stats, currency: 100 })).toBe(4 + 100 * CURRENCY.fluffPerUnit);
  });

  it('reaches the Fluff from a Run\'s stats and its credit', () => {
    const run = createRun(new EventBus(), { seed: 'leftover', characterId: 'lint' }, QUIET);
    const none = fluffForRun('quit', creditStatsOf(run.getStats()));
    run.currency = 120;
    const stats = run.getStats();
    expect(stats.currency).toBe(120);
    expect(creditStatsOf(stats).currency).toBe(120);
    expect(fluffForRun('quit', creditStatsOf(stats))).toBe(none + 12);
  });
});
