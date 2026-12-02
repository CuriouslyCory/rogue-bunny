/**
 * Tufts and the Core (docs/design.md, "Mass is health"): shed mass scatters as Tufts the Bunny can
 * re-absorb at any size for TUFTS.seconds (i-frames included), giving back exactly the volume shed;
 * a hit that would take the Bunny below the Floor's Core ends the Run.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { CHARACTERS } from '../data/characters';
import { CORE, TUFTS } from '../data/massHealth';
import { TUNING } from '../data/tuning';
import type { Debris } from '../entities/debris';
import { createRun } from '../game/assembly';
import type { Run, RunConfig } from '../game/run';
import { canAbsorbDebris } from '../systems/absorb';
import { coreRadius } from './health';

const DT = 1 / 60;
const make = (over: Partial<RunConfig> = {}): Run => createRun(new EventBus(), { seed: 'tufts', characterId: 'lint', ...over }, { hazards: false, pickups: false, abilities: false });

/** Lands a hit shedding `share` of the volume and returns the volume it took off. */
function hit(run: Run, share: number): number {
  const before = run.bunny.radius ** 3;
  expect(run.bunny.damage(share, 'test')).toBe(true);
  return before - run.bunny.radius ** 3;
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
  it('is CORE.share × the Floor\'s starting radius, never below the smallest radius', () => {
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
});
