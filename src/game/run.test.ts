import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { Run } from './run';
import type { Debris } from '../entities/debris';

const makeRun = (seed = 'test') => {
  const events = new EventBus();
  const run = new Run(events, { seed, characterId: 'lint' });
  return { events, run };
};

describe('Run (headless)', () => {
  it('populates Debris deterministically from the seed', () => {
    const a = makeRun('same').run;
    const b = makeRun('same').run;
    expect(a.debris.count).toBeGreaterThan(500);
    expect(a.debris.count).toBe(b.debris.count);
    const snapshot = (run: Run) => {
      const instances: Debris[] = [];
      run.debris.forEach((d) => instances.push({ ...d }));
      return instances;
    };
    expect(snapshot(a)).toEqual(snapshot(b));
    a.dispose();
    b.dispose();
  });

  it('absorbing Debris grows the Bunny and emits events', () => {
    const { run, events } = makeRun();
    const absorbed: string[] = [];
    let grew = 0;
    events.on('debrisAbsorbed', (e) => absorbed.push(e.typeId));
    events.on('bunnyGrew', () => grew++);
    const b = run.bunny;
    const i = run.debris.types.findIndex((t) => t.id === 'lint_ball');
    const d = run.debris.spawn(i, b.x + b.radius * 0.5, b.z, run.rng, { size: 0.4 })!;
    const r0 = b.radius;
    run.update(1 / 60);
    expect(d.alive).toBe(false);
    expect(absorbed).toContain('lint_ball');
    expect(b.radius).toBeGreaterThan(r0);
    expect(grew).toBeGreaterThan(0);
    expect(run.debrisAbsorbed).toBeGreaterThan(0);
  });

  it('emits tierUp for every Tier crossed', () => {
    const { run, events } = makeRun();
    const tiers: number[] = [];
    events.on('tierUp', (e) => tiers.push(e.tier));
    run.bunny.setRadius(25);
    run.update(1 / 60);
    expect(tiers).toEqual([2, 3, 4]);
    expect(run.tier).toBe(4);
  });

  it('damage → death ends the Run with stats', () => {
    const { run, events } = makeRun();
    let ended: string | null = null;
    events.on('runEnded', (e) => (ended = e.reason));
    const b = run.bunny;
    const r0 = b.radius;
    expect(b.damage(0.1, 'test')).toBe(true); // mass is health: a hit sheds a share of the volume
    expect(b.radius).toBeCloseTo(r0 * Math.cbrt(0.9));
    expect(b.damage(0.1, 'test')).toBe(false); // invulnerable
    expect(ended).toBeNull();
    b.invulnerable = 0;
    b.setRadius(b.lethalRealRadius / b.unit + 0.01);
    b.damage(0.1, 'test'); // would leave it below the lethal radius
    expect(b.alive).toBe(false);
    expect(ended).toBe('died');
    expect(run.getStats().debrisAbsorbed).toBe(0);
  });

  it('can leave a cleared area from anywhere (the skip button), but not before', () => {
    // On the House Floor the skip button goes through the open Door into the next Room.
    const { run: house } = makeRun('skip');
    expect(house.canLeaveArea).toBe(false);
    expect(house.leaveArea()).toBe(false);
    house.openDoor(); // the start Room's goal and window are met; the Bunny is nowhere near the doorway
    expect(house.canLeaveArea).toBe(true);
    expect(house.leaveArea()).toBe(true);
    expect(house.area).toBe('house');
    expect(house.floor!.row).toBe(1);
    expect(house.canLeaveArea).toBe(false); // the next Room's doorway is still shut

    // Off the Floor (an Area start), the inherited Areas follow one another.
    const events = new EventBus();
    const run = new Run(events, { seed: 'skip', characterId: 'lint', area: 'neighborhood' });
    const entered: string[] = [];
    events.on('areaEntered', (e) => entered.push(e.area));
    expect(run.area).toBe('neighborhood');
    expect(run.canLeaveArea).toBe(false); // the road barrier is still shut

    run.openExit();
    expect(run.leaveArea()).toBe(true);
    expect(run.area).toBe('city');
    expect(run.canLeaveArea).toBe(false); // the highway on-ramp is still shut
    run.openExit(); // the Garbage Truck fell: the on-ramp opens
    expect(run.leaveArea()).toBe(true);
    expect(run.area).toBe('region');
    expect(run.canLeaveArea).toBe(false); // the motorway west is still shut
    run.openExit(); // the Incinerator fell: the motorway west opens
    expect(run.leaveArea()).toBe(true);
    expect(run.area).toBe('continent');
    expect(run.canLeaveArea).toBe(false); // the launch corridor is still shut
    run.openExit(); // the Ice Sheet fell: the launch corridor up to orbit opens
    expect(run.leaveArea()).toBe(true);
    expect(run.area).toBe('globe');
    expect(run.canLeaveArea).toBe(false); // the escape trajectory is still shut
    run.openExit(); // the Orbital Sweeper fell: the escape trajectory over the North Pole opens
    expect(run.leaveArea()).toBe(true);
    expect(run.area).toBe('solar_system');
    expect(run.canLeaveArea).toBe(false); // the heliopause is still shut
    run.openExit(); // the Sun fell: the heliopause opens onto the Galaxy
    expect(run.leaveArea()).toBe(true);
    expect(run.area).toBe('galaxy');
    expect(run.canLeaveArea).toBe(false); // the intergalactic gate is still shut
    run.openExit(); // Sagittarius A* fell: the intergalactic gate opens onto the Universe
    expect(run.leaveArea()).toBe(true);
    expect(run.area).toBe('universe');
    run.openExit(); // no exit in the last area: the Expansion wins the Run instead
    expect(run.canLeaveArea).toBe(false);
    expect(run.leaveArea()).toBe(false);
    expect(entered).toEqual(['city', 'region', 'continent', 'globe', 'solar_system', 'galaxy', 'universe']);
  });

  it('re-bases the Bunny into the Region unit on entry, keeping its real size', () => {
    const { run, events } = makeRun('rebase');
    const rebased: number[] = [];
    let grew = 0;
    events.on('bunnyRebased', (e) => rebased.push(e.factor));
    run.bunny.setRadius(850);
    run.tier = 9;
    events.on('bunnyGrew', () => grew++);
    run.enterArea('region');
    expect(run.unit).toBe(1000);
    expect(run.bunny.radius).toBeCloseTo(0.85);
    expect(run.bunny.realRadius).toBeCloseTo(850);
    expect(rebased).toEqual([0.001]);
    expect(grew).toBe(0); // a re-base is not growth
    expect(run.getStats().maxRadius).toBeCloseTo(850);
    expect(run.getStats().areas!.at(-1)!.radiusIn).toBeCloseTo(0.85);
    // Tiers read the real radius: 1 unit (10 m) is Tier 10.
    run.bunny.setRadius(1.01);
    run.update(1 / 60);
    expect(run.tier).toBe(10);
  });

  it('leaps the Bunny up to the Continent arrival radius after the re-base: no growth, no Tier-up', () => {
    const { run, events } = makeRun('leap');
    run.enterArea('region');
    run.bunny.setRadius(4.2); // 42 m: the Incinerator just fell
    run.update(1 / 60);
    expect(run.tier).toBe(11);
    run.time = 1500;
    const drafts = run.perkDraft.pending;
    const log: string[] = [];
    events.on('bunnyRebased', (e) => log.push(`rebased:${e.factor}`));
    events.on('bunnyLeapt', (e) => log.push(`leapt:${e.radius}`));
    events.on('bunnyGrew', () => log.push('grew'));
    events.on('tierUp', () => log.push('tierUp'));
    run.enterArea('continent');
    run.update(1 / 60);
    expect(log).toEqual(['rebased:0.001', 'leapt:0.85']);
    expect(run.unit).toBe(1e6);
    expect(run.bunny.radius).toBe(0.85);
    expect(run.bunny.realRadius).toBeCloseTo(850_000);
    expect(run.bunny.maxRadius).toBe(0.85);
    expect(run.tier).toBe(11); // 8.5 km < 10 km: Tier 12 is still to grow into
    expect(run.perkDraft.pending).toBe(drafts); // no Perk draft for the leap
    const stats = run.getStats();
    expect(stats.maxRadius).toBeCloseTo(850_000);
    // The Region keeps its own growth; the Continent counts from the radius after the leap.
    const [region, continent] = stats.areas!.slice(-2);
    expect(region).toMatchObject({ area: 'region', cleared: true });
    expect(region!.maxRadius).toBeCloseTo(4.2, 1);
    expect(continent).toMatchObject({ area: 'continent', startSec: 1500, radiusIn: 0.85, maxRadius: 0.85, cleared: false });
    // Tiers read the real radius: 1 unit (10 km) is Tier 12, 3 units Tier 13.
    run.bunny.setRadius(1.01);
    run.update(1 / 60);
    expect(run.tier).toBe(12);
    run.bunny.setRadius(3.01);
    run.update(1 / 60);
    expect(run.tier).toBe(13);
  });

  it('wins the Run when the last Area is cleared (clearArea), and opens the exit before that', () => {
    const { run, events } = makeRun('clear');
    const order: string[] = [];
    events.on('exitOpened', (e) => order.push(`exit:${e.area}`));
    events.on('victory', () => order.push('victory'));
    events.on('runEnded', (e) => order.push(`end:${e.reason}`));
    run.enterArea('region');
    run.clearArea();
    expect(run.isAreaCleared('region')).toBe(true);
    expect(run.house.exit?.open).toBe(true);
    run.leaveArea();
    run.clearArea();
    expect(run.isAreaCleared('continent')).toBe(true);
    expect(run.house.exit?.open).toBe(true);
    expect(run.endReason).toBeNull();
    run.leaveArea();
    run.clearArea();
    expect(run.isAreaCleared('globe')).toBe(true);
    expect(run.house.exit?.open).toBe(true);
    expect(run.endReason).toBeNull();
    run.leaveArea();
    run.clearArea();
    expect(run.isAreaCleared('solar_system')).toBe(true);
    expect(run.house.exit?.open).toBe(true);
    expect(run.endReason).toBeNull();
    run.leaveArea();
    run.clearArea();
    expect(run.isAreaCleared('galaxy')).toBe(true);
    expect(run.house.exit?.open).toBe(true);
    expect(run.endReason).toBeNull();
    expect(run.bunny.form).toBe('black_hole');
    run.leaveArea();
    expect(run.area).toBe('universe');
    expect(run.bunny.form).toBe('black_hole');
    expect(run.canLeaveArea).toBe(false);
    run.clearArea();
    expect(order).toEqual(['exit:region', 'exit:continent', 'exit:globe', 'exit:solar_system', 'exit:galaxy', 'victory', 'end:victory']);
    expect(run.getStats()).toMatchObject({ cityCleared: true, regionCleared: true, continentCleared: true, globeCleared: true, solarSystemCleared: true, galaxyCleared: true, universeCleared: true, area: 'universe' });
  });

  it('records each Area it plays and emits areaCompleted on leaving a cleared one', () => {
    const { run, events } = makeRun('areas');
    const completed: Array<{ area: string; cleared: boolean; characterId: string }> = [];
    events.on('areaCompleted', (e) => completed.push({ area: e.stats.area, cleared: e.stats.cleared, characterId: e.characterId }));

    run.debrisAbsorbed = 40;
    run.bunny.setRadius(50);
    run.time = 300;
    run.openExit();
    run.enterArea('neighborhood'); // the inherited Area transition (off the Floor)
    const house = run.getStats().areas![0]!;
    expect(house).toMatchObject({ area: 'house', startSec: 0, timeSec: 300, maxRadius: 50, debrisAbsorbed: 40, cleared: true });
    expect(completed).toEqual([{ area: 'house', cleared: true, characterId: 'lint' }]);

    run.debrisAbsorbed = 100;
    run.bunny.setRadius(120);
    run.time = 420;
    const now = run.getStats().areas!;
    expect(now).toHaveLength(2);
    expect(now[1]).toMatchObject({ area: 'neighborhood', startSec: 300, timeSec: 120, radiusIn: 50, maxRadius: 120, debrisAbsorbed: 60, cleared: false });

    run.end('died');
    expect(completed).toHaveLength(1); // dying mid-Area completes nothing
  });

  it('counts the City, the Region, the Continent, the Globe and the Solar System and the Galaxy as cleared once their exits open, and the Universe only on victory', () => {
    const events = new EventBus();
    const run = new Run(events, { seed: 'city', characterId: 'zap', area: 'city' });
    expect(run.getStats().areas!.map((a) => a.area)).toEqual(['city']); // a debug start skips the earlier Areas
    expect(run.getStats().areas![0]!.cleared).toBe(false);
    run.openExit();
    expect(run.getStats().areas![0]!.cleared).toBe(true);
    const region = new Run(new EventBus(), { seed: 'region', characterId: 'zap', area: 'region' });
    expect(region.bunny.realRadius).toBeCloseTo(900);
    expect(region.getStats().areas![0]!.cleared).toBe(false);
    region.clearArea();
    expect(region.endReason).toBeNull();
    expect(region.getStats().areas![0]!.cleared).toBe(true);
    // A debug start in the Continent begins at the Incinerator-beaten size, then leaps.
    const continent = new Run(new EventBus(), { seed: 'continent', characterId: 'zap', area: 'continent' });
    expect(continent.bunny.realRadius).toBeCloseTo(850_000);
    expect(continent.tier).toBe(11);
    expect(continent.getStats().areas!.map((a) => a.area)).toEqual(['continent']);
    continent.clearArea();
    expect(continent.endReason).toBeNull();
    expect(continent.getStats().areas![0]!.cleared).toBe(true);
    // A debug start on the Globe begins at the Ice-Sheet-beaten size (44 km), then leaps to 850 km.
    const globe = new Run(new EventBus(), { seed: 'globe', characterId: 'zap', area: 'globe' });
    expect(globe.bunny.realRadius).toBeCloseTo(8.5e7);
    expect(globe.bunny.radius).toBeCloseTo(0.85);
    expect(globe.tier).toBe(13);
    expect(globe.house.wrapX).toBe(true);
    globe.clearArea();
    expect(globe.endReason).toBeNull();
    expect(globe.getStats().areas![0]!.cleared).toBe(true);
    // A debug start in the Solar System begins at the Orbital-Sweeper-beaten size (4,400 km), then leaps to 0.0085 AU.
    const solar = new Run(new EventBus(), { seed: 'solar', characterId: 'zap', area: 'solar_system' });
    expect(solar.bunny.realRadius).toBeCloseTo(0.85 * 1.496e11, -6);
    expect(solar.bunny.radius).toBeCloseTo(0.85);
    expect(solar.tier).toBe(15);
    expect(solar.house.wrapX).toBeFalsy();
    solar.clearArea();
    expect(solar.endReason).toBeNull();
    expect(solar.house.exit?.open).toBe(true);
    expect(solar.getStats().areas![0]!.cleared).toBe(true);
    // A debug start in the Galaxy begins at the Sun-beaten size (0.044 AU), then leaps to 85 ly.
    const galaxy = new Run(new EventBus(), { seed: 'galaxy', characterId: 'zap', area: 'galaxy' });
    expect(galaxy.bunny.realRadius).toBeCloseTo(0.85 * 9.461e19, -14);
    expect(galaxy.bunny.radius).toBeCloseTo(0.85);
    expect(galaxy.tier).toBe(17);
    expect(galaxy.house.wrapX).toBeFalsy();
    galaxy.clearArea();
    expect(galaxy.endReason).toBeNull();
    expect(galaxy.house.exit?.open).toBe(true);
    expect(galaxy.getStats().areas![0]!.cleared).toBe(true);
    // A debug start in the Universe begins at the Sagittarius-A*-beaten size (400 ly), then leaps to 8.5 Mly.
    const universe = new Run(new EventBus(), { seed: 'universe', characterId: 'zap', area: 'universe' });
    expect(universe.bunny.realRadius).toBeCloseTo(0.85 * 9.461e24, -19);
    expect(universe.bunny.radius).toBeCloseTo(0.85);
    expect(universe.tier).toBe(19);
    expect(universe.house.wrapX).toBeFalsy();
    expect(universe.house.exit).toBeUndefined();
    expect(universe.bunny.form).toBe('black_hole');
    universe.clearArea();
    expect(universe.endReason).toBe('victory');
    expect(universe.getStats().areas![0]!.cleared).toBe(true);
  });
});
