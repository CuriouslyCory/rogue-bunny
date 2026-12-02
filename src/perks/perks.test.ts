import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { Rng } from '../core/rng';
import { TUNING } from '../data/tuning';
import { createRun, registerGameplayContent } from '../game/assembly';
import { upgradeModifiers } from '../meta/upgrades';
import { pickupRegistry } from '../pickups';
import { availablePerks, perkRegistry } from './index';
import { draftablePerks, draftPerks, perkCapped } from './draft';
import type { Debris } from '../entities/debris';
import { canAbsorb, canAbsorbDebris, magnetSystem } from '../systems/absorb';

registerGameplayContent();

const makeRun = (upgrades: Record<string, number> = {}, characterId = 'lint') => {
  const events = new EventBus();
  const run = createRun(events, { seed: 'perks', characterId, modifiers: upgradeModifiers(upgrades) });
  return { run, events };
};

describe('Perk draft', () => {
  it('registers the 12 shared Perks and five Character Perks per Character', () => {
    const all = perkRegistry.all();
    expect(all.filter((p) => !p.character)).toHaveLength(12);
    // Regrowth, Second Wind and Collector are once per Run; Thick Fur stacks three times.
    for (const id of ['regrowth', 'second_wind', 'collector']) expect(perkRegistry.require(id).unique).toBe(true);
    expect(perkRegistry.require('thick_fur').maxStacks).toBe(3);
    // Spiky Dash left the pool: it is the Cactus Spine Trinket (src/trinkets).
    expect(perkRegistry.has('spiky_dash')).toBe(false);
    for (const c of ['lint', 'tumble', 'zap']) {
      const mine = all.filter((p) => p.character === c);
      expect(mine).toHaveLength(5);
      // Every non-unique Character Perk has three stacks.
      for (const p of mine) expect(p.unique ? 1 : p.maxStacks).toBe(p.unique ? 1 : 3);
    }
  });

  it("only offers a Run its own Character's Perks", () => {
    for (const c of ['lint', 'tumble', 'zap']) {
      const run = createRun(new EventBus(), { seed: `own-${c}`, characterId: c });
      const own = availablePerks(run).filter((p) => p.character);
      expect(own).toHaveLength(5);
      expect(own.every((p) => p.character === c)).toBe(true);
      run.perkDraft.queue(40);
      while (run.perkDraft.active) {
        const offer = run.perkDraft.offer.perks;
        expect(offer.every((p) => !p.character || p.character === c)).toBe(true);
        run.perkDraft.choose(offer[0]!.id);
      }
    }
  });

  it('offers 3 distinct Perks, or 4 with Wide Choice', () => {
    for (let i = 0; i < 20; i++) {
      const run = createRun(new EventBus(), { seed: `perks-${i}`, characterId: 'lint' });
      run.perkDraft.queue();
      const a = run.perkDraft.offer.perks;
      expect(a).toHaveLength(3);
      expect(new Set(a.map((p) => p.id)).size).toBe(3);
    }
    const { run } = makeRun({ wide_choice: 1 });
    run.perkDraft.queue();
    expect(run.perkDraft.offer.perks).toHaveLength(4);
  });

  it('never offers an owned unique or a maxed Perk', () => {
    const { run } = makeRun();
    run.applyPerk('second_wind');
    for (let i = 0; i < 3; i++) run.applyPerk('quick_dash');
    const ids = availablePerks(run).map((p) => p.id);
    expect(ids).not.toContain('second_wind');
    expect(ids).not.toContain('quick_dash');
    const rng = new Rng('never');
    for (let i = 0; i < 50; i++) {
      const offer = draftPerks(availablePerks(run), 3, rng).map((p) => p.id);
      expect(offer).not.toContain('second_wind');
      expect(offer).not.toContain('quick_dash');
    }
    run.perkDraft.queue(20);
    while (run.perkDraft.active) {
      const offer = run.perkDraft.offer.perks.map((p) => p.id);
      expect(offer).not.toContain('second_wind');
      expect(offer).not.toContain('quick_dash');
      run.perkDraft.choose(offer[0]!);
    }
  });

  it('returns fewer cards when the pool is small', () => {
    const pool = perkRegistry.all().slice(0, 2);
    expect(draftPerks(pool, 4, new Rng(1))).toHaveLength(2);
    expect(draftPerks([], 3, new Rng(1))).toEqual([]);
  });

  it('rerolls only when the Reroll Upgrade is owned, avoiding the current offer', () => {
    const plain = makeRun().run;
    plain.perkDraft.queue();
    expect(plain.perkDraft.reroll()).toBe(false);

    const { run } = makeRun({ reroll: 1 });
    const draft = run.perkDraft;
    expect(draft.rerollsLeft).toBe(1);
    expect(draft.reroll()).toBe(false); // nothing on offer yet
    draft.queue();
    const first = draft.offer;
    expect(draft.reroll()).toBe(true);
    const second = draft.offer;
    expect(second.perks).toHaveLength(3);
    expect(second.serial).not.toBe(first.serial);
    for (const p of second.perks) expect(first.perks.map((f) => f.id)).not.toContain(p.id);
    expect(draft.rerollsLeft).toBe(0);
    expect(draft.pending).toBe(1); // a reroll is not a pick
    expect(draft.reroll()).toBe(false);
    expect(draft.offer).toBe(second);
  });
});

describe('Perk draft workflow', () => {
  const perkCount = (run: ReturnType<typeof makeRun>['run']) => run.getStats().perks.length;

  it('off a Floor, queues one draft per Tier crossed, including several in one update', () => {
    const events = new EventBus();
    const run = createRun(events, { seed: 'perks', characterId: 'lint', area: 'neighborhood' }, { hazards: false, pickups: false });
    const seen: number[] = [];
    // Listeners see the draft already queued for the Tier they are told about.
    events.on('tierUp', () => seen.push(run.perkDraft.pending));
    const from = run.tier;
    run.bunny.setRadius(run.bunny.radius * 3);
    run.update(1 / 60);
    const crossed = run.tier - from;
    expect(crossed).toBeGreaterThanOrEqual(2);
    expect(seen).toEqual(Array.from({ length: crossed }, (_, i) => i + 1));
    expect(run.perkDraft.pending).toBe(crossed);
    expect(run.perkDraft.active).toBe(true);
    expect(run.perkDraft.offer.perks).toHaveLength(3);
  });

  it('on a Floor, Tier-ups queue no draft (Perks come from Room rewards)', () => {
    const { run, events } = makeRun();
    const tiers: number[] = [];
    events.on('tierUp', (e) => tiers.push(e.tier));
    run.bunny.setRadius(25);
    run.update(1 / 60);
    expect(tiers).toEqual([2, 3, 4]);
    expect(run.perkDraft.pending).toBe(0);
  });

  it('picks sequentially: each valid choice applies once and prepares the next offer', () => {
    const { run, events } = makeRun();
    const applied: string[] = [];
    events.on('perkApplied', (e) => applied.push(e.perkId));
    run.perkDraft.queue(3);
    const draft = run.perkDraft;
    const serials = new Set<number>();
    for (let left = 3; left > 0; left--) {
      expect(draft.pending).toBe(left);
      const { serial, perks } = draft.offer;
      expect(serials.has(serial)).toBe(false);
      serials.add(serial);
      expect(draft.choose(perks[1]!.id, serial)).toBe(true);
      expect(applied.at(-1)).toBe(perks[1]!.id);
    }
    expect(applied).toHaveLength(3);
    expect(draft.pending).toBe(0);
    expect(draft.active).toBe(false);
    expect(draft.offer.perks).toEqual([]);
  });

  it('rejects stale, invalid and already-consumed choices', () => {
    const { run } = makeRun();
    const draft = run.perkDraft;
    expect(draft.choose('quick_dash')).toBe(false); // nothing pending
    draft.queue(2);
    const first = draft.offer;
    const notOffered = perkRegistry.all().find((p) => !first.perks.includes(p))!;
    expect(draft.choose(notOffered.id)).toBe(false);
    expect(draft.choose('no_such_perk')).toBe(false);
    expect(draft.choose(first.perks[0]!.id, first.serial + 1)).toBe(false);
    expect(draft.pending).toBe(2);
    expect(perkCount(run)).toBe(0);

    expect(draft.choose(first.perks[0]!.id, first.serial)).toBe(true);
    // A second click on the old card (same Perk, old offer) does nothing.
    expect(draft.choose(first.perks[0]!.id, first.serial)).toBe(false);
    expect(draft.pending).toBe(1);
    expect(perkCount(run)).toBe(1);

    const last = draft.offer;
    expect(draft.choose(last.perks[0]!.id, last.serial)).toBe(true);
    expect(draft.choose(last.perks[0]!.id, last.serial)).toBe(false);
    expect(draft.pending).toBe(0);
    expect(perkCount(run)).toBe(2);
  });

  it('rejects choices once the Run has ended', () => {
    const { run } = makeRun();
    run.perkDraft.queue();
    const { perks } = run.perkDraft.offer;
    run.end('quit');
    expect(run.perkDraft.active).toBe(false);
    expect(run.perkDraft.choose(perks[0]!.id)).toBe(false);
    expect(perkCount(run)).toBe(0);
    run.perkDraft.queue();
    expect(run.perkDraft.pending).toBe(1);
  });

  it('drops the remaining drafts once every Perk is owned or maxed', () => {
    const { run } = makeRun({ wide_choice: 1 });
    const draft = run.perkDraft;
    draft.queue(100);
    let picks = 0;
    while (draft.active) {
      expect(draft.choose(draft.offer.perks[0]!.id)).toBe(true);
      picks++;
    }
    expect(draftablePerks(run)).toEqual([]);
    expect(draft.pending).toBe(0);
    expect(picks).toBe(perkCount(run));
    expect(picks).toBeLessThan(100);
    draft.queue();
    expect(draft.pending).toBe(0);
    expect(draft.active).toBe(false);
  });

  it('offers the last Perks left when the pool is smaller than the card count', () => {
    const { run } = makeRun();
    // Regrowth one stack short of its max, Second Wind (unique) not taken: two Perks left, one pick each.
    const keep = ['regrowth', 'second_wind'];
    for (const p of perkRegistry.all()) {
      const stacks = (p.maxStacks ?? 1) - (p.id === 'regrowth' ? 1 : keep.includes(p.id) ? (p.maxStacks ?? 1) : 0);
      for (let i = 0; i < stacks; i++) run.applyPerk(p.id);
    }
    expect(availablePerks(run).map((p) => p.id).sort()).toEqual(keep);
    run.perkDraft.queue(3);
    expect(run.perkDraft.offer.perks.map((p) => p.id).sort()).toEqual(keep);
    expect(run.perkDraft.choose('second_wind')).toBe(true);
    expect(run.perkDraft.offer.perks.map((p) => p.id)).toEqual(['regrowth']);
    expect(run.perkDraft.choose('regrowth')).toBe(true);
    expect(run.perkDraft.pending).toBe(0); // the third draft had nothing left to offer
  });

  it('is seeded: the same seed drafts the same offers', () => {
    const offers = () => {
      const { run } = makeRun({ reroll: 1 });
      run.perkDraft.queue(3);
      const out: string[][] = [];
      run.perkDraft.reroll();
      while (run.perkDraft.active) {
        out.push(run.perkDraft.offer.perks.map((p) => p.id));
        run.perkDraft.choose(run.perkDraft.offer.perks[0]!.id);
      }
      return out;
    };
    expect(offers()).toEqual(offers());
  });

  it('belongs to its Run: a fresh Run on the same events inherits no picks', () => {
    const events = new EventBus();
    const old = createRun(events, { seed: 'replace', characterId: 'lint', modifiers: upgradeModifiers({ reroll: 1 }) });
    old.perkDraft.queue(3);
    old.perkDraft.reroll();
    expect(old.perkDraft.pending).toBe(3);
    old.dispose();

    const run = createRun(events, { seed: 'replace', characterId: 'lint', modifiers: upgradeModifiers({ reroll: 1 }) });
    expect(run.perkDraft.pending).toBe(0);
    expect(run.perkDraft.active).toBe(false);
    expect(run.perkDraft.rerollsLeft).toBe(1);
    // A Room reward of the new Run does not touch the old one.
    run.floor!.goalProgress = run.floor!.goalTarget;
    run.update(1 / 60);
    expect(run.perkDraft.pending).toBe(1);
    expect(old.perkDraft.pending).toBe(3);
  });
});

describe('cap-aware draft', () => {
  it('hides a stat Perk once its stat is at the Character cap', () => {
    const { run } = makeRun({}, 'tumble');
    const aero = perkRegistry.require('aerodynamic');
    expect(perkCapped(run, aero)).toBe(false);
    // Tumble 0.8 × 1.1³ = 1.065 ≥ its 1.05 speed cap.
    for (let i = 0; i < 3; i++) run.applyPerk('aerodynamic');
    expect(run.bunny.stats.get('speed')).toBeCloseTo(1.05);
    expect(perkCapped(run, aero)).toBe(true);
    expect(availablePerks(run).map((p) => p.id)).toContain('aerodynamic');
    expect(draftablePerks(run).map((p) => p.id)).not.toContain('aerodynamic');
    for (let i = 0; i < 10; i++) {
      run.perkDraft.queue();
      expect(run.perkDraft.offer.perks.map((p) => p.id)).not.toContain('aerodynamic');
      run.perkDraft.choose(run.perkDraft.offer.perks.find((p) => p.capStats)?.id ?? run.perkDraft.offer.perks[0]!.id);
    }
  });

  it('hides a floor Perk at the floor (Quick Dash on Tumble)', () => {
    const { run } = makeRun({}, 'tumble');
    const quick = perkRegistry.require('quick_dash');
    run.applyPerk('quick_dash'); // 4 × 0.7 = 2.8 > 2.5
    expect(perkCapped(run, quick)).toBe(false);
    run.applyPerk('quick_dash'); // 1.96 → floored at 2.5
    expect(run.bunny.stats.get('dashCooldown')).toBe(2.5);
    expect(perkCapped(run, quick)).toBe(true);
  });

  it('hides Thick Fur once hit resistance is at the Character cap (Zap: two stacks)', () => {
    const { run } = makeRun({}, 'zap');
    const fur = perkRegistry.require('thick_fur');
    run.applyPerk('thick_fur');
    expect(perkCapped(run, fur)).toBe(false);
    run.applyPerk('thick_fur');
    expect(run.bunny.stats.get('damageReduction')).toBe(0);
    expect(perkCapped(run, fur)).toBe(true);
    expect(draftablePerks(run).map((p) => p.id)).not.toContain('thick_fur');
  });
});

describe('combat hooks', () => {
  it('Bubble Wrap blocks exactly one hit', () => {
    const { run, events } = makeRun();
    let blocked = 0;
    events.on('shieldBlocked', () => blocked++);
    const start = run.bunny.radius;
    run.pickups.activate(pickupRegistry.require('bubble_wrap'));
    expect(run.bunny.damage(0.1, 'roomba')).toBe(false);
    expect(blocked).toBe(1);
    expect(run.bunny.radius).toBe(start);
    run.bunny.invulnerable = 0;
    expect(run.bunny.damage(0.1, 'roomba')).toBe(true);
    expect(run.bunny.radius ** 3).toBeCloseTo(start ** 3 * 0.9);
  });

  it('Bubble Wrap stacks up to 3 charges', () => {
    const { run } = makeRun();
    const wrap = pickupRegistry.require('bubble_wrap');
    for (let i = 0; i < 5; i++) run.pickups.activate(wrap);
    expect(run.bunny.shield).toBe(3);
    for (let i = 0; i < 3; i++) {
      run.bunny.invulnerable = 0;
      expect(run.bunny.damage(1, 'roomba')).toBe(false);
    }
    run.bunny.invulnerable = 0;
    expect(run.bunny.damage(1, 'roomba')).toBe(true);
    expect(run.bunny.shield).toBe(0);
  });

  it('Dust Cloud hides the Bunny until it expires', () => {
    const { run } = makeRun();
    run.pickups.activate(pickupRegistry.require('dust_cloud'));
    expect(run.bunny.hiddenFromHazards).toBe(true);
    expect(run.bunny.damage(1, 'roomba')).toBe(false);
    for (let t = 0; t < 6.1 * 60; t++) run.update(1 / 60);
    expect(run.bunny.hiddenFromHazards).toBe(false);
  });

  it('Second Wind leaves the Bunny at the Core once instead of ending the Run; ordinary hits still land', () => {
    const { run, events } = makeRun({}, 'zap');
    let revived = 0;
    events.on('bunnyRevived', () => revived++);
    run.applyPerk('second_wind');
    const b = run.bunny;
    expect(b.damage(0.1, 'x')).toBe(true);
    expect(revived).toBe(0);
    const above = (b.coreRealRadius * 1.05) / b.unit;
    b.setRadius(above);
    b.invulnerable = 0;
    const tufts = () => run.tufts.live.reduce((v, d) => v + d.tuft!.volume, 0);
    const before = tufts();
    expect(b.wouldDie(0.3)).toBe(true);
    expect(b.damage(0.3, 'x')).toBe(true);
    expect(revived).toBe(1);
    expect(b.realRadius).toBeCloseTo(b.coreRealRadius, 9);
    expect(b.alive).toBe(true);
    expect(run.ended).toBe(false);
    // The mass it lost scatters as Tufts, as for any hit.
    expect(tufts() - before).toBeCloseTo(above ** 3 - b.radius ** 3, 9);
    // Already at the Core with no charge left: the next hit ends the Run.
    b.invulnerable = 0;
    b.damage(0.1, 'x');
    expect(run.ended).toBe(true);
  });

  it('Second Wind blocks a hit outright when the Bunny is already at the Core', () => {
    const { run, events } = makeRun({}, 'zap');
    let revived = 0;
    events.on('bunnyRevived', () => revived++);
    run.applyPerk('second_wind');
    const b = run.bunny;
    b.setRadius(b.coreRealRadius / b.unit);
    const r = b.radius;
    expect(b.damage(0.1, 'x')).toBe(false);
    expect(revived).toBe(1);
    expect(b.radius).toBe(r);
    expect(run.ended).toBe(false);
  });

  describe('Regrowth', () => {
    /** A Run with Regrowth whose size only the Perk (and Tufts the test absorbs) can change. */
    const regrowthRun = () => {
      const { run, events } = makeRun();
      run.applyPerk('regrowth');
      const b = run.bunny;
      // Debris and Hazards would change the size too: every other piece of Debris (the spawner's
      // top-ups) is removed each tick, and the Bunny takes no hits but the test's own.
      const step = (seconds: number) => {
        for (let t = 0; t < Math.round(seconds * 60); t++) {
          const other: Debris[] = [];
          run.debris.forEach((d) => {
            if (!d.tuft) other.push(d);
          });
          for (const d of other) run.debris.remove(d);
          b.invulnerable = 999;
          run.update(1 / 60);
        }
      };
      const hit = (share: number) => {
        b.invulnerable = 0;
        const before = b.radius ** 3;
        expect(b.damage(share, 'x')).toBe(true);
        return before - b.radius ** 3;
      };
      return { run, events, b, step, hit, vol: () => b.radius ** 3 };
    };

    it('regrows all the mass a hit shed, evenly over the 5 s regrowth time, and no more', () => {
      const { b, step, hit, vol } = regrowthRun();
      const start = vol();
      const shed = hit(0.2);
      step(1);
      expect(vol()).toBeCloseTo(start - shed * 0.8, 9);
      step(1.5);
      expect(vol()).toBeCloseTo(start - shed * 0.5, 9);
      step(2.6);
      expect(vol()).toBeCloseTo(start, 9);
      step(5);
      expect(vol()).toBeCloseTo(start, 9);
      expect(b.alive).toBe(true);
    });

    it('counts Tufts re-absorbed in the regrowth time toward it instead of adding to it', () => {
      const { run, step, hit, vol } = regrowthRun();
      const start = vol();
      hit(0.2);
      step(1);
      // Every Tuft picked up at 1 s: the Bunny is whole again, and Regrowth adds nothing more.
      for (const d of [...run.tufts.live]) if (d.alive) run.absorbDebris(d);
      expect(vol()).toBeCloseTo(start, 9);
      step(5);
      expect(vol()).toBeCloseTo(start, 9);
    });

    it('a Tuft picked up part way only brings the regrowth forward', () => {
      const { run, step, hit, vol } = regrowthRun();
      const start = vol();
      const shed = hit(0.2);
      step(1);
      const tuft = run.tufts.live.find((d) => d.alive)!;
      const back = tuft.tuft!.volume;
      run.absorbDebris(tuft);
      expect(vol()).toBeCloseTo(start - shed * 0.8 + back, 9);
      step(4.1);
      expect(vol()).toBeCloseTo(start, 9);
    });

    it('a new hit cancels the rest of the previous regrowth and starts its own', () => {
      const { step, hit, vol } = regrowthRun();
      const start = vol();
      const first = hit(0.2);
      step(2); // 40 % of the first hit regrown
      const second = hit(0.1);
      step(5.1);
      // The second hit's mass all came back; the first hit's last 60 % did not.
      expect(second).toBeGreaterThan(0);
      expect(vol()).toBeCloseTo(start - first * 0.6, 9);
    });

    it('Regrowth still owed survives Save & quit and Resume', () => {
      const { run, step, hit, vol, b } = regrowthRun();
      const start = vol();
      const shed = hit(0.2);
      step(1);
      const snap = run.toSnapshot();
      expect(snap.regrowth?.total).toBeCloseTo(shed, 9);
      const back = createRun(new EventBus(), { seed: snap.seed, characterId: snap.characterId, modifiers: snap.modifiers, resume: snap }, { hazards: false, pickups: false, abilities: false });
      const rb = back.bunny;
      expect(rb.radius ** 3).toBeCloseTo(b.radius ** 3, 6);
      for (let t = 0; t < 5 * 60; t++) {
        back.debris.clear();
        rb.invulnerable = 999;
        back.update(1 / 60);
      }
      // The rest of the shed volume (80 %) comes back after Resume.
      expect(rb.radius ** 3).toBeCloseTo(start, 6);
    });

    it('does nothing without the Perk', () => {
      const { run } = makeRun();
      const b = run.bunny;
      b.damage(0.2, 'x');
      const hurt = b.radius;
      for (let t = 0; t < 6 * 60; t++) {
        run.debris.clear();
        b.invulnerable = 999;
        run.update(1 / 60);
      }
      expect(b.radius).toBe(hurt);
    });
  });

});

describe('shared Perk rules', () => {
  /** A piece of Debris (`kind`: an ordinary piece, scrap, or a Tuft) `dist` Bunny radii from the Bunny's centre. */
  const place = (run: ReturnType<typeof makeRun>['run'], dist: number, kind: 'debris' | 'scrap' | 'tuft', size = run.bunny.radius * 0.2) => {
    const b = run.bunny;
    const type = run.debris.types.findIndex((t) => !t.lockedUntilTier);
    const opts = kind === 'scrap' ? { size, anySize: true } : kind === 'tuft' ? { size, tuft: { volume: size ** 3, expires: run.time + 4 } } : { size };
    return run.debris.spawn(type, b.x + b.radius * dist, b.z, new Rng(1), opts)!;
  };

  it('Static Field: a small magnet that also pulls Tufts and scrap', () => {
    for (const kind of ['debris', 'scrap', 'tuft'] as const) {
      const { run } = makeRun();
      expect(run.bunny.stats.get('magnetRadius')).toBe(0); // Lint has no magnet of its own
      const d = place(run, 1.3, kind);
      const x0 = d.x;
      magnetSystem.update(1 / 60, run);
      expect(d.x).toBe(x0);
      run.applyPerk('static_field');
      magnetSystem.update(1 / 60, run);
      expect(d.x).toBeLessThan(x0);
    }
  });

  it('Sticky Fibers: absorbs bigger Debris, never makes a Hazard absorbable', () => {
    const { run } = makeRun();
    const b = run.bunny;
    const big = place(run, 3, 'debris', b.radius * 0.73);
    expect(canAbsorbDebris(b, big)).toBe(false);
    run.applyPerk('sticky_fibers');
    expect(canAbsorbDebris(b, big)).toBe(true);
    // The Hazard rule reads `absorbRatio`, which the Perk leaves alone.
    expect(b.stats.get('absorbRatio')).toBe(0.7);
    expect(canAbsorb(b.radius, b.stats.get('absorbRatio'), b.radius * 0.73)).toBe(false);
  });

  it('Glutton: +15 % growth from Debris and scrap, none from a swallowed Hazard', () => {
    const grown = (glutton: boolean, kind: 'debris' | 'hazard') => {
      const { run } = makeRun();
      if (glutton) run.applyPerk('glutton');
      const b = run.bunny;
      const before = b.radius ** 3;
      run.absorbMass(b.radius * 0.5, 1, 'test', { x: 0, y: 0, z: 0 }, kind);
      return b.radius ** 3 - before;
    };
    expect(grown(true, 'debris') / grown(false, 'debris')).toBeCloseTo(1.15);
    expect(grown(true, 'hazard') / grown(false, 'hazard')).toBeCloseTo(1);
    // Scrap is Debris: it goes through absorbDebris → absorbMass('debris').
    const { run } = makeRun();
    run.applyPerk('glutton');
    const scrap = place(run, 3, 'scrap');
    let kind = '';
    run.events.on('debrisAbsorbed', (e) => (kind = e.kind));
    run.absorbDebris(scrap);
    expect(kind).toBe('debris');
  });

  it('Collector: set bonuses need 2 Trinkets sharing a tag; tags already at 2 gain theirs at once', () => {
    const { run, events } = makeRun();
    const gained: string[] = [];
    events.on('setBonusGained', (e) => gained.push(e.tag));
    run.takeTrinket('cactus_spine', 'config');
    run.takeTrinket('burr', 'config'); // Sharp 2, Sticky 1
    expect(run.hasSetBonus('sharp')).toBe(false);
    run.applyPerk('collector');
    expect(run.setBonusCount).toBe(2);
    expect(run.hasSetBonus('sharp')).toBe(true);
    expect(run.hasSetBonus('sticky')).toBe(false);
    expect(gained).toEqual(['sharp']);
    run.takeTrinket('chewing_gum', 'config'); // Sticky 2
    expect(gained).toEqual(['sharp', 'sticky']);
    run.takeTrinket('thumbtack', 'config'); // Sharp 3: already on, no second event
    expect(gained).toEqual(['sharp', 'sticky']);
  });
});

describe('Pickups', () => {
  it('timed Pickups refresh instead of stacking, scaled by Hoarder', () => {
    const { run } = makeRun();
    const sugar = pickupRegistry.require('sugar_rush');
    run.pickups.activate(sugar);
    run.pickups.activate(sugar);
    expect(run.bunny.stats.get('speed')).toBeCloseTo(1.5);
    expect(run.pickups.active).toHaveLength(1);
    run.applyPerk('hoarder');
    run.pickups.activate(sugar);
    expect(run.pickups.active[0]!.duration).toBeCloseTo(8 * 1.4);
    for (let t = 0; t < 11.3 * 60; t++) run.update(1 / 60);
    expect(run.pickups.active).toHaveLength(0);
    expect(run.bunny.stats.get('speed')).toBeCloseTo(1);
  });

  it("Crumb Cake restores 10 % of the volume, up to the next Door's maximum; the director spawns floor Pickups over time", () => {
    const { run } = makeRun();
    run.applyPerk('lucky_find');
    run.applyPerk('lucky_find');
    const b = run.bunny;
    const cake = pickupRegistry.require('crumb_cake');
    b.damage(0.2, 'x');
    const hurt = b.radius;
    run.pickups.activate(cake);
    expect(b.radius ** 3).toBeCloseTo(hurt ** 3 * 1.1, 9);
    // Not capped at the largest size this Run (the start): up to the next Door's maximum.
    const max = run.floor!.window.max / b.unit;
    b.setRadius(max * 0.99);
    run.pickups.activate(cake);
    expect(b.radius).toBeCloseTo(max, 9);
    run.pickups.activate(cake);
    expect(b.radius).toBeCloseTo(max, 9);
    let spawned = 0;
    run.events.on('pickupSpawned', () => spawned++);
    run.bunny.invulnerable = TUNING.invulnerability;
    for (let t = 0; t < 40 * 60; t++) run.update(1 / 60);
    expect(spawned).toBeGreaterThan(0);
  });
});
