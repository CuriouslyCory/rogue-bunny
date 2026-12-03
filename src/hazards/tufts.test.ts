/**
 * Tufts and the Core (docs/design.md, "Mass is health"): shed mass scatters as Tufts the Bunny can
 * re-absorb at any size for TUFTS.seconds (i-frames included), giving back exactly the volume shed;
 * a hit that would take the Bunny below the Room's Core ends the Run. Each Room's Core is set on entry
 * from the Door the Bunny came in by (or its size on arrival, if smaller) and fixed until the next Room.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { Rng } from '../core/rng';
import { CHARACTERS } from '../data/characters';
import { HOUSE_FLOOR } from '../data/floor';
import { AREA_BOSSES } from '../data/hazards';
import { CORE, HAZARD_HEALTH, TUFTS } from '../data/massHealth';
import { TUNING } from '../data/tuning';
import type { Debris } from '../entities/debris';
import { createRun } from '../game/assembly';
import type { Run, RunConfig } from '../game/run';
import { canAbsorbDebris } from '../systems/absorb';
import { isFloorFree, roomReach } from '../systems/spawner';
import { floorPaths } from '../world/floorGraph';
import { coreRadius, dashHit, dashReachRadius, roomCore } from './health';

const DT = 1 / 60;
const make = (over: Partial<RunConfig> = {}): Run => createRun(new EventBus(), { seed: 'tufts', characterId: 'lint', ...over }, { hazards: false, pickups: false, abilities: false });

/** A spot in the current Room with `size` of clear floor round it. */
function openSpot(run: Run, size: number): [number, number] {
  for (const room of run.house.rooms) {
    const { minX, maxX, minZ, maxZ } = room.rect;
    for (let x = minX + size; x <= maxX - size; x += 10) {
      for (let z = minZ + size; z <= maxZ - size; z += 10) if (isFloorFree(run.house, x, z, size)) return [x, z];
    }
  }
  throw new Error('no open floor');
}

/** Lands a hit shedding `share` of the volume and returns the volume it took off. */
function hit(run: Run, share: number): number {
  const before = run.bunny.radius ** 3;
  expect(run.bunny.damage(share, 'test')).toBe(true);
  return before - run.bunny.radius ** 3;
}

/** Meets the current Room's goal, sizes the Bunny to `realRadius` (default: 1.1 × the Doors' minimum), opens the doorway and goes through the Door to `to`. */
function passTo(run: Run, to: number, realRadius?: number): void {
  const f = run.floor!;
  const b = run.bunny;
  f.goalProgress = f.goalTarget;
  b.setRadius((realRadius ?? f.window.min * 1.1) / b.unit);
  run.openDoor();
  expect(run.passDoor(f.doors.findIndex((d) => d.to === to))).toBe(true);
  expect(f.roomIndex).toBe(to);
}

/** Walks the Floor from the start Room to Room `target`, through Doors at 1.1 × their minimum. */
function walkTo(run: Run, target: number): void {
  const path = floorPaths(run.floor!.graph).find((p) => p.includes(target))!;
  for (const to of path.slice(1, path.indexOf(target) + 1)) passTo(run, to);
}

const tuftVolume = (tufts: readonly Debris[]) => tufts.reduce((v, d) => v + d.tuft!.volume, 0);

/** Absorbs every live Tuft through the absorb System (the Bunny moved onto each in turn). */
function collectTufts(run: Run): number {
  const tufts = [...run.tufts.live];
  for (const d of tufts) {
    run.bunny.teleport(d.x, d.z);
    run.update(DT);
  }
  return tufts.filter((d) => !d.alive).length;
}

describe('Tufts', () => {
  it('a hit scatters its shed volume as Tufts that can be absorbed at any size', () => {
    const run = make();
    run.bunny.setRadius(5);
    run.debris.clear();
    const shed = hit(run, 0.2);
    const tufts = run.tufts.live;
    expect(tufts.length).toBeGreaterThan(0);
    expect(tufts.length).toBeLessThanOrEqual(TUFTS.pieces);
    expect(tuftVolume(tufts)).toBeCloseTo(shed, 9);
    for (const d of tufts) {
      expect(d.anySize).toBe(true);
      expect(d.alive).toBe(true);
    }
    // Any size: even a Bunny far too small for the Debris it looks like can take one.
    run.bunny.setRadius(0.7);
    for (const d of tufts) expect(canAbsorbDebris(run.bunny, d)).toBe(true);
  });

  it('Tufts disappear TUFTS.seconds after the hit', () => {
    const run = make();
    run.bunny.setRadius(5);
    run.debris.clear();
    // Out from under the start Room's couch: open floor wide enough for the ring the Tufts land in.
    run.bunny.teleport(...openSpot(run, run.bunny.radius * TUFTS.ringOuter * 2.2));
    hit(run, 0.12);
    const tufts = [...run.tufts.live];
    expect(tufts.length).toBeGreaterThan(0);
    // The Bunny stands still, clear of the ring they land in.
    const steps = Math.floor((TUFTS.seconds - 0.1) / DT);
    for (let i = 0; i < steps; i++) run.update(DT);
    expect(tufts.every((d) => d.alive)).toBe(true);
    for (let i = 0; i < Math.ceil(0.2 / DT); i++) run.update(DT);
    expect(tufts.some((d) => d.alive)).toBe(false);
    expect(run.tufts.live).toHaveLength(0);
    // Gone from the field too, not only from the list.
    let left = 0;
    run.debris.forEach((d) => d.tuft && left++);
    expect(left).toBe(0);
  });

  it('can be re-absorbed during the i-frames after the hit', () => {
    const run = make();
    run.bunny.setRadius(5);
    run.debris.clear();
    hit(run, 0.12);
    const b = run.bunny;
    expect(b.invulnerable).toBeGreaterThan(0);
    const tufts = [...run.tufts.live];
    const d = tufts[0]!;
    const v0 = b.radius ** 3;
    b.teleport(d.x, d.z);
    run.update(DT);
    expect(b.invulnerable).toBeGreaterThan(0);
    expect(d.alive).toBe(false);
    // It (and any neighbour it overlapped) gave back its volume.
    expect(b.radius ** 3 - v0).toBeCloseTo(tuftVolume(tufts.filter((t) => !t.alive)), 9);
  });

  it('give back exactly the volume shed, even with a growth multiplier active', () => {
    const run = make();
    const b = run.bunny;
    b.setRadius(5);
    run.debris.clear();
    b.stats.add({ stat: 'growthMultiplier', op: 'mul', value: 3, source: 'test' });
    const v0 = b.radius ** 3;
    hit(run, 0.25);
    const n = run.tufts.live.length;
    expect(collectTufts(run)).toBe(n);
    expect(b.radius ** 3).toBeCloseTo(v0, 9);
  });

  it('still land, with all the shed volume, when the Debris field is at its cap', () => {
    const run = make();
    run.bunny.setRadius(5);
    const rng = new Rng('fill');
    const { bounds } = run.house;
    while (!run.debris.full) run.debris.spawn(0, rng.range(bounds.minX, bounds.maxX), rng.range(bounds.minZ, bounds.maxZ), rng);
    expect(run.debris.spawn(0, 0, 0, rng)).toBeNull();
    const shed: number[] = [];
    run.events.on('bunnyShed', (e) => shed.push(e.pieces));
    const lost = hit(run, 0.2);
    expect(run.tufts.live.length).toBeGreaterThan(0);
    expect(tuftVolume(run.tufts.live)).toBeCloseTo(lost, 9);
    expect(shed).toEqual([run.tufts.live.length]);
  });

  it('are not counted as Debris absorbed or toward the Room goal', () => {
    const run = make();
    run.bunny.setRadius(5);
    run.debris.clear();
    const absorbed = run.debrisAbsorbed;
    const progress = run.floor!.goalProgress;
    hit(run, 0.2);
    collectTufts(run);
    expect(run.debrisAbsorbed).toBe(absorbed);
    expect(run.floor!.goalProgress).toBe(progress);
  });
});

describe('the Core', () => {
  it('in the start Room is CORE.share × the starting radius, never below the smallest radius', () => {
    for (const c of CHARACTERS) {
      const run = make({ characterId: c.id });
      const start = c.stats.startRadius ?? 1;
      expect(run.bunny.coreRealRadius).toBeCloseTo(Math.max(CORE.share * start, TUNING.minRadius), 9);
    }
    expect(coreRadius(2)).toBeCloseTo(1.2);
    expect(coreRadius(0.5)).toBe(TUNING.minRadius);
  });

  it('a hit that would take the Bunny below it ends the Run; one that leaves it above does not', () => {
    const run = make();
    const b = run.bunny;
    const ends: string[] = [];
    run.events.on('runEnded', (e) => ends.push(e.reason));
    // Just above the Core: a 10 % hit leaves it above, a bigger one would take it below.
    b.setRadius((b.coreRealRadius * 1.1) / b.unit);
    expect(b.damage(0.1, 'test')).toBe(true);
    expect(b.alive).toBe(true);
    expect(b.realRadius).toBeGreaterThan(b.coreRealRadius);
    b.invulnerable = 0;
    expect(b.wouldDie(0.3)).toBe(true);
    expect(b.damage(0.3, 'test')).toBe(true);
    expect(b.alive).toBe(false);
    run.update(DT);
    expect(ends).toEqual(['died']);
  });

  it('a Run off the Floor keeps the fixed Core', () => {
    const run = createRun(new EventBus(), { seed: 'tufts', characterId: 'lint', area: 'neighborhood' }, { hazards: false, pickups: false, abilities: false });
    expect(run.floor).toBeNull();
    expect(run.bunny.coreRealRadius).toBe(CORE.offFloorRadius);
  });

  it('is set on entering a Room from the minimum of the Door the Bunny came in by', () => {
    const run = make();
    const f = run.floor!;
    const first = f.doors[0]!;
    // Bigger than the Door's maximum: the surplus is compacted, and the Core still comes from the minimum.
    passTo(run, first.to, first.window.max * 1.3);
    expect(f.entryMin).toBe(first.window.min);
    expect(run.bunny.coreRealRadius).toBeCloseTo(CORE.share * first.window.min, 9);
    expect(run.bunny.coreRealRadius).toBe(roomCore(first.window.min, run.bunny.realRadius, run.bunny.unit));
    // Row by row it rises with the Doors' minimum.
    const next = f.doors[0]!;
    passTo(run, next.to);
    expect(next.window.min).toBeGreaterThan(first.window.min);
    expect(run.bunny.coreRealRadius).toBeCloseTo(CORE.share * next.window.min, 9);
  });

  it('is CORE.share × the Bunny\'s size on arrival when it came in below the Door\'s minimum, so entering never kills', () => {
    const run = make();
    const f = run.floor!;
    f.goalProgress = f.goalTarget;
    run.bunny.setRadius((f.window.min * 1.1) / run.bunny.unit);
    run.openDoor();
    // A hit after the doorway opened left the Bunny below the minimum; the open doorway still takes it.
    const small = f.window.min * 0.7;
    run.bunny.setRadius(small / run.bunny.unit);
    const to = f.doors[0]!.to;
    expect(run.passDoor(0)).toBe(true);
    expect(f.roomIndex).toBe(to);
    expect(run.bunny.coreRealRadius).toBeCloseTo(CORE.share * small, 9);
    expect(run.bunny.realRadius).toBeGreaterThan(run.bunny.coreRealRadius);
    for (let i = 0; i < 30; i++) run.update(DT);
    expect(run.bunny.alive).toBe(true);
    expect(run.ended).toBe(false);
  });

  it('stays fixed within a Room, whatever the Bunny\'s size does', () => {
    const run = make();
    passTo(run, run.floor!.doors[0]!.to);
    const b = run.bunny;
    const core = b.coreRealRadius;
    b.setRadius((core * 4) / b.unit);
    for (let i = 0; i < 10; i++) run.update(DT);
    expect(b.coreRealRadius).toBe(core);
    hit(run, 0.3);
    b.setRadius((core * 1.05) / b.unit);
    for (let i = 0; i < 10; i++) run.update(DT);
    expect(b.coreRealRadius).toBe(core);
  });

  it('Second Wind leaves the Bunny at the current Room\'s Core', () => {
    const run = make({ perks: ['second_wind'] });
    passTo(run, run.floor!.doors[0]!.to);
    const b = run.bunny;
    const core = b.coreRealRadius;
    expect(core).toBeCloseTo(CORE.share * run.floor!.entryMin, 9);
    b.setRadius((core * 1.05) / b.unit);
    b.invulnerable = 0;
    expect(b.wouldDie(0.3)).toBe(true);
    expect(b.damage(0.3, 'test')).toBe(true);
    expect(b.alive).toBe(true);
    expect(b.realRadius).toBeCloseTo(core, 9);
  });

  it('a resumed Run keeps the Room\'s Core exactly, even one set from the size on arrival', () => {
    const run = make();
    const f = run.floor!;
    f.goalProgress = f.goalTarget;
    run.bunny.setRadius((f.window.min * 1.1) / run.bunny.unit);
    run.openDoor();
    run.bunny.setRadius((f.window.min * 0.83) / run.bunny.unit);
    expect(run.passDoor(0)).toBe(true);
    run.bunny.setRadius(run.bunny.radius * 1.7);
    const core = run.bunny.coreRealRadius;
    const s = run.toSnapshot();
    expect(s.floor?.core).toBe(core);
    const back = make({ resume: s });
    expect(back.bunny.coreRealRadius).toBe(core);
    expect(back.toSnapshot().floor?.core).toBe(core);
  });

  it('leaving the Floor for a later Area (debug start, cheats) goes back to the fixed Core', () => {
    const run = make();
    passTo(run, run.floor!.doors[0]!.to);
    expect(run.bunny.coreRealRadius).not.toBe(CORE.offFloorRadius);
    run.enterArea('neighborhood');
    expect(run.floor).toBeNull();
    expect(run.bunny.coreRealRadius).toBe(CORE.offFloorRadius);

    const jumped = make();
    passTo(jumped, jumped.floor!.doors[0]!.to);
    jumped.jumpToArea('city', 1);
    expect(jumped.floor).toBeNull();
    expect(jumped.bunny.coreRealRadius).toBe(CORE.offFloorRadius);
  });

  it('the Lint Trader\'s Room is stocked so a Bunny sold down to its Core can grow back to the Doors\' minimum', () => {
    for (const seed of ['tufts', 'trader-a', 'trader-b']) {
      const run = make({ seed });
      const target = run.floor!.graph.nodes.find((n) => n.room.kind === 'trader')!.index;
      walkTo(run, target);
      const f = run.floor!;
      expect(f.room.kind).toBe('trader');
      const core = run.bunny.coreRealRadius;
      expect(core).toBeCloseTo(CORE.share * f.entryMin, 9);
      expect(roomReach(run, core)).toBeGreaterThanOrEqual(f.window.min);
      // From the stocking alone (the Room's scatter aside).
      run.debris.clear();
      run.spawner.stockRoom(run);
      expect(roomReach(run, core)).toBeGreaterThanOrEqual(f.window.min);
    }
  });

  it('the Boss Room\'s Core is CORE.share × its Doors\' minimum, and it is stocked so a Bunny at the Core can grow back to hurting the boss', () => {
    const boss = AREA_BOSSES.house;
    const need = dashReachRadius(boss.size, HAZARD_HEALTH.toughness.boss, HAZARD_HEALTH.maxHits.boss);
    expect(dashHit(need * 0.99, boss.size, HAZARD_HEALTH.toughness.boss, HAZARD_HEALTH.maxHits.boss).tooSmall).toBe(true);
    expect(dashHit(need * 1.01, boss.size, HAZARD_HEALTH.toughness.boss, HAZARD_HEALTH.maxHits.boss).tooSmall).toBe(false);
    expect(HOUSE_FLOOR.boss.debris.reach!.to).toBeGreaterThan(need);
    const run = make();
    walkTo(run, run.floor!.roomCount - 1);
    expect(run.floor!.isBossRoom).toBe(true);
    const core = run.bunny.coreRealRadius;
    expect(core).toBeCloseTo(CORE.share * HOUSE_FLOOR.growth.bossMin, 9);
    expect(roomReach(run, core)).toBeGreaterThanOrEqual(need);
    // From the stocking alone (the House's scatter aside).
    run.debris.clear();
    run.spawner.stockRoom(run);
    expect(roomReach(run, core)).toBeGreaterThanOrEqual(need);
  });
});
