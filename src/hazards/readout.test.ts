/**
 * Reading the fight (docs/design.md, "Reading it at a glance"): hit pips (Dashes to break, counting
 * damage already done), the "too small" mark, the weak-point arc lighting up when the Dash is lined
 * up, the hit preview, and the start Room's "same size, one Dash" Micro Roomba.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { HOUSE_FLOOR } from '../data/floor';
import { MICRO_ROOMBA, ROOMBA } from '../data/hazards';
import { HAZARD_HEALTH, HIT } from '../data/massHealth';
import { createRun } from '../game/assembly';
import type { Run, RunConfig } from '../game/run';
import { bunnyHitShare, hazardFloorFree, hitBunny } from './common';
import { dashesToBreak, massSize } from './health';
import type { Hazard } from './index';
import { dashLength, dashLinedUp, hazardDashes, hitPreview, nearestThreat } from './readout';

const DT = 1 / 60;
const { normal: T1, elite: T2, boss: T3 } = HAZARD_HEALTH.toughness;
const { normal: N1, elite: N2, boss: N3 } = HAZARD_HEALTH.maxHits;
/** The Roomba's mass size: a ball with its (flat) body's mass. */
const ROOMBA_MASS = massSize(ROOMBA.size, ROOMBA.health!.bulk);
const make = (over: Partial<RunConfig> = {}, hazards = false): Run =>
  createRun(new EventBus(), { seed: 'readout', characterId: 'lint', ...over }, { hazards, pickups: false, abilities: false });

/** Spawns `defId` facing +Z (yaw 0) on open floor in the current Room, the Bunny (radius `r`) `gap` radii from its edge on `side` (−Z rear, +Z front). */
function setUp(run: Run, defId: string, r: number, side: 'rear' | 'front', gap = 0.95): Hazard & { yaw: number } {
  run.bunny.setRadius(r);
  const h = run.hazards.spawn(defId, 0, 0) as Hazard & { yaw: number };
  const reach = h.shape.kind === 'circle' ? h.shape.radius : h.shape.halfD;
  const bd = run.house.bounds;
  const need = reach + r * 8;
  let spot: { x: number; z: number } | null = null;
  for (let x = bd.minX + need; x < bd.maxX - need && !spot; x += 10) {
    for (let z = bd.minZ + need; z < bd.maxZ - need && !spot; z += 10) if (hazardFloorFree(run.house, x, z, need, 500)) spot = { x, z };
  }
  if (!spot) throw new Error('no open floor');
  h.x = spot.x;
  h.z = spot.z;
  h.yaw = 0;
  const d = (reach + r) * gap;
  run.bunny.teleport(spot.x, side === 'rear' ? spot.z - d : spot.z + d);
  // Facing the Hazard.
  run.bunny.heading = side === 'rear' ? 0 : Math.PI;
  run.debris.clear();
  return h;
}

/** Starts a Dash this tick (as the movement System does) and resolves Hazard contact. */
function dashInto(run: Run): void {
  const b = run.bunny;
  b.invulnerable = 0;
  b.dashTime = 0.2;
  b.dashCount++;
  run.hazards.update(DT, run);
}

describe('Dashes to break (hit pips)', () => {
  it('same size takes one Dash for an ordinary Hazard, two for an Elite, four for a boss', () => {
    expect(dashesToBreak(1, 1, T1, N1)).toBe(1);
    expect(dashesToBreak(1, 1, T2, N2)).toBe(2);
    expect(dashesToBreak(1, 1, T3, N3)).toBe(4);
    // In any unit: a Roomba against a Bunny with its mass (a ball about 13 cm in radius, the puck being flat).
    expect(dashesToBreak(ROOMBA_MASS, ROOMBA_MASS, T1, N1)).toBe(1);
  });

  it('at 80 % of an ordinary Hazard\'s size takes 2 Dashes, at 60 % about 5', () => {
    expect(dashesToBreak(0.8, 1, T1, N1)).toBe(2);
    expect(dashesToBreak(0.6, 1, T1, N1)).toBe(5);
    // Twice the Bunny's mass, twice the Dashes.
    expect(dashesToBreak(1, Math.cbrt(2), T1, N1)).toBe(2);
  });

  it('is "too small" (null) until a third of the size for an ordinary Hazard or an Elite, about 84 % for the boss', () => {
    for (const [t, n, at] of [[T1, N1, 1 / 3], [T2, N2, 1 / 3], [T3, N3, 0.836]] as const) {
      expect(dashesToBreak(at - 0.01, 1, t, n)).toBeNull();
      expect(dashesToBreak(at + 0.001, 1, t, n)).toBe(n);
    }
  });

  it('ticks down as the Bunny grows and as the Hazard takes damage', () => {
    const sizes = [0.6, 0.7, 0.8, 1];
    const pips = sizes.map((r) => dashesToBreak(r, 1, T1, N1)!);
    expect(pips).toEqual([5, 3, 2, 1]);
    // Counting damage already done: one Dash at 80 % leaves one more.
    expect(dashesToBreak(0.8, 1, T1, N1, 0.8 ** 3)).toBe(1);
    // Damage sticks, so a Bunny that shrank below the cut-off is still too small, damaged or not.
    expect(dashesToBreak(0.3, 1, T1, N1, 0.9)).toBeNull();
  });

  it('a live Roomba\'s pips count the Dashes that landed', () => {
    const run = make();
    const r = ROOMBA_MASS * 0.8;
    const h = setUp(run, 'roomba', r, 'rear');
    expect(hazardDashes(run, h)).toBe(2);
    dashInto(run);
    expect(h.health!.damage).toBeCloseTo(r ** 3);
    expect(hazardDashes(run, h)).toBe(1);
    run.bunny.setRadius(ROOMBA_MASS * 0.3);
    expect(hazardDashes(run, h)).toBeNull();
  });
});

describe('a living Hazard always shows a Dash', () => {
  it('rounds a tiny remaining health up to one Dash, never zero', () => {
    const max = ROOMBA.size ** 3 * T1;
    const big = ROOMBA.size * 3;
    // A sliver of health left: the old rounding (ceil minus an epsilon) read this as 0 Dashes.
    expect(dashesToBreak(big, ROOMBA.size, T1, N1, max - 1e-12)).toBe(1);
    expect(dashesToBreak(big, ROOMBA.size, T1, N1, 0)).toBe(1);
    // Broken (no health left): zero.
    expect(dashesToBreak(big, ROOMBA.size, T1, N1, max)).toBe(0);
  });
});

describe('the weak-point arc', () => {
  it('lights up when the Dash would land on the weak point, not on the dangerous side or facing away', () => {
    const run = make();
    const r = ROOMBA.size * 0.8;
    const h = setUp(run, 'roomba', r, 'rear', 1.5);
    expect(h.weakArcs?.length).toBeGreaterThan(0);
    expect(dashLinedUp(run, h)).toBe(true);
    // Facing away from it.
    run.bunny.heading = Math.PI;
    expect(dashLinedUp(run, h)).toBe(false);
    // On its front, facing it: the bumper.
    const run2 = make();
    const front = setUp(run2, 'roomba', r, 'front', 1.5);
    expect(dashLinedUp(run2, front)).toBe(false);
    // Stunned: its whole body is a weak point.
    run2.hazards.status.stun(front, 2, 'spiky');
    expect(dashLinedUp(run2, front)).toBe(true);
  });

  it('needs the Hazard within reach of a Dash', () => {
    const run = make();
    const r = ROOMBA.size * 0.8;
    const h = setUp(run, 'roomba', r, 'rear');
    const far = (h.shape.kind === 'circle' ? h.shape.radius : 0) + r + dashLength(run.bunny) * 3;
    run.bunny.teleport(h.x, h.z - far);
    expect(dashLinedUp(run, h)).toBe(false);
  });

  it('uses the Dash direction while dashing', () => {
    const run = make();
    const h = setUp(run, 'roomba', ROOMBA.size * 0.8, 'rear', 1.5);
    run.bunny.dashTime = 0.1;
    run.bunny.dashDirX = 1;
    run.bunny.dashDirZ = 0;
    expect(dashLinedUp(run, h)).toBe(false);
    run.bunny.dashDirX = 0;
    run.bunny.dashDirZ = 1;
    expect(dashLinedUp(run, h)).toBe(true);
  });
});

describe('the hit preview', () => {
  it('shows where a hit from the nearest Hazard would leave the Bunny, as the hit itself does', () => {
    const run = make();
    const h = setUp(run, 'roomba', ROOMBA.size * 0.8, 'front', 2);
    expect(nearestThreat(run)).toBe(h);
    const p = hitPreview(run)!;
    expect(p.hazard).toBe(h);
    expect(p.share).toBeCloseTo(bunnyHitShare(run.bunny, h.size));
    expect(p.lethal).toBe(false);
    expect(hitBunny(run, h.x, h.z, { size: h.size, damage: 1, source: 'test', knockbackCm: 0, knockbackRadii: 0 })).toBe(true);
    expect(run.bunny.realRadius).toBeCloseTo(p.realRadius);
  });

  it('includes hit resistance (a Character or Difficulty with fewer hearts sheds more)', () => {
    const casual = make({ difficulty: 'casual' });
    const hard = make({ difficulty: 'hardcore' });
    const a = setUp(casual, 'roomba', ROOMBA.size * 0.8, 'front', 2);
    const b = setUp(hard, 'roomba', ROOMBA.size * 0.8, 'front', 2);
    expect(hitPreview(hard, b)!.share).toBeGreaterThan(hitPreview(casual, a)!.share);
  });

  it('marks a hit that would take the Bunny below the Core as lethal', () => {
    const run = make();
    setUp(run, 'roomba', ROOMBA.size * 0.8, 'front', 2);
    run.bunny.coreRealRadius = run.bunny.realRadius * 0.97;
    expect(hitPreview(run)!.lethal).toBe(true);
    expect(hitPreview(run)!.realRadius).toBeLessThan(run.bunny.coreRealRadius);
  });

  it('does not preview a hit from a Roomba the Bunny is behind (its weak point is safe contact)', () => {
    const run = make();
    const h = setUp(run, 'roomba', ROOMBA.size * 0.8, 'rear', 0.95);
    expect(h.inWeakPoint!(run.bunny.x, run.bunny.z)).toBe(true);
    expect(nearestThreat(run)).toBeNull();
    expect(hitPreview(run)).toBeNull();
  });

  it('skips Hazards that cannot hit now (stunned) and is empty with none near', () => {
    const run = make();
    const h = setUp(run, 'roomba', ROOMBA.size * 0.8, 'front', 2);
    run.hazards.status.stun(h, 2, 'spiky');
    expect(nearestThreat(run)).toBeNull();
    expect(hitPreview(run)).toBeNull();
  });
});

describe('the start Room teaches "same size, one Dash"', () => {
  it('its spawn table brings a Micro Roomba first', () => {
    expect(HOUSE_FLOOR.feeding.startHazards?.first).toEqual(['micro_roomba']);
    const run = make();
    expect(run.floor!.room.hazards.first).toEqual(['micro_roomba']);
    // Only the start Room: the next row's Rooms use their stage's table.
    run.enterRoom(1);
    expect(run.floor!.room.hazards.first).toBeUndefined();
  });

  it('the director spawns it at the Bunny\'s size: one pip, and one Dash into its rear breaks it', () => {
    const run = make({}, true);
    const spawned: Hazard[] = [];
    run.events.on('hazardSpawned', (e) => spawned.push(run.hazards.hazards.find((x) => x.id === e.hazardId)!));
    for (let i = 0; i < 60 * 30 && spawned.length === 0 && !run.ended; i++) run.update(DT);
    const micro = spawned[0]!;
    expect(micro.def.id).toBe('micro_roomba');
    expect(micro.size).toBeCloseTo(run.bunny.radius * MICRO_ROOMBA.sizeOfBunny, 1);
    expect(hazardDashes(run, micro)).toBe(1);

    const fresh = make();
    const h = setUp(fresh, 'micro_roomba', fresh.bunny.radius, 'rear');
    expect(h.size).toBeCloseTo(fresh.bunny.radius);
    const broken: string[] = [];
    fresh.events.on('hazardBroken', (e) => broken.push(e.defId));
    dashInto(fresh);
    expect(broken).toEqual(['micro_roomba']);
  });

  it('its hit is fair for a starting Bunny: HIT.share at equal size, well above the Core', () => {
    const run = make();
    const h = setUp(run, 'micro_roomba', run.bunny.radius, 'front', 2);
    const p = hitPreview(run, h)!;
    expect(p.share).toBeLessThanOrEqual(HIT.share * 1.3);
    expect(p.lethal).toBe(false);
  });
});
