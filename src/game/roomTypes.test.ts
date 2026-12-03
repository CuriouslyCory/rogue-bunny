/**
 * Room types through `createRun` (Phase 1 slice 3, docs/design.md "Rooms (the House)"): each type's
 * goal opens the Doors and gives its reward (Perk drafts through `run.perkDraft`); Ambush waves are
 * timed and end when survived or broken; the Lint Trader's Room and a Stash have no goal.
 */
import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents } from '../core/events';
import { HOUSE_FLOOR, ROOM_REWARDS, type RoomKind } from '../data/floor';
import { floorPaths, generateFloorGraph } from '../world/floorGraph';
import { createRun, type GameplayRules } from './assembly';
import type { Run, RunConfig } from './run';
import type { RunSnapshot } from './snapshot';

const DT = 1 / 60;
const QUIET: GameplayRules = { hazards: false, pickups: false, abilities: false };
const WITH_HAZARDS: GameplayRules = { hazards: true, pickups: false, abilities: false };

/** Steps the Run `seconds` (stops early when `until` holds or the Run ends). */
function step(run: Run, seconds: number, until?: () => boolean): void {
  for (let i = 0; i < Math.round(seconds / DT) && !run.ended && !until?.(); i++) run.update(DT);
}

/** Records every `name` event with the Run's time. */
function record<K extends keyof GameEvents>(run: Run, name: K): Array<GameEvents[K] & { t: number }> {
  const out: Array<GameEvents[K] & { t: number }> = [];
  run.events.on(name, (e) => out.push({ ...e, t: run.time }));
  return out;
}

/** A Run whose seeded Floor has a Room of `kind`, standing in it at its row's minimum (walked to along a path of the graph with `enterRoom`). */
function inRoom(kind: RoomKind, rules: GameplayRules = QUIET, over: Partial<RunConfig> = {}): Run {
  for (let i = 0; i < 400; i++) {
    const seed = `kinds-${i}`;
    const graph = generateFloorGraph(seed);
    const path = floorPaths(graph).find((p) => p.some((n) => graph.nodes[n]!.room.kind === kind));
    if (!path) continue;
    const run = createRun(new EventBus(), { seed, characterId: 'lint', ...over }, rules);
    for (const n of path.slice(1)) {
      const node = graph.nodes[n]!;
      run.bunny.setRadius(graph.windows[node.row]!.min / run.bunny.unit);
      run.enterRoom(n);
      if (node.room.kind === kind) return run;
    }
  }
  throw new Error(`no seed with a ${kind} Room`);
}

const resume = (s: RunSnapshot, rules: GameplayRules = QUIET) => createRun(new EventBus(), { seed: s.seed, characterId: s.characterId, resume: s }, rules);

describe('Room types', () => {
  it('a Feeding Room\'s goal gives its reward once (a Perk draft), then the Doors open once the Bunny fits', () => {
    const run = createRun(new EventBus(), { seed: 'rooms', characterId: 'lint' }, QUIET);
    const f = run.floor!;
    expect(f.room.kind).toBe('feeding');
    const rewards = record(run, 'roomRewarded');
    f.goalProgress = f.goalTarget * 0.99;
    run.update(DT);
    expect(rewards).toEqual([]);
    expect(run.perkDraft.pending).toBe(0);
    f.goalProgress = f.goalTarget;
    run.update(DT);
    run.update(DT);
    expect(rewards).toMatchObject([{ room: 0, kind: 'feeding', reward: 'perk', drafts: 1 }]);
    expect(run.perkDraft.pending).toBe(1);
    expect(run.perkDraft.active).toBe(true);
    // Rewarded, but too small for the Doors.
    expect(f.doorOpen).toBe(false);
    run.bunny.setRadius(f.window.min / run.bunny.unit);
    run.update(DT);
    expect(f.doorOpen).toBe(true);
    expect(rewards).toHaveLength(1);
  });

  for (const kind of ['trader', 'stash'] as const) {
    it(`the ${kind === 'trader' ? 'Lint Trader\'s Room' : 'Stash'} has no goal: its Doors open once the Bunny fits, and it can be left`, () => {
      const run = inRoom(kind, WITH_HAZARDS);
      const f = run.floor!;
      const rewards = record(run, 'roomRewarded');
      expect(f.goalTarget).toBe(0);
      expect(f.goalMet).toBe(true);
      // Stocked like any Room: Debris to grow into the Doors' window.
      expect(run.debris.count).toBeGreaterThan(0);
      run.update(DT);
      // The reward comes on entry: the Stash's Trinket pick (1 of 3), the Trader's stall.
      expect(rewards).toMatchObject([{ kind, reward: kind === 'trader' ? 'shop' : 'trinketPick', drafts: 0, trinketPicks: kind === 'trader' ? 0 : 1 }]);
      expect(run.perkDraft.pending).toBe(0);
      expect(run.trinketPick.pending).toBe(kind === 'trader' ? 0 : 1);
      if (kind === 'stash') expect(run.trinketPick.offer.trinkets).toHaveLength(3);
      // Entered at its row's minimum: too small for its Doors (the next row's) until it grows.
      expect(f.doorOpen).toBe(false);
      step(run, 20);
      // No Hazards trickle into the Trader's Room; a Stash has its row's.
      if (kind === 'trader') expect(run.hazards.hazards).toHaveLength(0);
      run.bunny.setRadius(f.window.min / run.bunny.unit);
      run.update(DT);
      expect(f.doorOpen).toBe(true);
      const row = f.row;
      expect(run.passDoor()).toBe(true);
      expect(f.row).toBe(row + 1);
      expect(rewards).toHaveLength(1);
    });
  }

  it('an Ambush\'s three waves are timed: each survived wave ends when its time runs out, and the last one opens the Doors', () => {
    const run = inRoom('ambush', WITH_HAZARDS);
    const f = run.floor!;
    const waves = f.room.waves!;
    expect(waves).toHaveLength(3);
    // Waves only: nothing trickles in.
    expect(f.room.hazards).toBe(HOUSE_FLOOR.quietHazards);
    run.bunny.damageFilters.push(() => 0);
    const starts = record(run, 'ambushWave');
    const ends = record(run, 'ambushWaveEnded');
    const rewards = record(run, 'roomRewarded');
    const brought: number[] = [];
    run.events.on('ambushWave', () => {
      // The director brings the wave's Hazards in on the next Hazard update, and keeps them until it ends.
      run.update(DT);
      brought.push(f.ambush!.hazardIds.length);
    });
    const t0 = run.time;
    step(run, 120, () => f.goalMet);
    expect(f.goalMet).toBe(true);
    expect(starts.map((s) => s.wave)).toEqual([0, 1, 2]);
    expect(ends.map((e) => e.broken)).toEqual([false, false, false]);
    const { firstWaveSeconds, gapSeconds } = HOUSE_FLOOR.ambush;
    expect(starts[0]!.t - t0).toBeCloseTo(firstWaveSeconds, 1);
    for (let i = 0; i < 3; i++) {
      expect(ends[i]!.t - starts[i]!.t, `wave ${i + 1}`).toBeCloseTo(waves[i]!.seconds, 1);
      if (i > 0) expect(starts[i]!.t - ends[i - 1]!.t).toBeCloseTo(gapSeconds, 1);
      const want = Object.values(waves[i]!.hazards).reduce((n, c) => n + Math.max(1, Math.round(c * run.difficulty.hazardBudget)), 0);
      expect(brought[i], `wave ${i + 1} Hazards`).toBe(want);
    }
    // A survived wave's Hazards withdraw.
    run.update(DT);
    expect(run.hazards.hazards).toHaveLength(0);
    expect(f.goalProgress).toBe(3);
    // A Trinket (drawn at random, taken at once) and Lint; the Doors open once the Bunny fits.
    const lint = ROOM_REWARDS.trinketLint.currency;
    expect(lint).toBeGreaterThan(0);
    expect(rewards).toMatchObject([{ kind: 'ambush', reward: 'trinketLint', drafts: 0, currency: lint }]);
    expect(rewards[0]!.trinkets).toHaveLength(1);
    expect(run.trinkets).toEqual(rewards[0]!.trinkets);
    expect(run.perkDraft.pending).toBe(0);
    expect(run.currency).toBe(lint);
    expect(f.doorOpen).toBe(false);
    run.bunny.setRadius(f.window.min / run.bunny.unit);
    run.update(DT);
    expect(f.doorOpen).toBe(true);
  });

  it('an Ambush wave ends early once its Hazards are all broken', () => {
    const run = inRoom('ambush', WITH_HAZARDS);
    const f = run.floor!;
    run.bunny.damageFilters.push(() => 0);
    const ends = record(run, 'ambushWaveEnded');
    step(run, 30, () => f.ambush!.phase === 'wave' && f.ambush!.spawned);
    const start = run.time;
    const ids = f.ambush!.hazardIds;
    expect(ids.length).toBeGreaterThan(0);
    for (const h of run.hazards.hazards) if (ids.includes(h.id)) run.hazards.breakHazard(h);
    step(run, 0.1);
    expect(ends).toMatchObject([{ wave: 0, broken: true }]);
    expect(ends[0]!.t - start).toBeLessThan(f.room.waves![0]!.seconds);
    expect(f.goalProgress).toBe(1);
    expect(f.goalMet).toBe(false);
    expect(f.ambush).toMatchObject({ wave: 1, phase: 'wait' });
  });

  it('without a Hazard director an Ambush still runs its waves on the clock', () => {
    const run = inRoom('ambush');
    const f = run.floor!;
    const ends = record(run, 'ambushWaveEnded');
    const t0 = run.time;
    step(run, 120, () => f.goalMet);
    const { firstWaveSeconds, gapSeconds } = HOUSE_FLOOR.ambush;
    const total = firstWaveSeconds + 2 * gapSeconds + f.room.waves!.reduce((s, w) => s + w.seconds, 0);
    expect(ends.map((e) => e.broken)).toEqual([false, false, false]);
    expect(run.time - t0).toBeCloseTo(total, 0);
  });

  it('a saved Run resumes an Ambush at its first wave not yet over, and never gives a reward twice', () => {
    const run = inRoom('ambush');
    const f = run.floor!;
    step(run, 60, () => f.goalProgress >= 1);
    const back = resume(run.toSnapshot());
    expect(back.floor!.roomIndex).toBe(f.roomIndex);
    expect(back.floor!.goalProgress).toBe(1);
    expect(back.floor!.goalTarget).toBe(3);
    expect(back.floor!.ambush).toMatchObject({ wave: 1, phase: 'wait' });

    const stash = inRoom('stash');
    stash.update(DT);
    expect(stash.trinketPick.pending).toBe(1);
    const s = stash.toSnapshot();
    expect(s.floor!.rewarded).toBe(true);
    const again = resume(s);
    step(again, 1);
    expect(again.floor!.rewarded).toBe(true);
    // The pick still waits (drawn again from the resumed Run's seed); no second one is queued.
    expect(again.trinketPick.pending).toBe(1);
    expect(again.trinketPick.active).toBe(true);
  });
});
