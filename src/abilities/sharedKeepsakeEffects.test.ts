/**
 * Shared Keepsakes in a Run, through createRun: a shared Keepsake in the Loadout applies its stats,
 * its wider weak points and the Trinket rule it carries; a stitched Ability Keepsake its tag's effect
 * and, for Lint + Charged, the Discharging Decoy. Resume keeps them.
 */
import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { ROOMBA } from '../data/hazards';
import { effectValue, getKeepsakeType, rarityValue, type Loadout } from '../data/keepsakes';
import { ABILITY_TAG_SHARE, DECOY_DISCHARGE, TAG_EFFECTS } from '../data/sharedKeepsakes';
import { TRINKET_EFFECTS } from '../data/trinkets';
import { createRun, registerGameplayContent } from '../game/assembly';
import type { Run } from '../game/run';
import type { Hazard } from '../hazards';
import { hazardFloorFree } from '../hazards/common';
import { bodyRadius } from '../hazards/readout';
import { isStunned } from '../hazards/status';
import { getSharedKeepsakeEffects } from './sharedKeepsakeEffects';

registerGameplayContent();

const make = (loadout: Loadout, characterId = 'lint', abilities = false): Run =>
  createRun(new EventBus(), { seed: 'trinkets', characterId, loadout }, { hazards: false, pickups: false, abilities });

const val = (type: string, key: string, rarity: number) => effectValue(getKeepsakeType(type)!, key, rarity);

/** Two Roombas side by side on open floor, `gap` Bunny radii apart edge to edge. */
function pair(run: Run, gap = 1): [Hazard, Hazard] {
  run.bunny.setRadius(ROOMBA.size * 0.9);
  const radius = ROOMBA.size * 6 + run.bunny.radius * 3;
  for (let pass = 0; pass < 2; pass++) {
    const bd = run.house.bounds;
    for (let x = bd.minX + radius + 20; x < bd.maxX - radius - 20; x += 10) {
      for (let z = bd.minZ + radius + 20; z < bd.maxZ - radius - 20; z += 10) {
        if (!hazardFloorFree(run.house, x, z, radius, 500)) continue;
        const a = run.hazards.spawn('roomba', x, z);
        const b = run.hazards.spawn('roomba', 0, 0);
        b.x = a.x + bodyRadius(a) + bodyRadius(b) + run.bunny.radius * gap;
        b.z = a.z;
        run.debris.clear();
        return [a, b];
      }
    }
    run.enterRoom(run.floor!.roomCount - 1);
  }
  throw new Error('no open floor');
}

describe('shared Keepsakes in a Run', () => {
  it('Magnetism adds its magnet radius, and two mythic copies keep Zap within its cap', () => {
    const plain = make([]).bunny.stats.get('magnetRadius');
    const run = make([{ type: 'magnetism', rarity: 3 }]);
    expect(run.bunny.stats.get('magnetRadius')).toBeCloseTo(plain + val('magnetism', 'magnet', 3));
    const zap = make(
      [
        { type: 'magnetism', rarity: 5 },
        { type: 'magnetism', rarity: 5 },
      ],
      'zap',
    );
    const reach = zap.bunny.stats.get('magnetRadius');
    expect(reach).toBeCloseTo(Math.min(0.45 + 2 * val('magnetism', 'magnet', 5), zap.bunny.stats.cap('magnetRadius')!.max!));
    expect(reach).toBeGreaterThan(make([], 'zap').bunny.stats.get('magnetRadius'));
  });

  it('Fast Feet speeds the Bunny up (the old Shop Upgrade, now a Bouncy Keepsake)', () => {
    const plain = make([]).bunny.stats.get('speed');
    expect(make([{ type: 'fast_feet', rarity: 1 }]).bunny.stats.get('speed')).toBeCloseTo(plain * (1 + val('fast_feet', 'speed', 1)));
  });

  it('Whetstone widens weak points; a Patch carries each of its tags’ effects', () => {
    const run = make([{ type: 'whetstone', rarity: 5 }]);
    expect(run.bunny.weakPointWiden).toBeCloseTo((val('whetstone', 'widen', 5) * Math.PI) / 180);
    const patch = make([{ type: 'patch_sharp_heavy', rarity: 1 }]);
    expect(patch.bunny.weakPointWiden).toBeGreaterThan(0);
    expect(patch.bunny.stats.get('knockbackResistance')).toBeCloseTo(val('patch_sharp_heavy', 'knockback', 1));
  });

  it('Dynamo carries Copper Coil’s rule: breaking a Hazard stuns its neighbour', () => {
    for (const has of [false, true]) {
      const run = make(has ? [{ type: 'dynamo', rarity: 1 }] : [{ type: 'magnetism', rarity: 1 }]);
      expect(run.hasTrinketRule('copper_coil')).toBe(has);
      expect(run.hasTrinket('copper_coil')).toBe(false);
      const [h, near] = pair(run, 1);
      run.hazards.breakHazard(h);
      expect(isStunned(near)).toBe(has);
      if (has) expect(near.stunnedFor).toBeCloseTo(TRINKET_EFFECTS.coilStun);
    }
  });

  it('Lint Roller carries Paper Clip’s reach for Tufts and scrap', () => {
    expect(make([{ type: 'lint_roller', rarity: 1 }]).bunny.scrapMagnet).toBe(TRINKET_EFFECTS.paperClipReach);
    expect(make([]).bunny.scrapMagnet).toBe(0);
  });

  it('a stitched Ability Keepsake gains its tag’s effect, and Lint + Charged discharges the Decoy when it is hit', () => {
    const plain = make([], 'lint', true);
    const run = make([{ type: 'long_strand', rarity: 3, tag: 'charged' }], 'lint', true);
    const e = TAG_EFFECTS.charged.value;
    const cut = rarityValue(3, e.common * ABILITY_TAG_SHARE, e.mythic * ABILITY_TAG_SHARE);
    expect(run.bunny.stats.get('dashCooldown')).toBeCloseTo(plain.bunny.stats.get('dashCooldown') * (1 - cut));
    expect(getSharedKeepsakeEffects(run)!.totals.decoyDischarge).toBe(true);

    for (const has of [false, true]) {
      const r = has ? run : plain;
      const [a, b] = pair(r, 1);
      const far = r.hazards.spawn('roomba', 0, 0);
      far.x = a.x + (DECOY_DISCHARGE.radius + 4) * r.bunny.radius + bodyRadius(far) * 3;
      far.z = a.z;
      r.events.emit('abilityEnded', { ability: 'decoy', reason: 'expired', x: a.x, z: a.z, heldFor: 1, cooldown: 0 });
      expect(isStunned(a)).toBe(false);
      r.events.emit('abilityEnded', { ability: 'decoy', reason: 'clogged', x: a.x, z: a.z, heldFor: 1, cooldown: 0 });
      expect(isStunned(a), `discharge ${has}`).toBe(has);
      expect(isStunned(b)).toBe(has);
      expect(isStunned(far)).toBe(false);
    }
  });

  it('keeps its effects on Resume', () => {
    const run = make([{ type: 'magnetism', rarity: 2 }, { type: 'dynamo', rarity: 1 }]);
    const s = run.toSnapshot();
    const back = createRun(new EventBus(), { seed: s.seed, characterId: s.characterId, loadout: s.loadout, resume: s }, { hazards: false, pickups: false, abilities: false });
    expect(back.loadout).toEqual(s.loadout);
    expect(back.bunny.stats.get('magnetRadius')).toBeCloseTo(run.bunny.stats.get('magnetRadius'));
    expect(back.hasTrinketRule('copper_coil')).toBe(true);
  });
});
