/**
 * The tracer Floor (Phase 1 slice 1) through `createRun`: Rooms and Doors with fit windows, mass
 * as health, Hazard health with weak-point Dash damage, the boss's health pool and the win through
 * the front door.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { TRACER_FLOOR } from '../data/floor';
import { HAZARD_HEALTH, HIT } from '../data/massHealth';
import { ROBOVAC_9000, ROOMBA } from '../data/hazards';
import { hazardFloorFree } from '../hazards/common';
import { dashHit, hazardMaxHealth, hitShare } from '../hazards/health';
import type { Hazard } from '../hazards';
import { isStunned } from '../hazards/status';
import { TUNING } from '../data/tuning';
import { createRun } from './assembly';
import type { Run, RunConfig } from './run';

const DT = 1 / 60;
const make = (over: Partial<RunConfig> = {}): Run => createRun(new EventBus(), { seed: 'floor', characterId: 'lint', ...over }, { hazards: false, pickups: false, abilities: false });

/** Open floor in the current layout with room for a disc of `radius`. */
function openSpot(run: Run, radius: number): { x: number; z: number } {
  const bd = run.house.bounds;
  for (let x = bd.minX + radius + 20; x < bd.maxX - radius - 20; x += 10) {
    for (let z = bd.minZ + radius + 20; z < bd.maxZ - radius - 20; z += 10) {
      if (hazardFloorFree(run.house, x, z, radius, 500)) return { x, z };
    }
  }
  throw new Error('no open floor');
}

/**
 * Spawns `defId` on open floor facing +Z (yaw 0) and puts the Bunny of `radius` touching it from
 * `side` ('rear': −Z, behind it; 'front': +Z). Debris nearby is cleared so nothing else is absorbed.
 */
function faceOff(run: Run, defId: string, radius: number, side: 'rear' | 'front'): Hazard & { yaw: number } {
  run.bunny.setRadius(radius);
  const h = run.hazards.spawn(defId, 0, 0) as Hazard & { yaw: number };
  const reach = h.shape.kind === 'circle' ? h.shape.radius : h.shape.halfD;
  const spot = openSpot(run, reach + radius * 2.5);
  h.x = spot.x;
  h.z = spot.z;
  h.yaw = 0;
  const d = (reach + radius) * 0.95;
  run.bunny.teleport(spot.x, side === 'rear' ? spot.z - d : spot.z + d);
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

describe('the tracer Floor', () => {
  it('starts a House Run in Room A, with Room B and the Boss Room (the whole House) to come', () => {
    const run = make();
    expect(run.floor?.roomIndex).toBe(0);
    expect(run.floor?.roomCount).toBe(TRACER_FLOOR.rooms.length);
    expect(run.house.rooms.map((r) => r.id)).toEqual(['room_a']);
    expect(run.house.exit?.open).toBe(false);
    run.enterRoom(2);
    expect(run.floor?.isBossRoom).toBe(true);
    expect(run.house.rooms.some((r) => r.id === 'hallway')).toBe(true);
    // A Run started past the House has no Floor.
    expect(make({ area: 'neighborhood' }).floor).toBeNull();
  });

  it('keeps a Door shut until both the Room goal and the fit window are met', () => {
    const run = make();
    const f = run.floor!;
    const opened: number[] = [];
    run.events.on('doorOpened', (e) => opened.push(e.room));
    expect(f.goalTarget).toBeGreaterThan(0);
    // Absorbing Debris counts towards the goal.
    let d: Parameters<Run['absorbDebris']>[0] | undefined;
    run.debris.forEach((x) => (d ??= x));
    run.absorbDebris(d!);
    expect(f.goalProgress).toBeCloseTo(d!.type.mass * d!.size ** 3);

    // Goal met, Bunny too small: shut.
    f.goalProgress = f.goalTarget;
    run.update(DT);
    expect(run.house.exit!.open).toBe(false);
    // Big enough, goal not met: shut.
    f.goalProgress = 0;
    run.bunny.setRadius(f.window.min * 1.05);
    run.update(DT);
    expect(run.house.exit!.open).toBe(false);
    expect(run.house.obstacles.some((o) => o.id === run.house.exit!.obstacleId)).toBe(true);
    // Both: open.
    f.goalProgress = f.goalTarget;
    run.update(DT);
    expect(run.house.exit!.open).toBe(true);
    expect(f.doorOpen).toBe(true);
    expect(opened).toEqual([0]);
    expect(run.house.obstacles.some((o) => o.id === run.house.exit!.obstacleId)).toBe(false);
  });

  it('sheds size above the Door\'s maximum on the way through, into the next Room', () => {
    const run = make();
    const f = run.floor!;
    const max = f.window.max;
    f.goalProgress = f.goalTarget;
    run.bunny.setRadius(max * 1.5);
    run.update(DT);
    expect(f.doorOpen).toBe(true);
    const passed: number[] = [];
    run.events.on('doorPassed', (e) => passed.push(e.surplus));
    const before = run.bunny.radius;
    expect(run.passDoor()).toBe(true);
    expect(run.bunny.radius).toBeCloseTo(max);
    expect(passed[0]).toBeCloseTo(before ** 3 - max ** 3);
    expect(f.roomIndex).toBe(1);
    expect(run.house.rooms[0]!.id).toBe('room_b');
    expect(f.doorOpen).toBe(false);
    expect(run.ended).toBe(false);
  });

  it('a Dash into the Roomba\'s weak point deals the Bunny\'s mass; on its front it does nothing and hurts the Bunny', () => {
    const run = make();
    const r = ROOMBA.size * 0.9;
    const rear = faceOff(run, 'roomba', r, 'rear');
    dashInto(run);
    expect(rear.health!.damage).toBeCloseTo(r ** 3);
    expect(run.bunny.radius).toBeCloseTo(r);

    // Rolling into the weak point without a Dash: no damage either way.
    const run2 = make();
    const roll = faceOff(run2, 'roomba', r, 'rear');
    run2.hazards.update(DT, run2);
    expect(roll.health!.damage).toBe(0);
    expect(run2.bunny.radius).toBeCloseTo(r);

    const run3 = make();
    const front = faceOff(run3, 'roomba', r, 'front');
    let hurt = 0;
    run3.events.on('bunnyDamaged', () => hurt++);
    dashInto(run3);
    expect(front.health!.damage).toBe(0);
    expect(hurt).toBe(1);
    expect(run3.bunny.radius).toBeLessThan(r);
    // Never absorbed by size, even by a Bunny far bigger than it.
    const run4 = make();
    const small = faceOff(run4, 'roomba', ROOMBA.size * 3, 'front');
    run4.hazards.update(DT, run4);
    expect(small.dead).toBeFalsy();
  });

  it('equal size breaks a Roomba in one Dash (toughness 1) and drops scrap absorbable at any size', () => {
    const run = make();
    const h = faceOff(run, 'roomba', ROOMBA.size, 'rear');
    const broken: string[] = [];
    run.events.on('hazardBroken', (e) => broken.push(e.defId));
    dashInto(run);
    expect(broken).toEqual(['roomba']);
    expect(h.dead).toBe(true);
    let scrap = 0;
    run.debris.forEach((d) => (scrap += d.anySize ? 1 : 0));
    expect(scrap).toBeGreaterThan(0);
    expect(scrap).toBeLessThanOrEqual(HAZARD_HEALTH.scrapPieces.normal);
    // A Bunny far smaller than a piece still absorbs it.
    run.bunny.setRadius(1);
    let piece: Parameters<Run['absorbDebris']>[0] | undefined;
    run.debris.forEach((d) => (piece ??= d.anySize ? d : undefined));
    run.bunny.teleport(piece!.x, piece!.z);
    run.update(DT);
    expect(piece!.alive).toBe(false);
  });

  it('a Dash too small to hurt (more than 6 hits) deals nothing', () => {
    expect(dashHit(0.5, 1, 1).tooSmall).toBe(true);
    expect(dashHit(0.56, 1, 1).tooSmall).toBe(false);
    expect(dashHit(0.78, 1, 3).tooSmall).toBe(true);
    expect(dashHit(0.8, 1, 3).tooSmall).toBe(false);
    const run = make();
    const h = faceOff(run, 'roomba', ROOMBA.size * 0.5, 'rear');
    const seen: boolean[] = [];
    run.events.on('hazardDamaged', (e) => seen.push(e.tooSmall));
    dashInto(run);
    expect(seen).toEqual([true]);
    expect(h.health!.damage).toBe(0);
  });

  it('the boss takes three Dashes at equal size; its defeat opens the front door and going through wins the Run', () => {
    const run = make();
    run.enterRoom(2);
    const boss = faceOff(run, 'robovac_9000', ROBOVAC_9000.size, 'front');
    expect(boss.health!.max).toBeCloseTo(hazardMaxHealth(ROBOVAC_9000.size, 3));
    const ended: string[] = [];
    run.events.on('runEnded', (e) => ended.push(e.reason));
    let doorOpened = false;
    run.events.on('exitOpened', () => (doorOpened = true));
    for (let i = 1; i <= 3; i++) {
      // Stunned: its whole body is a weak point.
      run.hazards.status.stun(boss, 5, 'wall');
      run.bunny.teleport(boss.x, boss.z + (ROBOVAC_9000.contactRadius + ROBOVAC_9000.size) * 0.95);
      dashInto(run);
      expect(boss.dead).toBe(i === 3);
    }
    expect(doorOpened).toBe(true);
    expect(run.house.exit!.open).toBe(true);
    expect(run.ended).toBe(false);
    expect(run.canLeaveArea).toBe(true);
    // Through the front door: a victory, not the Neighborhood.
    run.bunny.teleport((run.house.exit!.rect.minX + run.house.exit!.rect.maxX) / 2, (run.house.exit!.rect.minZ + run.house.exit!.rect.maxZ) / 2);
    run.update(DT);
    expect(ended).toEqual(['victory']);
    expect(run.area).toBe('house');
  });

  it('sheds 12 % of the volume at equal size, scaled by Hazard size, clamped to 4–40 %', () => {
    expect(hitShare(10, 10)).toBeCloseTo(HIT.share);
    expect(hitShare(20, 10)).toBeCloseTo(HIT.share * 2);
    expect(hitShare(1, 10)).toBeCloseTo(HIT.minShare);
    expect(hitShare(100, 10)).toBeCloseTo(HIT.maxShare);
    const run = make();
    faceOff(run, 'roomba', ROOMBA.size, 'front');
    const v0 = run.bunny.radius ** 3;
    run.hazards.update(DT, run);
    // Lint has the base hit resistance (3 hearts' worth).
    expect(run.bunny.radius ** 3 / v0).toBeCloseTo(1 - HIT.share);
  });

  it('a hit that would take the Bunny below the minimum ends the Run', () => {
    const run = make();
    faceOff(run, 'roomba', HIT.lethalRadius * 1.01, 'front');
    const ends: string[] = [];
    run.events.on('runEnded', (e) => ends.push(e.reason));
    run.update(DT);
    expect(run.bunny.alive).toBe(false);
    expect(ends).toEqual(['died']);
  });

  it('a saved Run resumes in its Room with the goal\'s progress and the Bunny\'s size', () => {
    const run = make();
    run.floor!.goalProgress = run.floor!.goalTarget;
    run.bunny.setRadius(run.floor!.window.min * 1.1);
    run.update(DT);
    run.passDoor();
    run.bunny.setRadius(12);
    run.floor!.goalProgress = run.floor!.goalTarget * 0.4;
    const s = run.toSnapshot();
    expect(s.floor).toEqual({ room: 1, goalProgress: run.floor!.goalProgress, goalTarget: run.floor!.goalTarget, doorOpen: false });
    expect('health' in s.bunny).toBe(false);
    const back = make({ resume: s });
    expect(back.floor?.roomIndex).toBe(1);
    expect(back.house.rooms[0]!.id).toBe('room_b');
    expect(back.floor?.goalProgress).toBeCloseTo(run.floor!.goalProgress);
    expect(back.floor?.goalTarget).toBeCloseTo(run.floor!.goalTarget);
    expect(back.bunny.radius).toBeCloseTo(12);
    expect(back.bunny.x).toBeCloseTo(run.bunny.x);
  });

  it('a Spiky Dash that lands on a weak point stuns the Roomba, even when only the Hazard update sees the contact', () => {
    const run = make({ perks: ['spiky_dash'] });
    const h = faceOff(run, 'roomba', ROOMBA.size * 0.9, 'rear');
    const stunned: number[] = [];
    run.events.on('hazardStunned', (e) => stunned.push(e.hazardId));
    dashInto(run);
    expect(h.health!.damage).toBeGreaterThan(0);
    expect(h.dead).toBeFalsy();
    expect(run.bunny.dashing).toBe(false); // the contact ended the Dash
    expect(stunned).toEqual([h.id]);
    expect(isStunned(h)).toBe(true);
  });

  it('a hit stopped at the smallest radius reports only the volume actually lost', () => {
    const run = make();
    const b = run.bunny;
    b.damageFilters.length = 0;
    b.lethalRealRadius = 0; // as in a big-unit Area, where the radius floor is above the lethal size
    const lost: number[] = [];
    run.events.on('bunnyDamaged', (e) => lost.push(e.volume));
    b.setRadius(TUNING.minRadius * 1.02);
    const v0 = b.radius ** 3;
    expect(b.damage(0.3, 'test')).toBe(true);
    expect(b.radius).toBe(TUNING.minRadius);
    expect(lost[0]).toBeCloseTo(v0 - TUNING.minRadius ** 3);
    b.invulnerable = 0;
    expect(b.damage(0.3, 'test')).toBe(true);
    expect(lost[1]).toBe(0);
  });
});
