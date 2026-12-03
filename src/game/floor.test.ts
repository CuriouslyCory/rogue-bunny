/**
 * The Floor through `createRun` (Phase 1 slices 1–2): the seeded Floor graph's Rooms and Doors with
 * fit windows and the Debris budget along every path, mass as health, Hazard health with weak-point
 * Dash damage, the boss's health pool and the win through the front door.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { AREAS } from '../data/areas';
import { CHARACTERS } from '../data/characters';
import { HOUSE_FLOOR } from '../data/floor';
import { floorPaths } from '../world/floorGraph';
import { debrisLocked, growRadius, growthFactorAt } from '../systems/absorb';
import { mainFloor, reachableBy } from '../systems/spawner';
import { discBulk, HAZARD_HEALTH, HIT } from '../data/massHealth';
import { ROBOVAC_9000, ROOMBA } from '../data/hazards';
import { absorbRadiusFor, hazardFloorFree } from '../hazards/common';
import { dashHit, dashReachRadius, hazardMaxHealth, healthDashes, hitShare, massSize } from '../hazards/health';
import type { Hazard } from '../hazards';
import { isStunned } from '../hazards/status';
import { TUNING } from '../data/tuning';
import { createRun, getHazardDirector } from './assembly';
import type { Run, RunConfig } from './run';

const DT = 1 / 60;
const make = (over: Partial<RunConfig> = {}): Run => createRun(new EventBus(), { seed: 'floor', characterId: 'lint', ...over }, { hazards: false, pickups: false, abilities: false });

/** Open floor in the current layout with room for a disc of `radius`, or null. */
function openSpot(run: Run, radius: number): { x: number; z: number } | null {
  const bd = run.house.bounds;
  for (let x = bd.minX + radius + 20; x < bd.maxX - radius - 20; x += 10) {
    for (let z = bd.minZ + radius + 20; z < bd.maxZ - radius - 20; z += 10) {
      if (hazardFloorFree(run.house, x, z, radius, 500)) return { x, z };
    }
  }
  return null;
}

/**
 * Spawns `defId` on open floor facing +Z (yaw 0), in the current Room or else the Boss Room (the
 * whole House), and puts the Bunny of `radius` touching it from
 * `side` ('rear': −Z, behind it; 'front': +Z). Debris nearby is cleared so nothing else is absorbed.
 */
function faceOff(run: Run, defId: string, radius: number, side: 'rear' | 'front'): Hazard & { yaw: number } {
  run.bunny.setRadius(radius);
  let h = run.hazards.spawn(defId, 0, 0) as Hazard & { yaw: number };
  const reach = h.shape.kind === 'circle' ? h.shape.radius : h.shape.halfD;
  let spot = openSpot(run, reach + radius * 2.5);
  if (!spot && run.floor && !run.floor.isBossRoom) {
    run.enterRoom(run.floor.roomCount - 1);
    h = run.hazards.spawn(defId, 0, 0) as Hazard & { yaw: number };
    spot = openSpot(run, reach + radius * 2.5);
  }
  if (!spot) throw new Error('no open floor');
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

/**
 * Largest real radius (cm) a Bunny entering at `entry` reaches from the Room's Debris at entry
 * alone: absorbing smallest first whatever it can absorb and reach (size, Tier locks, not stranded
 * under furniture it is too big to roll under), growing as the
 * Run does (`Run.absorbMass`). Debris topped up later and Hazard scrap are extra.
 */
function debrisReach(run: Run, entry: number): number {
  const b = run.bunny;
  const list: Array<Parameters<Run['absorbDebris']>[0]> = [];
  run.debris.forEach((d) => list.push(d));
  list.sort((x, y) => x.size - y.size);
  b.setRadius(entry / b.unit);
  for (const d of list) {
    if (d.size > b.radius * b.stats.get('absorbRatio') || debrisLocked(b, d) || !reachableBy(run.house, d.x, d.z, d.size, b.radius)) continue;
    b.setRadius(growRadius(b.radius, d.size, d.type.mass, b.stats.get('growthMultiplier'), growthFactorAt(b.realRadius) * AREAS.house.growth));
  }
  return b.realRadius;
}

describe('the Floor', () => {
  it('starts a House Run in the seeded Floor\'s start Room, with the Boss Room (the whole House) last', () => {
    const run = make();
    const f = run.floor!;
    expect(f.roomIndex).toBe(0);
    expect(f.row).toBe(0);
    expect(f.roomCount).toBeGreaterThanOrEqual(HOUSE_FLOOR.rooms[0]);
    expect(f.roomCount).toBeLessThanOrEqual(HOUSE_FLOOR.rooms[1]);
    expect(f.path).toEqual([0]);
    expect(run.house.rooms.map((r) => r.id)).toEqual(['r0_0']);
    expect(run.house.exit?.open).toBe(false);
    run.enterRoom(f.roomCount - 1);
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

  it('sheds size above the chosen Door\'s maximum on the way through, into the Room it leads to', () => {
    const run = make();
    const f = run.floor!;
    const last = f.doors.length - 1;
    const door = f.doors[last]!;
    const max = door.window.max;
    f.goalProgress = f.goalTarget;
    run.bunny.setRadius(max * 1.5);
    run.update(DT);
    expect(f.doorOpen).toBe(true);
    const passed: Array<{ door: number; to: number; surplus: number }> = [];
    run.events.on('doorPassed', (e) => passed.push(e));
    const before = run.bunny.radius;
    expect(run.passDoor(last)).toBe(true);
    expect(run.bunny.radius).toBeCloseTo(max);
    expect(passed).toHaveLength(1);
    expect(passed[0]!.surplus).toBeCloseTo(before ** 3 - max ** 3);
    expect(passed[0]!.door).toBe(last);
    expect(passed[0]!.to).toBe(door.to);
    expect(f.roomIndex).toBe(door.to);
    expect(f.row).toBe(1);
    expect(f.path).toEqual([0, door.to]);
    expect(run.house.rooms[0]!.id).toBe(f.graph.nodes[door.to]!.room.id);
    expect(f.doorOpen).toBe(false);
    expect(run.ended).toBe(false);
  });

  it('rolling into the open doorway asks for a Door (doorReached, once per touch) instead of going through', () => {
    const run = make();
    const f = run.floor!;
    const reached: number[] = [];
    run.events.on('doorReached', (e) => reached.push(e.room));
    f.goalProgress = f.goalTarget;
    run.bunny.setRadius(f.window.min * 1.1);
    run.update(DT);
    expect(f.doorOpen).toBe(true);
    const exit = run.house.exit!;
    run.bunny.teleport((exit.rect.minX + exit.rect.maxX) / 2, (exit.rect.minZ + exit.rect.maxZ) / 2);
    run.update(DT);
    run.update(DT);
    expect(reached).toEqual([0]);
    expect(f.roomIndex).toBe(0);
    // Away and back: asked again.
    run.bunny.teleport(run.house.spawn.x, run.house.spawn.z);
    run.update(DT);
    run.bunny.teleport((exit.rect.minX + exit.rect.maxX) / 2, (exit.rect.minZ + exit.rect.maxZ) / 2);
    run.update(DT);
    expect(reached).toEqual([0, 0]);
  });

  it('a Door with a higher minimum than the one that opened the doorway needs the Bunny to fit it', () => {
    const run = make();
    const f = run.floor!;
    f.goalProgress = f.goalTarget;
    run.bunny.setRadius(f.window.min * 1.1);
    run.update(DT);
    expect(f.canTake(0, run.bunny.realRadius)).toBe(true);
    // A shrunk Bunny still leaves through the Doors at the minimum that opened the doorway.
    expect(f.canTake(0, f.window.min * 0.5)).toBe(true);
    expect(f.canTake(f.doors.length, 100)).toBe(false);
    expect(run.passDoor(f.doors.length)).toBe(false);
    expect(f.roomIndex).toBe(0);
  });

  it('the same seed gives the same Floor; every path\'s Rooms hold the Debris to reach each next row\'s minimum', { timeout: 120_000 }, () => {
    for (const seed of ['floor', 'alpha', 'bravo']) {
      for (const c of CHARACTERS) {
        const graph = make({ seed, characterId: c.id }).floor!.graph;
        expect(make({ seed, characterId: c.id }).floor!.graph).toEqual(graph);
        for (const path of floorPaths(graph)) {
          const run = make({ seed, characterId: c.id });
          let entry = run.bunny.realRadius;
          for (let k = 0; k < path.length - 1; k++) {
            const node = graph.nodes[path[k]!]!;
            if (k > 0) {
              // Through the Door at its minimum, the smallest a Bunny can come through at.
              run.bunny.setRadius(entry / run.bunny.unit);
              run.enterRoom(node.index);
            }
            const next = graph.windows[node.row + 1]!.min;
            const reach = debrisReach(run, entry);
            expect(reach, `${seed} ${c.id} path ${path.join('>')}: row ${node.row} (${node.room.name}) reaches ${reach.toFixed(1)} from ${entry.toFixed(1)}, needs ${next}`).toBeGreaterThanOrEqual(next);
            entry = next;
          }
        }
      }
    }
  });

  it('a Dash into the Roomba\'s weak point deals the Bunny\'s mass; on its front it does nothing and hurts the Bunny', () => {
    const run = make();
    // Short of its mass (a ball about 13 cm in radius: it is a flat puck), so the Dash does not break it.
    const r = massSize(ROOMBA.size, ROOMBA.health!.bulk) * 0.9;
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
    const small = faceOff(run4, 'roomba', ROOMBA.size * 2, 'front');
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

  it('a Dash too small to hurt (more than its rank\'s maxHits) deals nothing', () => {
    const { normal, boss } = HAZARD_HEALTH.maxHits;
    // An ordinary Hazard from a third of its size (27 hits), the boss's rule (6 hits) at toughness 3 from about 79 %.
    expect(dashHit(0.33, 1, 1, normal).tooSmall).toBe(true);
    expect(dashHit(0.34, 1, 1, normal).tooSmall).toBe(false);
    expect(dashHit(0.78, 1, 3, boss).tooSmall).toBe(true);
    expect(dashHit(0.8, 1, 3, boss).tooSmall).toBe(false);
    const run = make();
    const h = faceOff(run, 'roomba', ROOMBA.size * 0.2, 'rear');
    const seen: boolean[] = [];
    run.events.on('hazardDamaged', (e) => seen.push(e.tooSmall));
    dashInto(run);
    expect(seen).toEqual([true]);
    expect(h.health!.damage).toBe(0);
  });

  it('the start Room\'s Roomba can be hurt before the Bunny leaves: its flat body is lighter than a ball its size', () => {
    const run = make();
    const window = run.floor!.graph.windows[1]!;
    const h = run.hazards.spawn('roomba', run.bunny.x + 400, run.bunny.z);
    const hp = h.health!;
    // A 34 cm puck 10 cm tall: about 0.44 of a 17 cm ball, the mass of a ball about 13 cm in radius.
    expect(hp.size).toBeCloseTo(massSize(ROOMBA.size, discBulk(ROOMBA.height, ROOMBA.size)));
    expect(hp.size).toBeGreaterThan(12.5);
    expect(hp.size).toBeLessThan(13.5);
    // A Dash first hurts it inside the window of the Doors out of the start Room (3–4.8 cm), not on waking.
    const reach = dashReachRadius(hp.size, hp.toughness, hp.maxHits) / run.unit;
    expect(reach).toBeGreaterThan(run.bunny.radius);
    expect(reach).toBeGreaterThan(window.min);
    expect(reach).toBeLessThan(window.max * 0.92);
    // At the Doors' maximum a Dash into its rear lands: many Dashes, but the pips count down.
    const run2 = make();
    const roomba = faceOff(run2, 'roomba', window.max / run2.unit, 'rear');
    const seen: boolean[] = [];
    run2.events.on('hazardDamaged', (e) => seen.push(e.tooSmall));
    const before = healthDashes(run2.bunny.radius, roomba.health!)!;
    expect(before).toBeGreaterThan(HAZARD_HEALTH.pipCap);
    expect(before).toBeLessThanOrEqual(HAZARD_HEALTH.maxHits.normal);
    dashInto(run2);
    expect(seen).toEqual([false]);
    expect(roomba.health!.damage).toBeCloseTo(run2.bunny.radius ** 3);
    expect(healthDashes(run2.bunny.radius, roomba.health!)).toBe(before - 1);
  });

  // One case per seed, so each keeps within the default test timeout.
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))('in the opened-up Boss Room, a big Bunny enters and the boss arrives on floor that joins the rest (s%i)', (n) => {
    const run = createRun(new EventBus(), { seed: `s${n}`, characterId: 'lint' }, { hazards: true, pickups: false, abilities: false });
    run.bunny.setRadius(45);
    run.enterRoom(run.floor!.roomCount - 1);
    // Only the outer walls: no doorway squeezes the Bunny but the front door.
    expect(run.house.doorways).toHaveLength(1);
    const bunnyFloor = mainFloor(run.house, run.bunny.radius * 1.05)!;
    expect(bunnyFloor(run.bunny.x, run.bunny.z, 0), `s${n} entry`).toBe(true);
    for (let i = 0; i < 60 * 8 && !run.hazards.hazards.some((h) => h.def.boss); i++) run.update(1 / 60);
    const boss = run.hazards.hazards.find((h) => h.def.boss)!;
    expect(boss, `s${n} boss`).toBeDefined();
    // A Bunny big enough to absorb it can reach it where it arrives.
    const absorbR = absorbRadiusFor(ROBOVAC_9000.size, run.bunny.stats.get('absorbRatio'));
    expect(mainFloor(run.house, absorbR * 1.05)!(boss.x, boss.z, ROBOVAC_9000.contactRadius), `s${n} boss`).toBe(true);
  });

  it('the boss never arrives off the main floor: with no spot on it this tick, it waits', () => {
    const run = createRun(new EventBus(), { seed: 's1', characterId: 'lint' }, { hazards: true, pickups: false, abilities: false });
    run.bunny.setRadius(45);
    run.enterRoom(run.floor!.roomCount - 1);
    const director = getHazardDirector(run)!;
    const real = director.findSpot.bind(director);
    // A search tied to the main floor finds nothing; an unconstrained one would find a spot (in a pocket).
    const calls: boolean[] = [];
    director.findSpot = (r, radius, height, inner, outer, zones, also) => {
      calls.push(!!also);
      return also ? null : real(r, radius, height, inner, outer, zones);
    };
    expect(director.spawnBoss(run, run.hazards)).toBeNull();
    expect(run.hazards.hazards.some((h) => h.def.boss)).toBe(false);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(Boolean)).toBe(true);
    // Once the main floor has a spot again, it arrives there.
    director.findSpot = real;
    const boss = director.spawnBoss(run, run.hazards)!;
    expect(boss).not.toBeNull();
    const absorbR = absorbRadiusFor(ROBOVAC_9000.size, run.bunny.stats.get('absorbRatio'));
    expect(mainFloor(run.house, absorbR * 1.05)!(boss.x, boss.z, ROBOVAC_9000.contactRadius)).toBe(true);
  });

  it('the boss takes its toughness in Dashes at equal size; its defeat opens the front door and going through wins the Run', () => {
    const run = make();
    run.enterRoom(run.floor!.roomCount - 1);
    const boss = faceOff(run, 'robovac_9000', ROBOVAC_9000.size, 'front');
    const T = HAZARD_HEALTH.toughness.boss;
    expect(boss.health!.max).toBeCloseTo(hazardMaxHealth(ROBOVAC_9000.size, T));
    const ended: string[] = [];
    run.events.on('runEnded', (e) => ended.push(e.reason));
    let doorOpened = false;
    run.events.on('exitOpened', () => (doorOpened = true));
    const unplugged: string[] = [];
    run.events.on('bossDefeated', (e) => unplugged.push(`defeated:${e.how}`));
    run.events.on('hubUnplugged', (e) => unplugged.push(`hub:${e.how}`));
    // A toughness of 3.5 takes 4 Dashes.
    const dashes = Math.ceil(T);
    for (let i = 1; i <= dashes; i++) {
      // Stunned: its whole body is a weak point.
      run.hazards.status.stun(boss, 5, 'wall');
      run.bunny.teleport(boss.x, boss.z + (ROBOVAC_9000.contactRadius + ROBOVAC_9000.size) * 0.95);
      dashInto(run);
      expect(boss.dead).toBe(i === dashes);
    }
    // Breaking HOMEBASE's body unplugs the hub.
    expect(unplugged).toEqual(['defeated:broken', 'hub:broken']);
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

  it('outgrowing the boss (absorbing it at its absorb size) also unplugs the hub and opens the front door', () => {
    const run = make();
    run.enterRoom(run.floor!.roomCount - 1);
    const need = ROBOVAC_9000.size / run.bunny.stats.get('absorbRatio');
    const boss = faceOff(run, 'robovac_9000', ROBOVAC_9000.size, 'front');
    run.bunny.setRadius(need * 1.01);
    run.bunny.teleport(boss.x, boss.z + (ROBOVAC_9000.contactRadius + run.bunny.radius) * 0.95);
    const order: string[] = [];
    run.events.on('bossDefeated', (e) => order.push(`defeated:${e.how}`));
    run.events.on('hubUnplugged', (e) => order.push(`hub:${e.how}`));
    run.events.on('exitOpened', () => order.push('exitOpened'));
    run.hazards.update(DT, run);
    expect(boss.dead).toBe(true);
    expect(boss.health!.damage).toBe(0);
    expect(order).toEqual(['defeated:absorbed', 'hub:absorbed', 'exitOpened']);
    expect(run.house.exit!.open).toBe(true);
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

  it('a hit that would take the Bunny below the Core ends the Run', () => {
    const run = make();
    faceOff(run, 'roomba', run.bunny.coreRealRadius * 1.01, 'front');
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
    const to = run.floor!.doors[1]!.to;
    run.passDoor(1);
    run.bunny.setRadius(12);
    run.floor!.goalProgress = run.floor!.goalTarget * 0.4;
    const s = run.toSnapshot();
    expect(s.floor).toEqual({ path: [0, to], goalProgress: run.floor!.goalProgress, goalTarget: run.floor!.goalTarget, doorOpen: false, rewarded: run.floor!.rewarded, core: run.bunny.coreRealRadius });
    expect('health' in s.bunny).toBe(false);
    const back = make({ resume: s });
    expect(back.floor?.roomIndex).toBe(to);
    expect(back.floor?.path).toEqual([0, to]);
    expect(back.house.rooms[0]!.id).toBe(run.house.rooms[0]!.id);
    expect(back.floor?.goalProgress).toBeCloseTo(run.floor!.goalProgress);
    expect(back.floor?.goalTarget).toBeCloseTo(run.floor!.goalTarget);
    expect(back.bunny.radius).toBeCloseTo(12);
    expect(back.bunny.x).toBeCloseTo(run.bunny.x);
    expect(back.bunny.coreRealRadius).toBe(run.bunny.coreRealRadius);
  });

  it('a Cactus Spine Dash that lands on a weak point stuns the Roomba, even when only the Hazard update sees the contact', () => {
    const run = make({ trinkets: ['cactus_spine'] });
    const h = faceOff(run, 'roomba', massSize(ROOMBA.size, ROOMBA.health!.bulk) * 0.9, 'rear');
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
    b.coreRealRadius = 0; // as in a big-unit Area, where the radius floor is above the lethal size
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
