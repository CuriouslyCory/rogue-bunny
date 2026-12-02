/**
 * Trinkets and set bonuses (docs/design.md, "Trinkets (this Run only)"), through createRun: one test
 * per Trinket and per set bonus, plus the sources (Stash pick and its reroll, Ambush reward, Lint
 * Trader), the unlocks that widen the pool, and Resume.
 */
import { describe, expect, it } from 'vitest';
import { EventBus, type GameEvents } from '../core/events';
import { HOUSE_FLOOR, type RoomKind } from '../data/floor';
import { ROOMBA } from '../data/hazards';
import { TRADER } from '../data/trader';
import { SET_BONUS_COUNT, TRINKET_EFFECTS as FX, TRINKET_TAGS, TRINKETS } from '../data/trinkets';
import { createRun, registerGameplayContent } from '../game/assembly';
import type { Run, RunConfig } from '../game/run';
import type { Hazard } from '../hazards';
import type { BaseHazard } from '../hazards/base';
import { hazardFloorFree } from '../hazards/common';
import { dashHit } from '../hazards/health';
import { bodyRadius } from '../hazards/readout';
import { isStunned } from '../hazards/status';
import { Rng } from '../core/rng';
import { UNLOCKS, trinketUnlock } from '../data/unlocks';
import { upgradeModifiers } from '../meta/upgrades';
import { magnetSystem } from '../systems/absorb';
import { availableTrinkets, trinketRegistry } from './index';
import { installTrinkets } from './system';

registerGameplayContent();

const DT = 1 / 60;
const make = (over: Partial<RunConfig> = {}): Run => createRun(new EventBus(), { seed: 'trinkets', characterId: 'lint', ...over }, { hazards: false, pickups: false, abilities: false });

function record<K extends keyof GameEvents>(run: Run, name: K): Array<GameEvents[K]> {
  const out: Array<GameEvents[K]> = [];
  run.events.on(name, (e) => out.push(e));
  return out;
}

/** Open floor in the current layout with room for a disc of `radius` (the Boss Room, the whole House, if the Room has none). */
function openSpot(run: Run, radius: number): { x: number; z: number } {
  for (let pass = 0; pass < 2; pass++) {
    const bd = run.house.bounds;
    for (let x = bd.minX + radius + 20; x < bd.maxX - radius - 20; x += 10) {
      for (let z = bd.minZ + radius + 20; z < bd.maxZ - radius - 20; z += 10) {
        if (hazardFloorFree(run.house, x, z, radius, 500)) return { x, z };
      }
    }
    run.enterRoom(run.floor!.roomCount - 1);
  }
  throw new Error('no open floor');
}

/** A Roomba facing +Z on open floor, the Bunny at `radius` (Debris cleared so nothing else is absorbed). */
function roomba(run: Run, radius = ROOMBA.size * 0.9): Hazard & { yaw: number } {
  run.bunny.setRadius(radius);
  const spot = openSpot(run, ROOMBA.size * 6 + radius * 3);
  const h = run.hazards.spawn('roomba', spot.x, spot.z) as Hazard & { yaw: number };
  h.yaw = 0;
  run.debris.clear();
  return h;
}

/** Puts the Bunny touching `h` at `deg` degrees off its facing (0: its front, 180: its rear). */
function touch(run: Run, h: Hazard & { yaw: number }, deg: number): void {
  const a = h.yaw + (deg * Math.PI) / 180;
  const d = (bodyRadius(h) + run.bunny.radius) * 0.95;
  run.bunny.teleport(h.x + Math.sin(a) * d, h.z + Math.cos(a) * d);
  run.bunny.invulnerable = 0;
}

/** Starts a Dash this tick (as the movement System does). */
function dash(run: Run): void {
  run.bunny.dashTime = 0.2;
  run.bunny.dashCount++;
}

/** One HazardManager tick: Hazards update and Bunny contact resolves. */
const contact = (run: Run) => run.hazards.update(DT, run);

/** A second Roomba beside `h`, its edge `gap` Bunny radii from `h`'s centre, out of the Bunny's reach. */
function neighbour(run: Run, h: Hazard, gap = 1): Hazard {
  const o = run.hazards.spawn('roomba', 0, 0);
  o.x = h.x + bodyRadius(h) + bodyRadius(o) + run.bunny.radius * gap;
  o.z = h.z;
  return o;
}

const dashDamage = (run: Run, h: Hazard) => dashHit(run.bunny.radius, h.health!.size, h.health!.toughness).damage;

describe('Trinket content', () => {
  it('registers eight starting Trinkets over four tags, three per tag, and four more the unlocks add', () => {
    make();
    const all = trinketRegistry.all();
    expect(all).toHaveLength(12);
    for (const t of all) {
      expect(t.tags.length === 1 || t.tags.length === 2, t.id).toBe(true);
      expect(['common', 'rare', 'epic']).toContain(t.rarity);
    }
    // A fresh save's pool: every set bonus reachable, and a Stash always has three to offer.
    const starting = all.filter((t) => !trinketUnlock(t.id));
    expect(starting).toHaveLength(8);
    for (const tag of TRINKET_TAGS) expect(starting.filter((t) => t.tags.includes(tag)).length, tag).toBe(SET_BONUS_COUNT);
    // Each unlock adds one known Trinket, a fourth to one tag.
    const added = UNLOCKS.flatMap((u) => u.trinkets);
    expect(added.sort()).toEqual(all.filter((t) => trinketUnlock(t.id)).map((t) => t.id).sort());
    for (const tag of TRINKET_TAGS) expect(added.filter((id) => (TRINKETS[id].tags as readonly string[]).includes(tag)).length, tag).toBe(1);
    // The design's examples keep their names and tags.
    expect(TRINKETS.cactus_spine.tags).toEqual(['sharp']);
    expect(TRINKETS.thumbtack.tags).toContain('sharp');
    expect(TRINKETS.fridge_magnet.tags).toContain('magnetic');
    expect(TRINKETS.aa_battery.tags).toContain('charged');
    expect(TRINKETS.chewing_gum.tags).toContain('sticky');
  });

  it('a Run takes each Trinket once, and gains a set bonus when a third shares a tag', () => {
    const run = make();
    const taken = record(run, 'trinketTaken');
    const sets = record(run, 'setBonusGained');
    expect(run.takeTrinket('thumbtack', 'stash')).toBe(true);
    expect(run.takeTrinket('thumbtack', 'trader')).toBe(false);
    run.takeTrinket('cactus_spine', 'trader');
    expect(run.hasSetBonus('sharp')).toBe(false);
    run.takeTrinket('burr', 'ambush');
    expect(run.tagCount('sharp')).toBe(3);
    expect(run.hasSetBonus('sharp')).toBe(true);
    expect(taken.map((e) => [e.trinketId, e.source])).toEqual([
      ['thumbtack', 'stash'],
      ['cactus_spine', 'trader'],
      ['burr', 'ambush'],
    ]);
    expect(sets).toEqual([{ tag: 'sharp' }]);
    expect(run.trinkets).toEqual(['thumbtack', 'cactus_spine', 'burr']);
  });
});

describe('each Trinket', () => {
  it('Thumbtack: weak points are 30° wider, so a Dash from just inside the old edge lands', () => {
    for (const has of [false, true]) {
      const run = make({ trinkets: has ? ['thumbtack'] : [] });
      const h = roomba(run);
      const hits = record(run, 'bunnyDamaged');
      // The Roomba's weak point starts 60° off its facing; 52° is outside it, inside it 15° wider.
      touch(run, h, 52);
      expect(h.inWeakPoint!(run.bunny.x, run.bunny.z, run.bunny.weakPointWiden)).toBe(has);
      dash(run);
      contact(run);
      expect(h.health!.damage > 0, `thumbtack ${has}`).toBe(has);
      // Off the weak point the Roomba's bumper lands its hit instead.
      expect(hits.length, `thumbtack ${has}`).toBe(has ? 0 : 1);
    }
    expect(FX.thumbtackWidenDeg * 2).toBe(30);
  });

  it("Cactus Spine: a Dash into a Hazard's dangerous side stuns it for 0.6 s instead of hurting the Bunny", () => {
    const run = make({ trinkets: ['cactus_spine'] });
    const h = roomba(run);
    const hits = record(run, 'bunnyDamaged');
    const stuns = record(run, 'hazardStunned');
    const r0 = run.bunny.radius;
    touch(run, h, 0);
    dash(run);
    // As in a Run's tick: the Trinket System (order 295) before the Hazards' contact (300).
    installTrinkets(run).update(DT, run);
    contact(run);
    expect(hits).toEqual([]);
    expect(run.bunny.radius).toBe(r0);
    expect(stuns.map((e) => e.hazardId)).toEqual([h.id]);
    expect(h.stunnedFor).toBeCloseTo(FX.cactusSpineStun - DT); // one status tick since
    // Without the Trinket the same Dash hurts.
    const plain = make();
    const p = roomba(plain);
    const plainHits = record(plain, 'bunnyDamaged');
    touch(plain, p, 0);
    dash(plain);
    contact(plain);
    expect(plainHits).toHaveLength(1);
  });

  it('Cactus Spine: a Hazard that first touches the dashing Bunny inside the Hazard update is stunned too', () => {
    const run = make({ trinkets: ['cactus_spine'] });
    const h = roomba(run);
    const hits = record(run, 'bunnyDamaged');
    const stuns = record(run, 'hazardStunned');
    touch(run, h, 0);
    dash(run);
    // No Trinket System tick first: the contact starts during the Hazards' update (order 300).
    contact(run);
    expect(hits).toEqual([]);
    expect(stuns.map((e) => e.hazardId)).toEqual([h.id]);
    expect(isStunned(h)).toBe(true);
  });

  it('Safety Pin: weak points 20° wider, on top of Thumbtack', () => {
    const deg = (r: Run) => (r.bunny.weakPointWiden * 180) / Math.PI;
    expect(deg(make({ trinkets: ['safety_pin'] }))).toBeCloseTo(FX.safetyPinWidenDeg);
    expect(deg(make({ trinkets: ['thumbtack', 'safety_pin'] }))).toBeCloseTo(FX.thumbtackWidenDeg + FX.safetyPinWidenDeg);
    expect(FX.safetyPinWidenDeg * 2).toBe(20);
  });

  it('Paper Clip: Tufts and scrap within 3 r are pulled in without a magnet; other Debris is not', () => {
    for (const kind of ['debris', 'scrap', 'tuft'] as const) {
      const run = make({ trinkets: ['paper_clip'] });
      const b = run.bunny;
      expect(b.stats.get('magnetRadius')).toBe(0);
      const type = run.debris.types.findIndex((t) => !t.lockedUntilTier);
      const size = b.radius * 0.2;
      const opts = kind === 'scrap' ? { size, anySize: true } : kind === 'tuft' ? { size, tuft: { volume: size ** 3, expires: run.time + 4 } } : { size };
      const d = run.debris.spawn(type, b.x + b.radius * (1 + FX.paperClipReach * 0.9), b.z, new Rng(1), opts)!;
      const x0 = d.x;
      magnetSystem.update(DT, run);
      if (kind === 'debris') expect(d.x).toBe(x0);
      else expect(d.x).toBeLessThan(x0);
    }
  });

  it('Paper Clip: scrap larger than the Bunny is pulled once its edge is within reach', () => {
    const run = make({ trinkets: ['paper_clip'] });
    const b = run.bunny;
    const type = run.debris.types.findIndex((t) => !t.lockedUntilTier);
    const size = b.radius * 2;
    // Centre beyond reach + one Bunny radius, edge inside reach.
    const gap = b.radius * (1 + FX.paperClipReach) + size * 0.9;
    const d = run.debris.spawn(type, b.x + gap, b.z, new Rng(1), { size, anySize: true })!;
    const x0 = d.x;
    magnetSystem.update(DT, run);
    expect(d.x).toBeLessThan(x0);
  });

  it('Static Sock: Dash cooldown 20% shorter; Duct Tape: knockback resistance +0.2, both within the cap', () => {
    const plain = make();
    const sock = make({ trinkets: ['static_sock'] });
    expect(sock.bunny.stats.get('dashCooldown')).toBeCloseTo(plain.bunny.stats.get('dashCooldown') * FX.staticSockCooldown);
    const tape = make({ trinkets: ['duct_tape'] });
    expect(tape.bunny.stats.get('knockbackResistance')).toBeCloseTo(plain.bunny.stats.get('knockbackResistance') + FX.ductTapeKnockback);
    const tumble = make({ characterId: 'tumble', trinkets: ['duct_tape', 'static_sock'] });
    expect(tumble.bunny.stats.get('knockbackResistance')).toBeLessThanOrEqual(tumble.bunny.stats.cap('knockbackResistance')?.max ?? 1);
    expect(tumble.bunny.stats.get('dashCooldown')).toBeGreaterThanOrEqual(tumble.bunny.stats.cap('dashCooldown')?.min ?? 0);
  });

  it('Fridge Magnet: a wider magnet pull, below the Character’s cap', () => {
    const plain = make().bunny.stats.get('magnetRadius');
    const run = make({ trinkets: ['fridge_magnet'] });
    expect(run.bunny.stats.get('magnetRadius')).toBeCloseTo(plain + FX.fridgeMagnetRadius);
    const zap = make({ characterId: 'zap', trinkets: ['fridge_magnet'] });
    expect(zap.bunny.stats.get('magnetRadius')).toBeLessThanOrEqual(zap.bunny.stats.cap('magnetRadius')!.max!);
  });

  it('AA Battery: breaking a Hazard resets the Dash', () => {
    for (const has of [false, true]) {
      const run = make({ trinkets: has ? ['aa_battery'] : [] });
      const h = roomba(run);
      run.bunny.dashCooldownLeft = 2;
      run.hazards.breakHazard(h);
      expect(run.bunny.dashCooldownLeft).toBe(has ? 0 : 2);
    }
  });

  it('Chewing Gum slows the Roomba that hit, not a nearer one of the same type', () => {
    const run = make({ trinkets: ['chewing_gum'] });
    const hitter = roomba(run);
    touch(run, hitter, 0);
    // A second Roomba overlapping the Bunny more deeply, on its weak point (its contact lands no hit).
    const near = run.hazards.spawn('roomba', 0, 0) as Hazard & { yaw: number };
    near.yaw = 0;
    const b = run.bunny;
    const d = (bodyRadius(near) + b.radius) * 0.6;
    near.x = b.x;
    near.z = b.z + d;
    expect(Math.hypot(near.x - b.x, near.z - b.z)).toBeLessThan(Math.hypot(hitter.x - b.x, hitter.z - b.z));
    const hits = record(run, 'bunnyDamaged');
    contact(run);
    expect(hits).toHaveLength(1);
    expect(hitter.slowedFor ?? 0).toBeCloseTo(FX.stickySeconds, 1);
    expect(near.slowedFor ?? 0).toBe(0);
  });

  it('Chewing Gum: a Hazard that hits the Bunny is slowed 50% for 3 s', () => {
    const run = make({ trinkets: ['chewing_gum'] });
    const h = roomba(run);
    const hits = record(run, 'bunnyDamaged');
    touch(run, h, 0);
    contact(run);
    expect(hits).toHaveLength(1);
    expect(h.slowedFor).toBeCloseTo(FX.stickySeconds, 1);
    expect(h.slowFactor).toBe(FX.stickySlow);
    // Its whole update runs at half pace.
    run.bunny.teleport(h.x + 500, h.z);
    const based = h as unknown as BaseHazard;
    const t0 = based.time;
    contact(run);
    expect(based.time - t0).toBeCloseTo(DT * FX.stickySlow);
    // Without the Trinket a hit slows nothing.
    const plain = make();
    const p = roomba(plain);
    touch(plain, p, 0);
    contact(plain);
    expect(p.slowedFor ?? 0).toBe(0);
  });

  it('Balloon: once per Room a hit pops it instead and stuns the Hazards near the Bunny; a new Room readies it again', () => {
    const run = make({ trinkets: ['balloon'] });
    const h = roomba(run);
    const pops = record(run, 'trinketTriggered');
    touch(run, h, 0);
    const r0 = run.bunny.radius;
    expect(run.bunny.damage(0.2, 'roomba')).toBe(false);
    expect(run.bunny.radius).toBe(r0);
    expect(pops).toEqual([{ trinketId: 'balloon' }]);
    expect(h.stunnedFor).toBeCloseTo(FX.balloonStun);
    run.bunny.invulnerable = 0;
    expect(run.bunny.damage(0.2, 'roomba')).toBe(true);
    run.enterRoom(1);
    run.bunny.invulnerable = 0;
    expect(run.bunny.damage(0.2, 'roomba')).toBe(false);
    expect(pops).toHaveLength(2);
  });

  it("Burr: rolling into a weak point without Dashing deals a quarter of a Dash, once a second per Hazard", () => {
    const run = make({ trinkets: ['burr'] });
    const h = roomba(run);
    const quarter = dashDamage(run, h) * FX.burrDashes;
    expect(quarter).toBeGreaterThan(0);
    touch(run, h, 180);
    contact(run);
    expect(h.health!.damage).toBeCloseTo(quarter);
    touch(run, h, 180);
    contact(run);
    expect(h.health!.damage).toBeCloseTo(quarter);
    run.time += FX.burrInterval;
    touch(run, h, 180);
    contact(run);
    expect(h.health!.damage).toBeCloseTo(quarter * 2);
    // Without the Burr, rolling into a weak point does nothing.
    const plain = make();
    const p = roomba(plain);
    touch(plain, p, 180);
    contact(plain);
    expect(p.health!.damage).toBe(0);
  });

  it('Copper Coil: breaking a Hazard stuns every other Hazard within 3 r for 1 s', () => {
    for (const has of [false, true]) {
      const run = make({ trinkets: has ? ['copper_coil'] : [] });
      const h = roomba(run);
      const near = neighbour(run, h, 1);
      const far = neighbour(run, h, FX.coilRadius + 2);
      run.hazards.breakHazard(h);
      expect(isStunned(near)).toBe(has);
      if (has) expect(near.stunnedFor).toBeCloseTo(FX.coilStun);
      expect(isStunned(far)).toBe(false);
    }
  });
});

describe('set bonuses', () => {
  it('Sharp ×3: touching a Hazard outside its weak point stuns it for 0.5 s instead of hurting the Bunny, each Hazard once every 3 s', () => {
    const run = make({ trinkets: ['thumbtack', 'cactus_spine', 'burr'] });
    expect(run.hasSetBonus('sharp')).toBe(true);
    const h = roomba(run);
    const hits = record(run, 'bunnyDamaged');
    touch(run, h, 0);
    contact(run);
    expect(hits).toEqual([]);
    expect(h.stunnedFor).toBeCloseTo(FX.sharpStun);
    // Again before it rearms: the hit lands.
    run.hazards.status.clear(h);
    touch(run, h, 0);
    contact(run);
    expect(hits).toHaveLength(1);
    // Two of a tag are not a set.
    const two = make({ trinkets: ['thumbtack', 'cactus_spine'] });
    const t = roomba(two);
    const twoHits = record(two, 'bunnyDamaged');
    touch(two, t, 0);
    contact(two);
    expect(twoHits).toHaveLength(1);
  });

  it('Magnetic ×3: absorbed Debris pulls nearby Debris in with it', () => {
    for (const has of [false, true]) {
      const run = make({ trinkets: has ? ['thumbtack', 'fridge_magnet', 'copper_coil'] : ['thumbtack', 'fridge_magnet'] });
      expect(run.hasSetBonus('magnetic')).toBe(has);
      const b = run.bunny;
      b.setRadius(10);
      const spot = openSpot(run, 80);
      b.teleport(spot.x, spot.z);
      run.debris.clear();
      const type = run.debris.types.findIndex((t) => !t.lockedUntilTier);
      const size = b.radius * 0.2;
      // One piece touching the Bunny, one beyond the magnet's reach but within the set's pull of the first.
      const a = run.debris.spawn(type, b.x + b.radius * 0.5, b.z, run.rng, { size })!;
      const far = run.debris.spawn(type, b.x + b.radius * (0.5 + FX.magneticRadius * 0.9), b.z, run.rng, { size })!;
      const before = run.debrisAbsorbed;
      run.update(DT);
      expect(a.alive).toBe(false);
      run.update(DT);
      run.update(DT);
      expect(far.alive, `magnetic set ${has}`).toBe(!has);
      expect(run.debrisAbsorbed - before).toBe(has ? 2 : 1);
    }
  });

  it('Charged ×3: a Dash that lands on a weak point arcs half a Dash to the nearest other Hazard within 4 r', () => {
    for (const has of [false, true]) {
      const run = make({ trinkets: has ? ['aa_battery', 'balloon', 'copper_coil'] : ['aa_battery', 'balloon'] });
      const h = roomba(run);
      const other = neighbour(run, h, 2);
      const half = dashDamage(run, other) * FX.chargedDashes;
      touch(run, h, 180);
      dash(run);
      contact(run);
      expect(h.health!.damage).toBeGreaterThan(0);
      expect(other.health!.damage).toBeCloseTo(has ? half : 0);
    }
  });

  it('Sticky ×3: a Hazard that first touches the Bunny inside the Hazard update is slowed too', () => {
    const run = make({ trinkets: ['chewing_gum', 'balloon', 'burr'] });
    const h = roomba(run);
    touch(run, h, 180);
    // No Trinket System update: only the manager's contact resolves.
    contact(run);
    expect(h.slowedFor ?? 0).toBeCloseTo(FX.stickySeconds, 1);
    expect(h.slowFactor).toBe(FX.stickySlow);
  });

  it('Sticky ×3: any Hazard that touches the Bunny is slowed 50% for 3 s', () => {
    for (const has of [false, true]) {
      const run = make({ trinkets: has ? ['chewing_gum', 'balloon', 'burr'] : ['chewing_gum', 'balloon'] });
      const h = roomba(run);
      // On its weak point: no hit, so Chewing Gum alone slows nothing.
      touch(run, h, 180);
      installTrinkets(run).update(DT, run);
      expect(h.slowedFor ?? 0).toBeCloseTo(has ? FX.stickySeconds : 0);
      if (has) expect(h.slowFactor).toBe(FX.stickySlow);
    }
  });
});

/** A Run on the first seeded Floor (trinkets-0, trinkets-1, …) with a Room of `kind`, in that Room. */
function inRoom(kind: RoomKind, over: Partial<RunConfig> = {}): Run {
  for (let n = 0; n < 50; n++) {
    const run = make({ seed: `trinkets-${n}`, ...over });
    const i = run.floor!.graph.nodes.findIndex((node) => node.room.kind === kind);
    if (i <= 0) continue;
    run.enterRoom(i);
    return run;
  }
  throw new Error(`no ${kind} Room`);
}

/** The starting pool's Trinket ids (a fresh save: no unlocks). */
const startingPool = (): string[] => trinketRegistry.all().filter((t) => !trinketUnlock(t.id)).map((t) => t.id);

describe('Trinket sources', () => {
  it("never offers an unlock's Trinket on a fresh save; once unlocked, every source may", () => {
    const locked = UNLOCKS.flatMap((u) => u.trinkets) as string[];
    const fresh = make();
    expect(availableTrinkets(fresh).map((t) => t.id).sort()).toEqual(startingPool().sort());
    // Not in any Stash offer, Ambush reward or Trader stall across many draws.
    for (let i = 0; i < 20; i++) {
      const run = make({ seed: `pool-${i}` });
      run.trinketPick.queue(4);
      while (run.trinketPick.active) {
        for (const t of run.trinketPick.offer.trinkets) expect(locked).not.toContain(t.id);
        run.trinketPick.choose(run.trinketPick.offer.trinkets[0]!.id);
      }
    }
    const unlocked = make({ unlocks: ['safety_pin', 'bogus'] });
    expect([...unlocked.unlocks]).toEqual(['safety_pin']);
    expect(availableTrinkets(unlocked).map((t) => t.id)).toContain('safety_pin');
    expect(availableTrinkets(unlocked).map((t) => t.id)).not.toContain('paper_clip');
    // Given the whole starting pool, the Stash can only offer the unlocked one.
    const rest = make({ unlocks: ['safety_pin'], trinkets: startingPool() });
    rest.trinketPick.queue();
    expect(rest.trinketPick.offer.trinkets.map((t) => t.id)).toEqual(['safety_pin']);
    // A resumed Run keeps the pool it started with.
    const s = unlocked.toSnapshot();
    expect(s.unlocks).toEqual(['safety_pin']);
    const back = createRun(new EventBus(), { seed: s.seed, characterId: s.characterId, unlocks: s.unlocks, resume: s }, { hazards: false, pickups: false, abilities: false });
    expect(back.trinketUnlocked('safety_pin')).toBe(true);
    // createRun given only `resume` takes the unlocks from the snapshot.
    const bare = createRun(new EventBus(), { seed: s.seed, characterId: s.characterId, resume: s }, { hazards: false, pickups: false, abilities: false });
    expect(bare.trinketUnlocked('safety_pin')).toBe(true);
  });

  it('Reroll: one reroll per Run, for a Trinket pick or a Perk draft, avoiding the current offer', () => {
    const plain = make();
    plain.trinketPick.queue();
    expect(plain.trinketPick.reroll()).toBe(false);

    const run = make({ modifiers: upgradeModifiers({ reroll: 1 }) });
    const pick = run.trinketPick;
    expect(pick.rerollsLeft).toBe(1);
    expect(pick.reroll()).toBe(false); // nothing on offer yet
    pick.queue();
    const first = pick.offer;
    expect(pick.reroll()).toBe(true);
    const second = pick.offer;
    expect(second.serial).not.toBe(first.serial);
    expect(second.trinkets).toHaveLength(3);
    for (const t of second.trinkets) expect(first.trinkets.map((f) => f.id)).not.toContain(t.id);
    expect(pick.pending).toBe(1); // a reroll is not a pick
    // The one reroll is spent for the Perk draft too.
    expect(run.rerollsLeft).toBe(0);
    expect(pick.reroll()).toBe(false);
    run.perkDraft.queue();
    expect(run.perkDraft.reroll()).toBe(false);
    // Saved and resumed: still spent.
    const s = run.toSnapshot();
    expect(s.rerollsUsed).toBe(1);
    const back = createRun(new EventBus(), { seed: s.seed, characterId: s.characterId, modifiers: s.modifiers, resume: s }, { hazards: false, pickups: false, abilities: false });
    expect(back.rerollsLeft).toBe(0);
  });

  it('Reroll: not spent when the pool holds nothing the offer lacks', () => {
    const all = startingPool();
    const run = make({ modifiers: upgradeModifiers({ reroll: 1 }), trinkets: all.slice(3) });
    const pick = run.trinketPick;
    pick.queue();
    const ids = pick.offer.trinkets.map((t) => t.id).sort();
    expect(ids).toEqual(all.slice(0, 3).sort());
    expect(pick.canReroll).toBe(false);
    expect(pick.reroll()).toBe(false);
    expect(run.rerollsLeft).toBe(1);
    // One more Trinket in the pool: a reroll changes the offer and keeps three choices.
    const more = make({ modifiers: upgradeModifiers({ reroll: 1 }), trinkets: all.slice(4) });
    more.trinketPick.queue();
    const before = more.trinketPick.offer.trinkets.map((t) => t.id).sort();
    expect(more.trinketPick.canReroll).toBe(true);
    expect(more.trinketPick.reroll()).toBe(true);
    const after = more.trinketPick.offer.trinkets.map((t) => t.id).sort();
    expect(after).toHaveLength(3);
    expect(after).not.toEqual(before);
  });

  it('a Stash offers 3 Trinkets the Run does not have; picking one takes it', () => {
    const run = inRoom('stash', { trinkets: ['thumbtack'] });
    expect(HOUSE_FLOOR.kinds.stash.reward).toBe('trinketPick');
    run.rewardRoom();
    const pick = run.trinketPick;
    expect(pick.active).toBe(true);
    const ids = pick.offer.trinkets.map((t) => t.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain('thumbtack');
    const taken = record(run, 'trinketTaken');
    expect(pick.choose('thumbtack')).toBe(false);
    expect(pick.choose(ids[1]!)).toBe(true);
    expect(taken).toEqual([{ trinketId: ids[1], source: 'stash' }]);
    expect(pick.active).toBe(false);
    run.rewardRoom(); // given once
    expect(pick.pending).toBe(0);
  });

  it('a Stash with fewer Trinkets left offers what is left, and none when the Run has them all', () => {
    const all = startingPool();
    const run = make({ trinkets: all.slice(2) });
    run.trinketPick.queue(2);
    expect(run.trinketPick.offer.trinkets.map((t) => t.id).sort()).toEqual(all.slice(0, 2).sort());
    expect(run.trinketPick.choose(all[0]!)).toBe(true);
    expect(run.trinketPick.offer.trinkets.map((t) => t.id)).toEqual([all[1]]);
    const full = make({ trinkets: all });
    full.trinketPick.queue(1);
    expect(full.trinketPick.active).toBe(false);
    expect(full.trinketPick.pending).toBe(0);
  });

  it('an Ambush gives a Trinket the Run does not have, and Lint', () => {
    const all = startingPool();
    const run = inRoom('ambush', { trinkets: all.slice(1) });
    const rewards = record(run, 'roomRewarded');
    run.rewardRoom();
    expect(rewards).toMatchObject([{ reward: 'trinketLint', trinkets: [all[0]], currency: 25 }]);
    expect(run.hasTrinket(all[0]!)).toBe(true);
  });

  it('the Lint Trader sells Trinkets the Run does not have, once each', () => {
    const run = inRoom('trader', { trinkets: ['burr'] });
    const stall = run.floor!.trader!;
    const offers = stall.map((o, i) => ({ o, i })).filter(({ o }) => o.item.kind === 'trinket');
    expect(offers).toHaveLength(TRADER.stock.trinkets);
    for (const { o } of offers) expect((o.item as { id: string }).id).not.toBe('burr');
    run.currency = 200;
    const [first, second] = offers;
    const id = (first!.o.item as { id: string }).id;
    expect(run.buy(first!.i).ok).toBe(true);
    expect(run.hasTrinket(id)).toBe(true);
    expect(run.currency).toBe(200 - TRADER.items.trinket.price);
    // One the Run took meanwhile can't be bought.
    run.takeTrinket((second!.o.item as { id: string }).id, 'stash');
    expect(run.buy(second!.i)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('a resumed Run keeps its Trinkets (their rules on, no trinketTaken) and a waiting Stash pick', () => {
    const run = inRoom('stash', { trinkets: ['thumbtack', 'fridge_magnet'] });
    run.rewardRoom();
    const s = run.toSnapshot();
    expect(s.trinkets).toEqual(['thumbtack', 'fridge_magnet']);
    expect(s.trinketPick).toEqual({ pending: 1 });
    const events = new EventBus();
    const taken: string[] = [];
    events.on('trinketTaken', (e) => taken.push(e.trinketId));
    const back = createRun(events, { seed: s.seed, characterId: s.characterId, resume: s }, { hazards: false, pickups: false, abilities: false });
    expect(back.trinkets).toEqual(['thumbtack', 'fridge_magnet']);
    expect(taken).toEqual([]);
    expect(back.bunny.weakPointWiden).toBe(run.bunny.weakPointWiden);
    expect(back.bunny.stats.get('magnetRadius')).toBeCloseTo(run.bunny.stats.get('magnetRadius'));
    expect(back.trinketPick.active).toBe(true);
    expect(back.trinketPick.offer.trinkets.map((t) => t.id)).not.toContain('thumbtack');
  });
});
