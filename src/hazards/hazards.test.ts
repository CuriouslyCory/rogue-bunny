import { HAZARD_HEALTH } from '../data/massHealth';
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { Rng } from '../core/rng';
import { AREA_BOSSES, bossAbsorbRadius, bossArrivalRadius, bossPace, DIRECTOR, DIRECTOR_EXCLUDE, quietRadius, ROBOVAC_9000, ROOMBA, UPRIGHT_VACUUM } from '../data/hazards';
import { AREAS } from '../data/areas';
import { AREA_ORDER, nextArea } from '../world/types';
import type { RoboVac9000 } from './robovac';
import { getTier, MAX_TIER, TIERS } from '../data/tiers';
import { TUNING } from '../data/tuning';
import { Run } from '../game/run';
import { stepBunnyMovement } from '../systems/movement';
import { NO_INPUT } from '../core/input';
import { absorbRadiusFor, bunnyHitShare, hazardFloorFree, suctionFalloff, suctionReachFor, suctionSpeed, yawOf } from './common';
import { areaQuiet, hazardBudget, pickHazardType, spawnInterval, spawnRing, spawnWeights } from './director';
import { puddleScale } from './mop';
import { planShed } from './shed';
import { inCone, type UprightVacuum } from './uprightVacuum';
import type { SprayBottle } from './sprayBottle';
import { onScreen, spawnView } from '../systems/camera';
import { installGameplay } from '../game/assembly';

/** Bosses and their summons (still spawned in a quiet Area). */
const isBoss = (id: string) => DIRECTOR_EXCLUDE.includes(id);

const makeRun = (seed = 'hazards') => {
  const events = new EventBus();
  const run = new Run(events, { seed, characterId: 'lint' });
  return { events, run };
};

/** A House Run moved to the Floor's Boss Room (the whole House, where the Robo-Vac 9000 lives). */
const makeBossRoomRun = (seed = 'hazards') => {
  const made = makeRun(seed);
  made.run.enterRoom(made.run.floor!.roomCount - 1);
  return made;
};

/** Turns a Hazard to face the Bunny, so its contact lands off any weak point (front bumper). */
const faceBunny = (run: Run, h: { x: number; z: number }) => {
  (h as { yaw?: number }).yaw = yawOf(run.bunny.x - h.x, run.bunny.z - h.z);
};

/** Moves the Bunny to an open floor spot (not under furniture) so Hazards can reach it. */
function moveToOpenFloor(run: Run): void {
  const bd = run.house.bounds;
  for (let x = bd.minX + 80; x < bd.maxX - 80; x += 20) {
    for (let z = bd.minZ + 80; z < bd.maxZ - 80; z += 20) {
      if (hazardFloorFree(run.house, x, z, 90, 500)) {
        run.bunny.x = run.bunny.prevX = x;
        run.bunny.z = run.bunny.prevZ = z;
        return;
      }
    }
  }
  throw new Error('no open floor');
}

describe('spawn director tables', () => {
  it('ramps the alive budget and spawn rate within a Tier', () => {
    expect(hazardBudget(1, 0)).toBe(DIRECTOR.tiers[0]!.budget[0]);
    expect(hazardBudget(1, 1)).toBe(DIRECTOR.tiers[0]!.budget[1]);
    expect(spawnInterval(1, 1)).toBeLessThan(spawnInterval(1, 0));
    for (let t = 1; t < MAX_TIER; t++) expect(hazardBudget(t + 1, 0)).toBeGreaterThanOrEqual(hazardBudget(t, 0));
  });

  it('house spawn tables bring Hazards in at their Tier and never pick the boss', () => {
    expect(Object.keys(spawnWeights(1, {})).sort()).toEqual(['lint_roller', 'roomba']);
    expect(Object.keys(spawnWeights(2, {}))).toContain('broom');
    expect(Object.keys(spawnWeights(3, {}))).toContain('mop');
    expect(Object.keys(spawnWeights(4, {}))).toContain('upright_vacuum');
    for (let t = 1; t <= MAX_TIER; t++) expect(Object.keys(spawnWeights(t, {}))).not.toContain('robovac_9000');
  });

  it('respects per-type caps and the budget', () => {
    expect(spawnWeights(1, { roomba: 1 }).roomba).toBe(0);
    expect(spawnWeights(1, { roomba: 1 }).lint_roller).toBeGreaterThan(0);
    const rng = new Rng('pick');
    expect(pickHazardType(1, 0, { roomba: 1 }, rng)).toBeNull(); // budget 1 at Tier 1 start
    expect(pickHazardType(1, 1, { roomba: 1 }, rng)).toBe('lint_roller');
    expect(pickHazardType(1, 1, { roomba: 1, lint_roller: 1 }, rng)).toBeNull();
    // The boss and its minis do not use up the budget.
    expect(pickHazardType(5, 0, { robovac_9000: 1, mini_roomba: 4 }, rng)).not.toBeNull();
  });

  it('spawns outside the view', () => {
    const [inner, outer] = spawnRing(100, ROOMBA.size);
    expect(inner).toBeGreaterThan(100 + ROOMBA.size);
    expect(outer).toBeGreaterThan(inner);
  });
});

describe('damage and i-frames', () => {
  it('blocks damage during invulnerability, then allows it again', () => {
    const { run, events } = makeRun();
    const b = run.bunny;
    b.setRadius(10);
    const hits: number[] = [];
    events.on('bunnyDamaged', (e) => hits.push(e.radius));
    expect(b.damage(0.1, 'test')).toBe(true);
    expect(b.damage(0.1, 'test')).toBe(false);
    for (let t = 0; t < TUNING.invulnerability + 0.05; t += 1 / 60) stepBunnyMovement(b, NO_INPUT, 1 / 60);
    expect(b.damage(0.1, 'test')).toBe(true);
    // Mass is health: each landed hit sheds 10 % of the volume.
    expect(hits).toHaveLength(2);
    expect(hits[0]).toBeCloseTo(10 * Math.cbrt(0.9));
    expect(hits[1]).toBeCloseTo(10 * Math.cbrt(0.81));
    expect(b.radius).toBeCloseTo(hits[1]!);
  });

  it('ends the Run as died when a hit would leave the Bunny below the lethal radius', () => {
    const { run, events } = makeRun();
    let died = '';
    events.on('bunnyDied', (e) => (died = e.source));
    run.bunny.setRadius(run.bunny.coreRealRadius / run.bunny.unit + 0.01);
    expect(run.bunny.wouldDie(0.1)).toBe(true);
    run.bunny.damage(0.1, 'roomba');
    expect(run.bunny.alive).toBe(false);
    expect(died).toBe('roomba');
    expect(run.ended).toBe(true);
    expect(run.endReason).toBe('died');
  });
});

describe('absorbing Hazards', () => {
  it('damages a small Bunny; a Roomba (Hazard health) is never absorbed by size, an inherited Hazard is', () => {
    const { run, events } = makeRun();
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(10);
    const h = run.hazards.spawn('roomba', b.x + b.radius + ROOMBA.size - 1, b.z);
    faceBunny(run, h);
    const share = bunnyHitShare(b, ROOMBA.size, ROOMBA.damage);
    run.update(1 / 60);
    // Mass is health: the hit sheds the Roomba's hit share of the Bunny's volume.
    expect(b.radius).toBeCloseTo(10 * Math.cbrt(1 - share));
    expect(h.dead).toBeFalsy();

    const absorbed: string[] = [];
    events.on('hazardAbsorbed', (e) => absorbed.push(e.defId));
    b.setRadius(absorbRadiusFor(ROOMBA.size, b.stats.get('absorbRatio')) + 0.5);
    h.x = b.x + b.radius;
    h.z = b.z;
    run.update(1 / 60);
    expect(absorbed).toEqual([]);
    expect(run.hazards.count('roomba')).toBe(1);


    // A Hazard without health keeps the inherited rule: a big enough Bunny absorbs it.
    const fresh = makeRun();
    moveToOpenFloor(fresh.run);
    const b2 = fresh.run.bunny;
    const absorbed2: string[] = [];
    fresh.events.on('hazardAbsorbed', (e) => absorbed2.push(e.defId));
    // (The Neighborhood's Sprinkler: every House Hazard has health now.)
    const bottle = fresh.run.hazards.spawn('sprinkler', b2.x + 300, b2.z);
    expect(bottle.health).toBeUndefined();
    b2.setRadius(absorbRadiusFor(bottle.size, b2.stats.get('absorbRatio')) + 0.5);
    const r0 = b2.radius;
    bottle.x = b2.x + b2.radius;
    bottle.z = b2.z;
    fresh.run.update(1 / 60);
    expect(absorbed2).toEqual(['sprinkler']);
    expect(fresh.run.hazards.count('sprinkler')).toBe(0);
    expect(fresh.run.hazardsAbsorbed).toBe(1);
    expect(b2.radius).toBeGreaterThan(r0);
  });

  it('the Robo-Vac 9000 takes one Dash per stun-cut hit (never shrinking), and Breaks open the front door', () => {
    const { run, events } = makeBossRoomRun();
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(ROBOVAC_9000.size);
    const boss = run.hazards.spawn('robovac_9000', b.x + 200, b.z) as RoboVac9000;
    const T = HAZARD_HEALTH.toughness.boss;
    expect(boss.health?.toughness).toBe(T);
    const damage: number[] = [];
    const order: string[] = [];
    events.on('hazardDamaged', (e) => damage.push(e.damage));
    events.on('hazardAbsorbed', (e) => order.push(`absorbed:${e.defId}`));
    events.on('hazardBroken', (e) => order.push(`broken:${e.defId}`));
    events.on('bossDefeated', () => order.push('bossDefeated'));
    events.on('exitOpened', () => order.push('exitOpened'));
    const r0 = b.radius;
    // A toughness of 3.5 takes 4 Dashes.
    const dashes = Math.ceil(T);
    for (let i = 1; i <= dashes; i++) {
      run.hazards.status.stun(boss, 2, 'wall');
      expect(boss.hittable).toBe(true);
      boss.x = b.x + b.radius + ROBOVAC_9000.contactRadius - 2;
      boss.z = b.z;
      b.dashTime = TUNING.dashDuration;
      b.dashCount++;
      run.hazards.update(1 / 60, run);
      // The same Dash never hits twice.
      boss.x = b.x + b.radius + ROBOVAC_9000.contactRadius - 2;
      boss.z = b.z;
      b.dashTime = TUNING.dashDuration;
      run.hazards.update(1 / 60, run);
      expect(damage).toHaveLength(i);
      expect(boss.size).toBe(ROBOVAC_9000.size);
      // A landed Dash cuts the stun short (one Hit per stun, as before).
      if (i < dashes) expect(boss.hittable).toBe(false);
    }
    for (const d of damage) expect(d).toBeCloseTo(r0 ** 3);
    expect(boss.dead).toBe(true);
    expect(order).toEqual(['broken:robovac_9000', 'bossDefeated', 'exitOpened']);
    expect(run.isAreaCleared('house')).toBe(true);
    expect(b.radius).toBe(r0);
  });

  it('slows a boss against a Bunny below its pace Tier, and lands no contact damage right after a hit', () => {
    expect(bossPace('robovac_9000', getTier(5).minRadius)).toBe(1);
    expect(bossPace('robovac_9000', getTier(5).minRadius * 2)).toBe(1);
    expect(bossPace('robovac_9000', getTier(5).minRadius * 0.8)).toBeCloseTo(0.8);
    expect(bossPace('roomba', 1)).toBe(1);

    const { run } = makeBossRoomRun();
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(36);
    const boss = run.hazards.spawn('robovac_9000', b.x + 200, b.z) as RoboVac9000;
    boss.abilityStun(run, 2, 'amass');
    expect(boss.hittable).toBe(true);
    // A Dash into the stunned boss lands a hit and cuts the stun short.
    boss.x = b.x + b.radius + ROBOVAC_9000.contactRadius - 2;
    boss.z = b.z;
    b.dashTime = TUNING.dashDuration;
    b.dashCount++;
    run.hazards.update(1 / 60, run);
    expect(boss.health!.damage).toBeGreaterThan(0);
    expect(boss.hittable).toBe(false);
    // Recovered, but still inside the grace: touching it does nothing.
    run.hazards.status.clear(boss);
    boss.state = 'hunt';
    b.dashTime = 0;
    b.invulnerable = 0;
    const r0 = b.radius;
    boss.onContact(run);
    expect(b.radius).toBe(r0);
    boss.hitGrace = 0;
    boss.onContact(run);
    expect(b.radius).toBeLessThan(r0);
  });

  it('brings the boss in short of its absorb radius (on the Floor: with the Boss Room), and goes quiet near the next boss', () => {
    const { run, events } = makeRun();
    installGameplay(run);
    moveToOpenFloor(run);
    const b = run.bunny;
    const ratio = b.stats.get('absorbRatio');
    const arrival = bossArrivalRadius('house', ratio);
    expect(arrival).toBeCloseTo(AREA_BOSSES.house.lead! * absorbRadiusFor(ROBOVAC_9000.size, ratio));
    expect(arrival).toBeLessThan(absorbRadiusFor(ROBOVAC_9000.size, ratio));
    // The grow path stays open: the house goes quiet well after its own boss can be absorbed.
    for (const a of AREA_ORDER) {
      if (!nextArea(a) || !Number.isFinite(AREA_BOSSES[a].size)) continue;
      expect(quietRadius(a, ratio), a).toBeGreaterThan(bossAbsorbRadius(a, ratio) * AREAS[a].unit * 1.2);
    }
    // On the Floor the boss never comes to a Feeding Room, whatever the Bunny's size...
    run.bunny.coreRealRadius = 0;
    let spawned = -1;
    events.on('bossSpawned', () => (spawned = run.time));
    b.setRadius(arrival * 1.01);
    for (let i = 0; i < 60 * 6; i++) run.update(1 / 60);
    expect(spawned).toBe(-1);
    // ...but arrives `arrivalDelay` s after the Boss Room is entered.
    run.enterRoom(run.floor!.roomCount - 1);
    moveToOpenFloor(run);
    const entered = run.time;
    for (let i = 0; i < 60 * (AREA_BOSSES.house.arrivalDelay + 1) && spawned < 0; i++) run.update(1 / 60);
    expect(spawned).toBeGreaterThan(0);
    expect(spawned - entered).toBeCloseTo(AREA_BOSSES.house.arrivalDelay, 0);

    // Close to the Street Sweeper's arrival size: no more Debris tops up and no Hazards spawn.
    expect(areaQuiet(run)).toBe(false);
    b.setRadius(quietRadius('house', ratio) + 1);
    expect(areaQuiet(run)).toBe(true);
    // Shedding below it never turns spawning back on.
    b.setRadius(quietRadius('house', ratio) * 0.8);
    expect(areaQuiet(run)).toBe(true);
    for (const h of run.hazards.hazards) if (!h.def.boss) h.dead = true;
    run.update(1 / 60);
    const debris = run.debris.count;
    let spawns = 0;
    events.on('hazardSpawned', (e) => {
      if (!isBoss(e.defId)) spawns++;
    });
    for (let i = 0; i < 60 * 20; i++) run.update(1 / 60);
    expect(spawns).toBe(0);
    expect(run.debris.count).toBeLessThanOrEqual(debris);
  });

  it('opens the front door when the Robo-Vac 9000 is absorbed, and rolling through it wins the Run', () => {
    const { run, events } = makeBossRoomRun();
    moveToOpenFloor(run);
    const b = run.bunny;
    const order: string[] = [];
    events.on('bossDefeated', () => order.push('bossDefeated'));
    events.on('exitOpened', () => order.push('exitOpened'));
    events.on('areaEntered', (e) => order.push(`areaEntered:${e.area}`));
    events.on('runEnded', (e) => order.push(`runEnded:${e.reason}`));
    // Its health is `absorbable`: a Bunny at its absorb size still outgrows it.
    b.setRadius(absorbRadiusFor(ROBOVAC_9000.size, b.stats.get('absorbRatio')) + 1);
    run.hazards.spawn('robovac_9000', b.x + b.radius, b.z);
    run.update(1 / 60);
    expect(order).toEqual(['bossDefeated', 'exitOpened']);
    expect(run.ended).toBe(false);
    expect(run.isAreaCleared('house')).toBe(true);
    expect(run.house.obstacles.some((o) => o.id === run.house.exit!.obstacleId)).toBe(false);

    // Rolling into the open front door ends the Run as a victory (the House is the whole first build).
    const exit = run.house.exit!.rect;
    b.teleport((exit.minX + exit.maxX) / 2 - run.house.exit!.dir.x * b.radius * 0.4, (exit.minZ + exit.maxZ) / 2);
    run.update(1 / 60);
    expect(order).toEqual(['bossDefeated', 'exitOpened', 'runEnded:victory']);
    expect(run.ended).toBe(true);
    expect(run.endReason).toBe('victory');
    expect(run.area).toBe('house');
  });

  it('makes every Hazard absorbable by the end of the Tier ladder (except the boss at full size)', () => {
    const top = TIERS[TIERS.length - 1]!.minRadius;
    for (const id of ['roomba', 'lint_roller', 'spray_bottle', 'mop', 'upright_vacuum']) {
      const { run } = makeRun();
      moveToOpenFloor(run);
      const h = run.hazards.spawn(id, run.bunny.x + 200, run.bunny.z);
      expect(absorbRadiusFor(h.size, 0.7)).toBeLessThan(top);
    }
  });
});

describe('suction', () => {
  it('falls off linearly from the Hazard edge to its reach', () => {
    expect(suctionFalloff(5, 10, 30)).toBe(1);
    expect(suctionFalloff(10, 10, 30)).toBe(1);
    expect(suctionFalloff(20, 10, 30)).toBeCloseTo(0.5);
    expect(suctionFalloff(30, 10, 30)).toBe(0);
    expect(suctionFalloff(50, 10, 30)).toBe(0);
  });

  it('scales with suctionMultiplier and stays escapable', () => {
    expect(suctionReachFor(16, 1.5)).toBeGreaterThan(16);
    expect(suctionSpeed(100, 0.4, 1, 1.5, false)).toBeCloseTo(60);
    expect(suctionSpeed(100, 0.4, 1, 1.5, true)).toBeLessThan(60);
    expect(suctionSpeed(100, ROOMBA.suctionStrength, 1, 1.5, false)).toBeLessThan(100);
  });

  it('cone test for the Upright Vacuum', () => {
    expect(inCone(0, 0, 0, 0.5, 100, 0, 50)).toBe(true);
    expect(inCone(0, 0, 0, 0.5, 100, 50, 0)).toBe(false);
    expect(inCone(0, 0, 0, 0.5, 100, 0, -50)).toBe(false);
    expect(inCone(0, 0, 0, 0.5, 100, 0, 120)).toBe(false);
  });
});

describe('mass shedding and wet trail', () => {
  it('splits shed volume into absorbable pieces that give it back', () => {
    const plan = planShed(10, 0.08, 0.7);
    expect(plan.newRadius).toBeLessThan(10);
    expect(plan.pieceSize).toBeLessThanOrEqual(plan.newRadius * 0.7);
    const regained = plan.pieces * TUNING.growthFactor * plan.pieceSize ** 3;
    expect(regained).toBeGreaterThanOrEqual(plan.volume * 0.95);
  });

  it('fades puddles out at the end of their life', () => {
    expect(puddleScale(0, 7, 0.4)).toBe(1);
    expect(puddleScale(5.6, 7, 0.4)).toBeCloseTo(0.5);
    expect(puddleScale(7, 7, 0.4)).toBe(0);
  });
});

describe('roguelike hooks', () => {
  it('does not pull a hidden Bunny (Dust Cloud)', () => {
    const { run } = makeRun();
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(3);
    run.hazards.spawn('roomba', b.x + ROOMBA.size + b.radius + 4, b.z);
    b.hiddenFromHazards = true;
    const x0 = b.x;
    run.hazards.update(1 / 60, run);
    expect(b.x).toBe(x0);
    b.hiddenFromHazards = false;
    run.hazards.update(1 / 60, run);
    expect(b.x).toBeGreaterThan(x0);
  });

  it('a stunned Hazard neither moves nor hurts', () => {
    const { run } = makeRun();
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(5);
    const h = run.hazards.spawn('roomba', b.x + 200, b.z);
    run.hazards.status.stun(h, 1, 'perk');
    const [x0, z0] = [h.x, h.z];
    run.hazards.update(1 / 60, run);
    expect([h.x, h.z]).toEqual([x0, z0]);
    h.x = b.x + b.radius + ROOMBA.size - 1;
    faceBunny(run, h);
    run.hazards.update(1 / 60, run);
    expect(b.radius).toBe(5);
  });

  it('backs off after a hit instead of pinning the Bunny (no repeat hit when i-frames end)', () => {
    for (const id of ['roomba', 'mop', 'upright_vacuum']) {
      const { run } = makeRun(`recoil-${id}`);
      moveToOpenFloor(run);
      const b = run.bunny;
      b.setRadius(8);
      const h = run.hazards.spawn(id, b.x + b.radius + 10, b.z);
      h.x = b.x + b.radius + h.size - 2;
      faceBunny(run, h);
      run.hazards.update(1 / 60, run);
      const hit = b.radius;
      expect(hit, id).toBeLessThan(8);
      const d0 = Math.hypot(h.x - b.x, h.z - b.z);
      // Hold the Bunny in place (as if against a wall) until the i-frames run out.
      const [bx, bz] = [b.x, b.z];
      for (let i = 0; i < 70; i++) {
        b.x = bx;
        b.z = bz;
        b.invulnerable = Math.max(0, b.invulnerable - 1 / 60);
        run.hazards.update(1 / 60, run);
      }
      expect(b.invulnerable).toBe(0);
      expect(b.radius, id).toBe(hit);
      expect(Math.hypot(h.x - b.x, h.z - b.z)).toBeGreaterThan(d0);
    }
  });

  it('the Upright Vacuum cuts out after a hit, which sheds its hit share (weight 1)', () => {
    const { run } = makeRun('vacuum-hit');
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(10);
    const h = run.hazards.spawn('upright_vacuum', b.x + b.radius + UPRIGHT_VACUUM.size - 2, b.z) as UprightVacuum;
    h.state = 'on';
    // Its intake towards the Bunny (its rear and sides are its weak point, where contact never hurts).
    h.yaw = yawOf(b.x - h.x, b.z - h.z);
    const share = bunnyHitShare(b, h.size, UPRIGHT_VACUUM.damage);
    run.hazards.update(1 / 60, run);
    expect(b.radius).toBeCloseTo(10 * Math.cbrt(1 - share));
    expect(UPRIGHT_VACUUM.damage).toBe(1);
    expect(h.state).toBe('off');
  });

  it('a Spray Bottle only shoots from on screen', () => {
    const { run } = makeRun('spray-screen');
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(10);
    const view = spawnView(run);
    // Straight below the Bunny (towards the camera) and in range, but off the bottom of the screen.
    const below = run.hazards.spawn('spray_bottle', b.x, b.z + view.distance * 0.6) as SprayBottle;
    below.yaw = Math.PI; // already aimed at the Bunny
    expect(onScreen(run, below.x, below.z)).toBe(false);
    for (let i = 0; i < 120; i++) run.hazards.update(1 / 60, run);
    expect(below.state).toBe('idle');
    const above = run.hazards.spawn('spray_bottle', b.x, b.z - view.distance * 0.4) as SprayBottle;
    above.yaw = 0;
    for (let i = 0; i < 30; i++) run.hazards.update(1 / 60, run);
    expect(above.state).not.toBe('idle');
  });

  it('a blocked hit (Bubble Wrap) does not stick or shed', () => {
    const { run, events } = makeRun();
    installGameplay(run);
    moveToOpenFloor(run);
    const b = run.bunny;
    b.setRadius(4);
    b.shield = 1;
    let shed = 0;
    events.on('bunnyShed', () => shed++);
    run.hazards.spawn('lint_roller', b.x + b.radius + 5, b.z);
    run.hazards.update(1 / 60, run);
    expect(b.radius).toBe(4);
    expect(b.rooted).toBe(0);
    expect(shed).toBe(0);
  });
});

describe('director in a headless Run', () => {
  it('spawns the Room\'s Hazards after its grace period and brings the boss only in the Boss Room', () => {
    const { run, events } = makeRun('director');
    installGameplay(run);
    const spawned: string[] = [];
    let boss = 0;
    events.on('hazardSpawned', (e) => spawned.push(e.defId));
    events.on('bossSpawned', () => boss++);
    for (let i = 0; i < 60 * 40 && !run.ended; i++) run.update(1 / 60);
    expect(spawned.length).toBeGreaterThan(0);
    // The start Room's own spawn table (its teaching Micro Roomba first, then Roombas), not the House's Tier tables.
    const table = run.floor!.room.hazards;
    expect(spawned[0]).toBe(table.first?.[0]);
    expect(new Set(spawned)).toEqual(new Set([...(table.first ?? []), ...Object.keys(table.types)]));
    expect(boss).toBe(0);

    // Growing to the boss's Tier in a Feeding Room does not bring it; the Boss Room does.
    run.bunny.coreRealRadius = 0;
    run.bunny.setRadius(getTier(5).minRadius * 1.02);
    for (let i = 0; i < 60 * (AREA_BOSSES.house.arrivalDelay + 1) && !run.ended; i++) run.update(1 / 60);
    expect(run.tier).toBe(5);
    expect(boss).toBe(0);
    run.enterRoom(run.floor!.roomCount - 1);
    for (let i = 0; i < 60 * (AREA_BOSSES.house.arrivalDelay + 1) && !run.ended; i++) run.update(1 / 60);
    expect(boss).toBe(1);
    expect(run.hazards.count('robovac_9000')).toBe(1);
  });
});
