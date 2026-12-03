/**
 * The House's Hazards as HOMEBASE's smart-home devices (docs/design.md, "Weak points"): each has
 * health, its weak point and its dangerous side, drops scrap when Broken, and is never absorbed by
 * size. Also Elites (toughness 2) and the size costs (suction, agility).
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { NO_INPUT } from '../core/input';
import { rect } from '../core/math';
import { HOUSE_FLOOR } from '../data/floor';
import { BROOM, LINT_ROLLER, MOP, ROBOVAC_9000, ROOMBA, SPRAY_BOTTLE, UPRIGHT_VACUUM } from '../data/hazards';
import { HAZARD_HEALTH, SIZE_COSTS, WEAK_POINTS, rearArc, sideArcs, WHOLE_BODY } from '../data/massHealth';
import { createRun, getHazardDirector } from '../game/assembly';
import type { Run } from '../game/run';
import { agilityFor, maxSpeedFor, stepBunnyMovement } from '../systems/movement';
import type { Obstacle } from '../world/types';
import type { Broom } from './broom';
import { absorbRadiusFor, hazardFloorFree, suctionMassFactor } from './common';
import { dangerArcs, dashesToBreak, hazardMaxHealth, healthDashes, massSize, onWeakPoint } from './health';
import type { Hazard } from './index';
import { bodyRadius, dashLinedUp, weakPointBearing } from './readout';

const DT = 1 / 60;
/** A House Run in the Boss Room (the whole House: room to place the bigger Hazards), no director. */
const make = (seed = 'house-hazards'): Run => {
  const run = createRun(new EventBus(), { seed, characterId: 'lint' }, { hazards: false, pickups: false, abilities: false });
  run.enterRoom(run.floor!.roomCount - 1);
  return run;
};

type Placed = Hazard & { yaw: number; update(dt: number, run: Run): void };

/** An open floor spot `need` cm clear all round. */
function openSpot(run: Run, need: number): { x: number; z: number } {
  const bd = run.house.bounds;
  for (let x = bd.minX + need; x < bd.maxX - need; x += 10) {
    for (let z = bd.minZ + need; z < bd.maxZ - need; z += 10) if (hazardFloorFree(run.house, x, z, need, 500)) return { x, z };
  }
  throw new Error('no open floor');
}

/**
 * Spawns `id` on open floor, held still (its own movement and aim off, so its facing stays put),
 * with the Bunny at radius `r` touching its body `angle` radians off its facing.
 */
function place(run: Run, id: string, r: number, angle: number, hold = true): Placed {
  run.bunny.setRadius(r);
  run.debris.clear();
  const spot = openSpot(run, 100);
  const h = run.hazards.spawn(id, spot.x, spot.z) as Placed;
  if (hold) h.update = () => {};
  touch(run, h, angle);
  return h;
}

/** Puts the Bunny against `h`'s body, `angle` radians off its facing, facing it. */
function touch(run: Run, h: Placed, angle: number): void {
  const b = run.bunny;
  const bearing = h.yaw + angle;
  const d = (bodyRadius(h) + b.radius) * 0.95;
  b.teleport(h.x + Math.sin(bearing) * d, h.z + Math.cos(bearing) * d);
  b.heading = bearing + Math.PI;
  b.invulnerable = 0;
}

/** A Dash this tick (as the movement System starts one), then the Hazard contact. */
function dashInto(run: Run): void {
  const b = run.bunny;
  b.invulnerable = 0;
  b.dashTime = 0.2;
  b.dashCount++;
  b.dashDirX = Math.sin(b.heading);
  b.dashDirZ = Math.cos(b.heading);
  run.hazards.update(DT, run);
}

interface Case {
  id: string;
  /** Its health size (the tuning's absorb size). */
  size: number;
  toughness: number;
  /** An angle off its facing on its weak point, and the dangerous ones. */
  weak: number[];
  danger: number[];
  /** Puts it in the state where its body hurts (the Broom only while it sweeps). */
  arm?: (h: Placed) => void;
}

const CASES: Case[] = [
  { id: 'roomba', size: ROOMBA.size, toughness: 1, weak: [Math.PI, Math.PI / 2, -Math.PI / 2], danger: [0, 0.6] },
  { id: 'lint_roller', size: LINT_ROLLER.size, toughness: 1, weak: [Math.PI / 2, -Math.PI / 2], danger: [0, Math.PI] },
  { id: 'broom', size: BROOM.size, toughness: 1, weak: [Math.PI / 2, -Math.PI / 2], danger: [0], arm: (h) => ((h as unknown as Broom).state = 'sweep') },
  { id: 'mop', size: MOP.size, toughness: 1, weak: [Math.PI, Math.PI / 2], danger: [0] },
  { id: 'upright_vacuum', size: UPRIGHT_VACUUM.size, toughness: 1, weak: [Math.PI, -Math.PI / 2], danger: [0] },
  { id: 'robovac_9000', size: ROBOVAC_9000.size, toughness: 3, weak: [Math.PI], danger: [0, Math.PI / 2] },
];

describe('the House Hazards are HOMEBASE devices with health and a weak point', () => {
  it('every House Hazard has health (mass × toughness), a weak point, a description and never an absorb by size', () => {
    const run = make();
    for (const id of ['roomba', 'mini_roomba', 'micro_roomba', 'lint_roller', 'broom', 'spray_bottle', 'mop', 'upright_vacuum', 'robovac_9000']) {
      const h = run.hazards.spawn(id, run.bunny.x + 400, run.bunny.z);
      expect(h.health, id).toBeDefined();
      expect(h.weakArcs?.length, id).toBeGreaterThan(0);
      expect(h.def.description, id).toBeTruthy();
      expect(h.health!.max, id).toBeCloseTo(hazardMaxHealth(h.health!.size, h.health!.toughness));
      expect(h.health!.opts.absorbable ?? false, id).toBe(id === 'robovac_9000');
    }
    // Only the boss keeps an absorb size (its outgrow path).
    const roomba = run.hazards.hazards.find((h) => h.def.id === 'roomba')!;
    run.bunny.setRadius(absorbRadiusFor(roomba.size, run.bunny.stats.get('absorbRatio')) * 1.5);
    roomba.x = run.bunny.x + run.bunny.radius;
    roomba.z = run.bunny.z;
    run.hazards.update(DT, run);
    expect(roomba.dead).toBe(false);
  });

  describe.each(CASES)('$id', (c) => {
    it('a Dash into its weak point deals the Bunny’s mass and never hurts the Bunny', () => {
      for (const angle of c.weak) {
        const run = make(`weak-${c.id}-${angle.toFixed(2)}`);
        const broken: string[] = [];
        run.events.on('hazardBroken', (e) => broken.push(e.defId));
        const h = place(run, c.id, c.size, angle);
        expect(h.inWeakPoint?.(run.bunny.x, run.bunny.z), `${c.id} at ${angle}`).toBe(true);
        expect(dashLinedUp(run, h)).toBe(true);
        const r0 = run.bunny.radius;
        const debris0 = run.debris.count;
        dashInto(run);
        expect(run.bunny.radius, `${c.id}: the Bunny is not hurt`).toBe(r0);
        // Same size: one Dash for an ordinary Hazard (it Breaks and drops its scrap), a third of a boss.
        if (c.toughness === 1) {
          expect(broken, `${c.id} at ${angle}`).toEqual([c.id]);
          expect(run.debris.count).toBeGreaterThan(debris0);
        } else {
          expect(h.health!.damage).toBeCloseTo(c.size ** 3);
          expect(dashesToBreak(r0, c.size, c.toughness, h.health!.maxHits, h.health!.damage)).toBe(c.toughness - 1);
        }
      }
    });

    it('its dangerous side hurts the Bunny, Dash or not, and takes no damage', () => {
      for (const angle of c.danger) {
        const run = make(`danger-${c.id}-${angle.toFixed(2)}`);
        // Big enough that a Dash on the weak point would hurt it.
        const h = place(run, c.id, c.size * 0.8, angle);
        c.arm?.(h);
        expect(h.inWeakPoint?.(run.bunny.x, run.bunny.z), `${c.id} at ${angle}`).toBe(false);
        expect(dashLinedUp(run, h)).toBe(false);
        const r0 = run.bunny.radius;
        dashInto(run);
        expect(run.bunny.radius, `${c.id} at ${angle}: hit`).toBeLessThan(r0);
        expect(h.health!.damage, `${c.id} at ${angle}`).toBe(0);
      }
    });
  });

  describe('spray_bottle', () => {
    it('its whole body is the weak point: a Dash anywhere breaks it at its size', () => {
      for (const angle of [0, Math.PI / 2, Math.PI]) {
        const run = make(`weak-spray-${angle}`);
        const broken: string[] = [];
        run.events.on('hazardBroken', (e) => broken.push(e.defId));
        const h = place(run, 'spray_bottle', SPRAY_BOTTLE.size, angle);
        expect(h.inWeakPoint?.(run.bunny.x, run.bunny.z)).toBe(true);
        // Nothing to come round to: any side will do.
        expect(weakPointBearing(h, run.bunny.x, run.bunny.z)).toBeNull();
        const r0 = run.bunny.radius;
        dashInto(run);
        expect(run.bunny.radius).toBe(r0);
        expect(broken).toEqual(['spray_bottle']);
      }
    });

    it('touching it never hurts; only its spray does', () => {
      const run = make('spray-touch');
      place(run, 'spray_bottle', SPRAY_BOTTLE.size * 0.5, 0);
      const r0 = run.bunny.radius;
      for (let i = 0; i < 30; i++) run.hazards.update(DT, run);
      expect(run.bunny.radius).toBe(r0);

      // Left to aim and fire, its spray reaches the Bunny standing a little way in front of it.
      const run2 = make('spray-shot');
      const h = place(run2, 'spray_bottle', SPRAY_BOTTLE.size * 0.5, 0, false);
      const b = run2.bunny;
      const at = { x: h.x + Math.sin(h.yaw) * 50, z: h.z + Math.cos(h.yaw) * 50 };
      const r1 = b.radius;
      for (let i = 0; i < 60 * 5 && b.radius === r1; i++) {
        b.teleport(at.x, at.z);
        run2.hazards.update(DT, run2);
        b.invulnerable = 0;
      }
      expect(b.radius).toBeLessThan(r1);
      expect(h.health!.damage).toBe(0);
    });
  });
});

describe('weak points as arcs', () => {
  it('the dangerous side is the rest of the circle', () => {
    const [front] = dangerArcs([rearArc(60)]);
    expect(front!.centre).toBeCloseTo(0);
    expect(front!.half).toBeCloseTo(Math.PI / 3);
    // Both ends of a roller leave its front and back.
    const lint = dangerArcs(sideArcs(45)).map((a) => Math.abs(a.centre)).sort();
    expect(lint[0]).toBeCloseTo(0);
    expect(lint[1]).toBeCloseTo(Math.PI);
    expect(dangerArcs(WHOLE_BODY)).toEqual([]);
    expect(dangerArcs([])).toEqual([{ centre: 0, half: Math.PI }]);
  });

  it('follows the facing', () => {
    // Facing +X: the rear is −X.
    expect(onWeakPoint(0, 0, Math.PI / 2, WEAK_POINTS.roomba, -1, 0)).toBe(true);
    expect(onWeakPoint(0, 0, Math.PI / 2, WEAK_POINTS.roomba, 1, 0)).toBe(false);
    // A Lint Roller rolling along +Z: its ends are ±X, its rolling surface ±Z.
    expect(onWeakPoint(0, 0, 0, WEAK_POINTS.lint_roller, 1, 0)).toBe(true);
    expect(onWeakPoint(0, 0, 0, WEAK_POINTS.lint_roller, -1, 0)).toBe(true);
    expect(onWeakPoint(0, 0, 0, WEAK_POINTS.lint_roller, 0, 1)).toBe(false);
    expect(onWeakPoint(0, 0, 0, WEAK_POINTS.lint_roller, 0, -1)).toBe(false);
    for (const a of [0, 1, 2, 3, -2]) expect(onWeakPoint(0, 0, 0.4, WEAK_POINTS.spray_bottle, Math.sin(a), Math.cos(a))).toBe(true);
  });

  it('the bot comes round to the nearest weak arc', () => {
    const run = make('bearing');
    const h = place(run, 'lint_roller', LINT_ROLLER.size, 0);
    // In front of it (+Z of a roller facing yaw): the nearer end is a quarter turn away.
    const bearing = weakPointBearing(h, h.x + Math.sin(h.yaw + 0.3), h.z + Math.cos(h.yaw + 0.3))!;
    expect(Math.abs(Math.atan2(Math.sin(bearing - h.yaw), Math.cos(bearing - h.yaw)))).toBeCloseTo(Math.PI / 2);
  });
});

describe('Elites (toughness 2)', () => {
  it('an Elite has twice the health: two Dashes at its size, and 12 scrap pieces', () => {
    const run = make('elite');
    const h = run.hazards.spawn('roomba', run.bunny.x + 400, run.bunny.z, { elite: true });
    expect(h.elite).toBe(true);
    expect(h.health!.toughness).toBe(HAZARD_HEALTH.toughness.elite);
    const mass = massSize(ROOMBA.size, ROOMBA.health!.bulk);
    expect(h.health!.size).toBeCloseTo(mass);
    expect(h.health!.max).toBeCloseTo(2 * mass ** 3);
    expect(h.health!.opts.scrapPieces).toBe(HAZARD_HEALTH.scrapPieces.elite);
    expect(h.health!.maxHits).toBe(HAZARD_HEALTH.maxHits.elite);
    expect(healthDashes(mass, h.health!)).toBe(2);
    // It keeps its weak point.
    expect(h.weakArcs).toEqual(WEAK_POINTS.roomba);
    // A boss stays a boss; a Hazard without health has nothing to raise.
    const boss = run.hazards.spawn('robovac_9000', run.bunny.x - 400, run.bunny.z, { elite: true });
    expect(boss.elite).toBe(false);
    expect(boss.health!.toughness).toBe(HAZARD_HEALTH.toughness.boss);
    expect(run.hazards.spawn('sprinkler', run.bunny.x, run.bunny.z + 400, { elite: true }).elite).toBe(false);
  });

  it('breaks after two Dashes at equal size, dropping 12 pieces of scrap', () => {
    const run = make('elite-break');
    const broken: string[] = [];
    run.events.on('hazardBroken', (e) => broken.push(e.defId));
    const h = place(run, 'mop', MOP.size, Math.PI);
    expect(h.makeElite?.()).toBe(true);
    const debris0 = run.debris.count;
    dashInto(run);
    expect(broken).toEqual([]);
    touch(run, h, Math.PI);
    dashInto(run);
    expect(broken).toEqual(['mop']);
    expect(run.debris.count - debris0).toBeGreaterThan(HAZARD_HEALTH.scrapPieces.normal);
  });

  it('a spawn table entry marked elite brings its Hazard in as an Elite', () => {
    const run = createRun(new EventBus(), { seed: 'elite-table', characterId: 'lint' }, { pickups: false, abilities: false });
    const room = run.floor!.room as { hazards: unknown; graceSeconds: number };
    room.hazards = { budget: [1, 1], interval: [1, 1], types: { roomba: { weight: 1, max: 1, elite: true } } };
    room.graceSeconds = 0;
    getHazardDirector(run)!;
    run.bunny.coreRealRadius = 0;
    for (let i = 0; i < 60 * 20 && run.hazards.count('roomba') === 0; i++) run.update(DT);
    const h = run.hazards.hazards.find((x) => x.def.id === 'roomba')!;
    expect(h).toBeDefined();
    expect(h.elite).toBe(true);
    expect(h.health!.toughness).toBe(2);
  });
});

describe('size has costs', () => {
  it('suction pulls a heavier Bunny less, down to a floor', () => {
    const size = UPRIGHT_VACUUM.size;
    expect(suctionMassFactor(size * 0.3, size)).toBe(1);
    expect(suctionMassFactor(size * 0.5, size)).toBe(1);
    expect(suctionMassFactor(size * 0.8, size)).toBeLessThan(1);
    expect(suctionMassFactor(size, size)).toBeLessThan(suctionMassFactor(size * 0.8, size));
    expect(suctionMassFactor(size * 10, size)).toBe(SIZE_COSTS.suction.min);
  });

  it('a Roomba pulls a big Bunny in more slowly than a small one (relative to its speed)', () => {
    const pull = (r: number): number => {
      const run = make(`pull-${r}`);
      const h = place(run, 'roomba', r, Math.PI, false);
      const b = run.bunny;
      // Just outside its edge, inside its suction reach.
      const d = h.size + b.radius + 2;
      b.teleport(h.x, h.z - d);
      const z0 = b.z;
      run.hazards.update(DT, run);
      return (b.z - z0) / maxSpeedFor(b);
    };
    expect(pull(ROOMBA.size)).toBeGreaterThan(0);
    expect(pull(ROOMBA.size)).toBeLessThan(pull(ROOMBA.size * 0.4));
  });

  it('a bigger Bunny accelerates and turns more slowly', () => {
    expect(agilityFor(SIZE_COSTS.agility.fullRadius)).toBe(1);
    expect(agilityFor(10)).toBeLessThan(1);
    expect(agilityFor(35)).toBeLessThan(agilityFor(10));
    expect(agilityFor(1e6)).toBe(SIZE_COSTS.agility.min);
    const run = make('agility');
    const b = run.bunny;
    /** Seconds to reach 90 % of top speed from rest, and the heading after 0.1 s of steering a right angle. */
    const feel = (r: number): { accel: number; turn: number } => {
      b.setRadius(r);
      b.vx = b.vz = 0;
      let t = 0;
      while (Math.hypot(b.vx, b.vz) < maxSpeedFor(b) * 0.9 && t < 5) {
        stepBunnyMovement(b, { ...NO_INPUT, moveX: 1 }, DT);
        t += DT;
      }
      for (let i = 0; i < 6; i++) stepBunnyMovement(b, { ...NO_INPUT, moveZ: 1 }, DT);
      return { accel: t, turn: Math.atan2(b.vz, b.vx) };
    };
    const small = feel(2);
    const big = feel(35);
    expect(big.accel).toBeGreaterThan(small.accel * 1.2);
    expect(big.turn).toBeLessThan(small.turn);
  });
});

describe('the House Floor brings its Hazards in by row', () => {
  it('later rows have the bigger Hazards; every House Hazard appears', () => {
    const stages = HOUSE_FLOOR.feeding.stages.map((s) => Object.keys(s.hazards.types));
    const all = new Set(stages.flat());
    for (const id of ['roomba', 'lint_roller', 'broom', 'spray_bottle', 'mop']) expect(all, id).toContain(id);
    expect(stages[0]).not.toContain('broom');
    expect(stages.at(-1)).toContain('broom');
    // The Upright Vacuum comes in a late Ambush wave (it left the Boss Room in slice 12: see HOUSE_FLOOR.boss).
    const waves = HOUSE_FLOOR.ambush.stages.flatMap((s) => s.waves.flatMap((w) => Object.keys(w.hazards)));
    expect(waves).toContain('upright_vacuum');
    expect(new Set(waves).size).toBeGreaterThan(3);
  });
});

describe('the House boss keeps out from under furniture', () => {
  it('an Amassing Bunny cannot push it under a table it would not drive under', () => {
    const run = make();
    run.debris.clear();
    const spot = openSpot(run, 100);
    // A table beside it: above its body height (21 cm), below its driving clearance (80 cm).
    const clearance = 50;
    expect(clearance).toBeGreaterThan(ROBOVAC_9000.height);
    expect(clearance).toBeLessThan(ROBOVAC_9000.driveClearance!);
    const table: Obstacle = { id: 'test_table', kind: 'furniture', rect: rect(spot.x + 40, spot.z - 60, spot.x + 160, spot.z + 60), height: 72, clearance };
    run.house = { ...run.house, obstacles: [...run.house.obstacles, table] };
    const boss = run.hazards.spawn('robovac_9000', spot.x, spot.z) as Placed;
    boss.update = () => {};
    expect((boss as unknown as { collisionHeight: number }).collisionHeight).toBe(ROBOVAC_9000.driveClearance);
    const b = run.bunny;
    b.setRadius(40);
    b.amassing = true;
    const reach = ROBOVAC_9000.contactRadius;
    for (let i = 0; i < 30; i++) {
      // Pressed in from the far side, towards the table.
      b.teleport(boss.x - (reach + b.radius) * 0.5, boss.z);
      (boss as unknown as { separate(run: Run): void }).separate(run);
      expect(boss.x + reach).toBeLessThanOrEqual(table.rect.minX + 1e-6);
    }
    // It was pushed right up to the table, not held off it.
    expect(boss.x + reach).toBeGreaterThan(table.rect.minX - 5);
  });
});
