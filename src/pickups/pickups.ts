/**
 * The six design Pickups. Numbers live in src/data/pickups.ts.
 * Timed stat effects use StatBlock timed modifiers (source `pickup:<id>`, priority TIMED_PRIORITY so
 * they apply after the Character's caps); re-collecting
 * refreshes them because PickupManager calls undo() (removeSource) before re-applying.
 */
import { PICKUP_EFFECTS as FX, PICKUPS, type PickupData } from '../data/pickups';
import { TIMED_PRIORITY, type StatKey } from '../entities/stats';
import { pickupRegistry, type PickupDef } from './index';
import { createPickupObject } from './view';

const src = (id: string) => `pickup:${id}`;

function def(data: PickupData, apply: PickupDef['apply']): PickupDef {
  return {
    ...data,
    apply,
    createObject: (radius) => createPickupObject(data.color, data.icon, radius),
  };
}

function timedStat(id: string, stat: StatKey, op: 'add' | 'mul', value: number): PickupDef['apply'] {
  return (run, duration) => {
    const stats = run.bunny.stats;
    stats.removeSource(src(id));
    // After the Character's cap stage, so a Sugar Rush always feels full strength.
    stats.add({ stat, op, value, source: src(id), duration, priority: TIMED_PRIORITY });
    return () => stats.removeSource(src(id));
  };
}

export const PICKUP_DEFS: PickupDef[] = [
  def(PICKUPS.static_charge, timedStat('static_charge', 'magnetRadius', 'add', FX.staticChargeMagnet)),
  def(PICKUPS.sugar_rush, timedStat('sugar_rush', 'speed', 'mul', FX.sugarRushSpeed)),
  def(PICKUPS.glue_dab, timedStat('glue_dab', 'growthMultiplier', 'mul', FX.glueDabGrowth)),
  def(PICKUPS.bubble_wrap, (run) => {
    run.bunny.shield = Math.min(FX.bubbleWrapMaxStacks, run.bunny.shield + 1);
  }),
  // Crumb Cake: 10 % of the volume, up to the next Door's maximum on a Floor (none in the Boss
  // Room); off a Floor, up to the largest size this Run.
  def(PICKUPS.crumb_cake, (run) => {
    const b = run.bunny;
    b.heal(FX.crumbCakeHeal, run.floor ? run.floor.window.max / b.unit : b.maxRadius);
  }),
  def(PICKUPS.dust_cloud, (run) => {
    run.bunny.hiddenFromHazards = true;
    return () => {
      run.bunny.hiddenFromHazards = false;
    };
  }),
];

export function registerPickups(): void {
  for (const d of PICKUP_DEFS) pickupRegistry.register(d);
}
