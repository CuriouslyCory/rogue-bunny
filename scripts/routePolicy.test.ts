/**
 * The balance bot's route policy (scripts/routePolicy.ts, Phase 1 slice 13) on Runs built with
 * `createRun`: it scores Trinkets by the sets they advance and Perks by the Character, buys at the
 * Lint Trader with Lint before mass and never pays mass below the Doors' minimum, prefers a Trader's
 * Door while Lint is banked, banks only with a Trader ahead, and decides the same way for the same
 * seed. The last test plays one short sim Run twice in one process and compares the summaries.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/events';
import type { RoomKind } from '../src/data/floor';
import { TRADER } from '../src/data/trader';
import { createRun, type GameplayRules } from '../src/game/assembly';
import type { Run } from '../src/game/run';
import { offerFor } from '../src/game/trader';
import { floorPaths, generateFloorGraph } from '../src/world/floorGraph';
import { nextPurchase, perkScore, RoutePolicy, traderAhead, trinketScore } from './routePolicy';

const QUIET: GameplayRules = { hazards: false, pickups: false, abilities: false };

/** A Run in the start Room of the first seed whose start Room has Doors into both `a` and `b`. */
function startWith(a: RoomKind, b: RoomKind): Run {
  for (let i = 0; i < 400; i++) {
    const seed = `route-${i}`;
    const graph = generateFloorGraph(seed);
    const kinds = graph.nodes[0]!.doors.map((d) => graph.nodes[d.to]!.room.kind);
    if (kinds.includes(a) && kinds.includes(b)) return createRun(new EventBus(), { seed, characterId: 'lint' }, QUIET);
  }
  throw new Error(`no start Room with Doors into ${a} and ${b}`);
}

/** A Run standing in a Lint Trader's Room (walked to at each row's minimum). */
function inTrader(characterId = 'lint'): Run {
  for (let i = 0; i < 400; i++) {
    const seed = `route-${i}`;
    const graph = generateFloorGraph(seed);
    const path = floorPaths(graph).find((p) => p.some((n) => graph.nodes[n]!.room.kind === 'trader'));
    if (!path) continue;
    const run = createRun(new EventBus(), { seed, characterId }, QUIET);
    for (const n of path.slice(1)) {
      const node = graph.nodes[n]!;
      run.bunny.setRadius(graph.windows[node.row]!.min / run.bunny.unit);
      run.enterRoom(n);
      if (node.room.kind === 'trader') return run;
    }
  }
  throw new Error('no seed with a Lint Trader');
}

/** Opens the current Room's doorway with the Bunny at `share` of the Doors' maximum. */
function atDoors(run: Run, share: number): void {
  const f = run.floor!;
  f.goalProgress = f.goalTarget;
  run.bunny.setRadius((f.window.max * share) / run.bunny.unit);
  run.openDoor();
}

describe('route policy: Perks and Trinkets', () => {
  it('a Trinket that completes a set beats one that only starts one', () => {
    const run = createRun(new EventBus(), { seed: 'route-t', characterId: 'lint', trinkets: ['thumbtack', 'cactus_spine'] }, QUIET);
    // Sharp is held twice: Burr (Sharp, Sticky) completes it; Chewing Gum (Sticky) only starts one.
    expect(trinketScore(run, 'burr')).toBeGreaterThan(trinketScore(run, 'chewing_gum') + 1.5);
    // Fridge Magnet advances Magnetic (Thumbtack has it), so it beats a Trinket that starts a set at the same rarity.
    expect(trinketScore(run, 'fridge_magnet')).toBeGreaterThan(trinketScore(run, 'chewing_gum'));
    expect(trinketScore(run, 'thumbtack')).toBe(0);
  });

  it('a Character Perk beats a weak shared one, a stack held lowers a Perk, and a capped one is worth little', () => {
    const zap = createRun(new EventBus(), { seed: 'route-p', characterId: 'zap' }, QUIET);
    expect(perkScore(zap, 'hyper_charge')).toBeGreaterThan(perkScore(zap, 'hoarder'));
    const lint = createRun(new EventBus(), { seed: 'route-p', characterId: 'lint', perks: ['glutton'] }, QUIET);
    const fresh = createRun(new EventBus(), { seed: 'route-p', characterId: 'lint' }, QUIET);
    expect(perkScore(lint, 'glutton')).toBeLessThan(perkScore(fresh, 'glutton'));
    // Two stacks of Thick Fur take Tumble's hit resistance (0.25) to its cap (0.5): a third would only heal.
    const tumble = createRun(new EventBus(), { seed: 'route-p', characterId: 'tumble', perks: ['thick_fur', 'thick_fur'] }, QUIET);
    expect(perkScore(tumble, 'thick_fur')).toBeLessThan(0.5);
  });

  it('picks the best Perk and Trinket on offer', () => {
    const run = createRun(new EventBus(), { seed: 'route-d', characterId: 'tumble' }, QUIET);
    const policy = new RoutePolicy(run);
    run.perkDraft.queue(1);
    const pick = policy.pickPerk()!;
    const best = Math.max(...run.perkDraft.offer.perks.map((p) => perkScore(run, p.id)));
    expect(perkScore(run, pick)).toBe(best);
    run.trinketPick.queue(1);
    const t = policy.pickTrinket()!;
    expect(trinketScore(run, t)).toBe(Math.max(...run.trinketPick.offer.trinkets.map((x) => trinketScore(run, x.id))));
  });
});

describe('route policy: the Lint Trader', () => {
  it('buys with Lint first, then with mass only while that keeps the Bunny at the Doors’ minimum', () => {
    const run = inTrader();
    const f = run.floor!;
    f.trader = [offerFor({ kind: 'perk', id: 'regrowth' }), offerFor({ kind: 'trinket', id: 'burr' })];
    run.bunny.setRadius(f.window.max / run.bunny.unit);
    run.currency = TRADER.items.perk.price;
    expect(nextPurchase(run, true)).toEqual({ index: 0, pay: 'currency' });
    run.currency = 0;
    expect(nextPurchase(run, false)).toBeNull();
    const mass = nextPurchase(run, true)!;
    expect(mass.pay).toBe('mass');
    expect(run.radiusAfterMass(f.trader[mass.index]!.price)).toBeGreaterThanOrEqual(f.window.min);
    // Just above the minimum, paying would shut the Doors: it buys nothing.
    run.bunny.setRadius((f.window.min * 1.01) / run.bunny.unit);
    expect(nextPurchase(run, true)).toBeNull();
  });

  it('skips a Perk the Trader would refuse (its stat capped) and an already-held Trinket', () => {
    const run = inTrader();
    const f = run.floor!;
    // Fridge Magnet bought earlier took the magnet radius to Lint's cap: Static Field is no longer for sale.
    run.bunny.stats.add({ stat: 'magnetRadius', op: 'add', value: 5, source: 'test' });
    expect(run.bunny.stats.atCap('magnetRadius')).toBe(true);
    f.trader = [offerFor({ kind: 'perk', id: 'static_field' }), offerFor({ kind: 'trinket', id: 'burr' })];
    run.bunny.setRadius(f.window.max / run.bunny.unit);
    run.currency = 1000;
    expect(nextPurchase(run, true)).toEqual({ index: 1, pay: 'currency' });
    expect(run.buy(1, 'currency').ok).toBe(true);
    f.trader.push(offerFor({ kind: 'trinket', id: 'burr' }));
    expect(nextPurchase(run, true)).toBeNull();
  });

  it('leaves a Trader’s Room near the top of its window when no other Trader lies ahead', () => {
    const run = inTrader();
    const policy = new RoutePolicy(run);
    atDoors(run, 0.95);
    policy.observe();
    if (!traderAhead(run)) {
      expect(policy.bankWanted()).toBe(0);
      expect(policy.wantsToLeave(0)).toBe(true);
    }
  });
});

describe('route policy: Doors and banking', () => {
  it('with Lint banked it takes the Trader’s Door, and with a Trader ahead it banks before leaving', () => {
    const run = startWith('trader', 'stash');
    const policy = new RoutePolicy(run);
    atDoors(run, 0.95);
    policy.observe();
    expect(traderAhead(run)).toBe(true);
    // Short of the Lint it wants: keep eating past the maximum.
    expect(policy.bankWanted()).toBeGreaterThan(0);
    expect(policy.wantsToLeave(0)).toBe(false);
    run.currency = 90;
    expect(policy.bankWanted()).toBe(0);
    expect(policy.wantsToLeave(0)).toBe(true);
    const door = policy.chooseDoor(['feeding']);
    expect(run.floor!.graph.nodes[run.floor!.doors[door]!.to]!.room.kind).toBe('trader');
  });

  it('banks no longer than the Room’s food lasts', () => {
    const run = startWith('trader', 'stash');
    const policy = new RoutePolicy(run);
    atDoors(run, 0.95);
    policy.observe();
    expect(policy.wantsToLeave(0)).toBe(false);
    run.time += 60; // no growth since
    expect(policy.stalled).toBe(true);
    expect(policy.wantsToLeave(0)).toBe(true);
  });

  it('scores Doors the same way for the same seed', () => {
    const a = startWith('trader', 'stash');
    const b = startWith('trader', 'stash');
    for (const run of [a, b]) atDoors(run, 1);
    expect(new RoutePolicy(a).doorScores(['feeding'])).toEqual(new RoutePolicy(b).doorScores(['feeding']));
  });

  it('a sim Run plays the same twice for the same seed', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const sim = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/sim.ts', '--quiet', '--chars=zap', '--minutes=9', 's2', 's2'], { cwd: root, encoding: 'utf8' });
    expect(sim.error).toBeUndefined();
    // Each Floor Run's summary: its first line starts with the Character and seed, the next three are indented.
    const lines = sim.stdout.split('\n');
    const runs = lines.flatMap((l, i) => (l.startsWith('zap seed=s2 ') ? [lines.slice(i, i + 4).join('\n')] : []));
    expect(runs).toHaveLength(2);
    expect(runs[0]).toContain('route 1:feeding');
    expect(runs[1]).toBe(runs[0]);
  }, 60_000);
});
