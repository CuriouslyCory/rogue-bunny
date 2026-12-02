import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { rect } from '../core/math';
import { TUNING } from '../data/tuning';
import { createRun } from '../game/assembly';
import { Run } from '../game/run';
import type { Debris } from '../entities/debris';
import { canAbsorbDebris } from './absorb';
import { PocketSystem } from './pocket';
import { NO_MAIN_FLOOR, mainFloor } from './spawner';
import type { HouseLayout, Obstacle } from '../world/types';

const DT = 1 / 60;

/**
 * A 600 × 600 cm Room with a pocket in it: a 160 × 160 cm chamber (x 200–360, z 200–360) behind
 * 30 cm thick furniture, open through a 46 cm mouth on its +z side (x 257–303). A 20 cm Bunny rolls
 * through the mouth; at 40 cm it is too big even for the gap squeeze (about 1.4 × its radius).
 */
function pocketRoom(run: Run): HouseLayout {
  const box = (id: string, a: number, b: number, c: number, d: number): Obstacle => ({ id, kind: 'furniture', rect: rect(a, b, c, d), height: 80, clearance: 0 });
  const bounds = rect(0, 0, 600, 600);
  return {
    ...run.house,
    bounds,
    rooms: [{ ...run.house.rooms[0]!, rect: bounds }],
    doorways: [],
    walls: [],
    furniture: [],
    rugs: [],
    debrisPlacements: [],
    obstacles: [box('left', 170, 200, 200, 360), box('right', 360, 200, 390, 360), box('back', 170, 170, 390, 200), box('frontL', 170, 360, 257, 390), box('frontR', 303, 360, 390, 390)],
  };
}

/** A Floor Run in its start Room, swapped for the pocket Room with nothing else in it. */
function pocketRun(): Run {
  const run = new Run(new EventBus(), { seed: 'pocket', characterId: 'lint' });
  run.house = pocketRoom(run);
  run.debris.clear();
  run.hazards.clear();
  return run;
}

/** Steps the Run with the stick held towards (tx, tz) (none: still), with no Debris to get in the way. */
function step(run: Run, seconds: number, to?: { x: number; z: number }): void {
  const b = run.bunny;
  run.input = {
    sample: () => {
      if (!to) return { moveX: 0, moveZ: 0, dash: false };
      const l = Math.hypot(to.x - b.x, to.z - b.z) || 1;
      return { moveX: (to.x - b.x) / l, moveZ: (to.z - b.z) / l, dash: false };
    },
  };
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    run.debris.clear();
    run.update(DT);
  }
}

/** Grows the Bunny from its radius to `to` in 0.5 cm steps, a few ticks each, holding still. */
function growTo(run: Run, to: number): void {
  const b = run.bunny;
  while (b.radius < to) {
    b.setRadius(Math.min(to, b.radius + 0.5));
    step(run, 3 * DT);
  }
}

describe('the squeeze rule for pockets', () => {
  it('lets a Bunny that grew inside a pocket drive out, slowed and at a held radius until it is out', () => {
    const run = pocketRun();
    const b = run.bunny;
    b.setRadius(20);
    b.teleport(280, 280);
    step(run, 0.1);
    expect(b.pocketRadius).toBeNull();
    const speed = b.stats.get('speed');
    growTo(run, 40);
    // Cut off: it collides with furniture at the last radius that reached the main floor.
    expect(b.radius).toBe(40);
    expect(b.pocketRadius).not.toBeNull();
    expect(b.pocketRadius!).toBeGreaterThanOrEqual(20);
    expect(b.pocketRadius!).toBeLessThan(46 / 1.4);
    expect(b.staticRadius).toBe(b.pocketRadius);
    expect(b.stats.get('speed')).toBeCloseTo(speed * TUNING.pocket.speed);
    // Out through the mouth and on to open floor.
    step(run, 3, { x: 280, z: 380 });
    step(run, 4, { x: 280, z: 520 });
    expect(b.z).toBeGreaterThan(430);
    expect(b.pocketRadius).toBeNull();
    expect(b.staticRadius).toBe(40);
    expect(b.stats.get('speed')).toBeCloseTo(speed);
  });

  it('would leave the Bunny stuck without it (the gap squeeze alone does not pass the mouth)', () => {
    const run = pocketRun();
    const b = run.bunny;
    b.setRadius(40);
    b.teleport(280, 280);
    // Held at the full radius every tick: the rule never takes hold.
    for (let i = 0; i < 7 * 60; i++) {
      run.input = { sample: () => ({ moveX: (280 - b.x) / 100, moveZ: 1, dash: false }) };
      run.debris.clear();
      run.update(DT);
      b.pocketRadius = null;
    }
    expect(b.z).toBeLessThan(360);
  });

  it('leaves a Bunny growing on open floor alone', () => {
    const run = pocketRun();
    const b = run.bunny;
    b.setRadius(5);
    b.teleport(100, 500);
    const speed = b.stats.get('speed');
    while (b.radius < 60) {
      b.setRadius(b.radius + 0.5);
      step(run, 2 * DT);
      expect(b.pocketRadius).toBeNull();
    }
    // Pressed into the pocket's outside corner, still on the main floor.
    step(run, 2, { x: 0, z: 600 });
    step(run, 1, { x: 170, z: 390 });
    expect(b.pocketRadius).toBeNull();
    expect(b.stats.get('speed')).toBe(speed);
  });

  it('keeps the Doors on the real radius: a cut-off Bunny compacts its surplus above the Door\'s maximum as usual', () => {
    const run = pocketRun();
    const f = run.floor!;
    const last = f.doors.length - 1;
    const max = f.doors[last]!.window.max;
    const b = run.bunny;
    b.setRadius(20);
    b.teleport(280, 280);
    step(run, 0.1);
    growTo(run, 40);
    expect(max).toBeLessThan(40);
    expect(b.pocketRadius).not.toBeNull();
    f.goalProgress = f.goalTarget;
    step(run, DT);
    expect(f.doorOpen).toBe(true);
    const passed: Array<{ surplus: number }> = [];
    run.events.on('doorPassed', (e) => passed.push(e));
    expect(run.passDoor(last)).toBe(true);
    expect(passed[0]!.surplus).toBeCloseTo(40 ** 3 - max ** 3);
    expect(b.radius).toBeCloseTo(max);
    // The next Room starts over at the real radius.
    expect(b.pocketRadius).toBeNull();
  });

  it('keeps a held Bunny held once it is too big to fit on any floor (no main floor is not a way out)', () => {
    const run = pocketRun();
    const b = run.bunny;
    b.setRadius(20);
    b.teleport(280, 280);
    step(run, 0.1);
    growTo(run, 40);
    const held = b.pocketRadius;
    expect(held).not.toBeNull();
    // At 400 cm a disc of r × passShare fits nowhere in the Room.
    expect(mainFloor(run.house, 400 * TUNING.pocket.passShare, 400)).toBe(NO_MAIN_FLOOR);
    b.setRadius(400);
    step(run, TUNING.pocket.recheck * 3);
    expect(b.pocketRadius).toBe(held);
  });

  it('holds the radius again after Save & quit, so a Bunny that grew big in a pocket still gets out', () => {
    const run = pocketRun();
    const b = run.bunny;
    b.setRadius(20);
    b.teleport(280, 280);
    step(run, 0.1);
    growTo(run, 80);
    const held = b.pocketRadius!;
    expect(held).toBeLessThan(46 / 1.4);
    const saved = run.toSnapshot();
    expect(saved.bunny.pocketRadius).toBeCloseTo(held);
    const back = createRun(new EventBus(), { seed: saved.seed, characterId: saved.characterId, resume: saved }, { hazards: false, pickups: false, abilities: false });
    back.house = pocketRoom(back);
    back.debris.clear();
    const bb = back.bunny;
    bb.x = bb.prevX = 280;
    bb.z = bb.prevZ = 280;
    expect(bb.radius).toBeCloseTo(80);
    expect(bb.pocketRadius).toBeCloseTo(held);
    // The pocket System's first look at the (new) layout keeps the restored hold.
    step(back, 0.1);
    expect(bb.pocketRadius).toBeCloseTo(held);
    step(back, 3, { x: 280, z: 380 });
    step(back, 4, { x: 280, z: 520 });
    expect(bb.z).toBeGreaterThan(430);
    expect(bb.pocketRadius).toBeNull();
  });
});

/**
 * The pocket Room with its front wall gone (a 160 cm mouth, x 200–360 at z 360) and a Debris disc
 * too big to absorb or push (`size` 70, colliding at 59.5) across it, like a waste bin across the
 * corner between two counters: a 25 cm Bunny inside cannot pass it on either side.
 */
function debrisPocketRun(): { run: Run; bin: Debris } {
  const run = pocketRun();
  run.house = { ...run.house, obstacles: run.house.obstacles.filter((o) => !o.id.startsWith('front')) };
  const bin = run.debris.spawn(openType(run), 280, 380, run.rng.fork('bin'), { size: 70 })!;
  return { run, bin };
}

/** A Debris type with no Tier lock. */
function openType(run: Run): number {
  return run.debris.types.findIndex((t) => !t.lockedUntilTier);
}

/** Steps the Run with the stick held towards `to`, removing every Debris but `keep` each tick. */
function stepWith(run: Run, keep: Debris | readonly Debris[], seconds: number, to: { x: number; z: number }, every?: () => void): void {
  const b = run.bunny;
  run.input = {
    sample: () => {
      const l = Math.hypot(to.x - b.x, to.z - b.z) || 1;
      return { moveX: (to.x - b.x) / l, moveZ: (to.z - b.z) / l, dash: false };
    },
  };
  const others: Debris[] = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    others.length = 0;
    run.debris.forEach((d) => {
      if (Array.isArray(keep) ? !keep.includes(d) : d !== keep) others.push(d);
    });
    for (const d of others) run.debris.remove(d);
    run.update(DT);
    every?.();
  }
}

describe('the squeeze rule for pockets: Debris closing a pocket', () => {
  it('lets a Bunny cut off by Debris it can neither absorb nor push shove it aside and get out', () => {
    const { run, bin } = debrisPocketRun();
    const b = run.bunny;
    b.setRadius(25);
    b.teleport(280, 270);
    expect(canAbsorbDebris(b, bin)).toBe(false);
    expect(bin.size).toBeGreaterThan(b.radius * TUNING.push.ratio);
    stepWith(run, bin, 0.5, { x: 280, z: 520 });
    expect(b.shoveDebris).toBe(true);
    // Straight out through the mouth, shoving the bin ahead until there is room to pass it: the
    // Bunny is no longer cut off, so it stops shoving (the bin is too big to push again).
    stepWith(run, bin, 3, { x: 280, z: 560 });
    expect(b.z).toBeGreaterThan(355);
    expect(bin.z).toBeGreaterThan(430);
    expect(b.shoveDebris).toBe(false);
    const parked = { x: bin.x, z: bin.z };
    // Round it and out on to the main floor.
    stepWith(run, bin, 3, { x: 60, z: 480 });
    expect(b.x).toBeLessThan(120);
    expect(b.z).toBeGreaterThan(400);
    expect(b.shoveDebris).toBe(false);
    expect(b.pocketRadius).toBeNull();
    expect({ x: bin.x, z: bin.z }).toEqual(parked);
  });

  it('counts a Bunny standing inside the Debris\' blocked disc (no free start cell) as cut off', () => {
    const { run, bin } = debrisPocketRun();
    const b = run.bunny;
    b.setRadius(25);
    // Inside the pocket, its centre well within the bin's blocked disc (0.85 × 70 + 25 = 84.5 from the
    // bin's centre): every main-floor cell under it is marked blocked, so the flood has no free start.
    b.teleport(bin.x, bin.z - 50);
    const sys = run.getSystem<PocketSystem>('pocket')!;
    const reaches = (sys as unknown as { reachesPastDebris(r: Run, radius: number): boolean }).reachesPastDebris.bind(sys);
    expect(reaches(run, b.radius)).toBe(false);
  });

  it('drops shove permission the moment a held radius takes over', () => {
    const { run } = debrisPocketRun();
    const b = run.bunny;
    b.setRadius(25);
    b.shoveDebris = true;
    const sys = run.getSystem<PocketSystem>('pocket')!;
    (sys as unknown as { hold(r: Run, radius: number): void }).hold(run, 20);
    expect(b.pocketRadius).toBe(20);
    expect(b.shoveDebris).toBe(false);
  });

  it('would leave the Bunny stuck without it', () => {
    const { run, bin } = debrisPocketRun();
    const b = run.bunny;
    b.setRadius(25);
    b.teleport(280, 270);
    // Never let the pocket System see it pressing into the bin: the rule never takes hold.
    const blind = () => (b.debrisBlocked = b.shoveDebris = false);
    stepWith(run, bin, 3, { x: 280, z: 560 }, blind);
    stepWith(run, bin, 3, { x: 60, z: 480 }, blind);
    expect(b.z).toBeLessThan(360);
    expect([bin.x, bin.z]).toEqual([280, 380]);
  });

  it('leaves Debris too big to push alone on open floor', () => {
    const run = pocketRun();
    const b = run.bunny;
    const big = run.debris.spawn(openType(run), 150, 500, run.rng.fork('big'), { size: 70 })!;
    b.setRadius(25);
    b.teleport(50, 500);
    let pressed = false;
    stepWith(run, big, 3, { x: 250, z: 500 }, () => {
      expect(b.shoveDebris).toBe(false);
      pressed ||= Math.hypot(b.x - big.x, b.z - big.z) < big.size * 0.85 + b.radius + 1;
    });
    expect(pressed).toBe(true);
    expect([big.x, big.z]).toEqual([150, 500]);
  });
});
