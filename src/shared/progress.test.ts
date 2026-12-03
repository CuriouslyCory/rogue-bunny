import { describe, expect, it } from 'vitest';
import { UNLOCKS } from '../data/unlocks';
import { UPGRADES } from '../data/upgrades';
import { defaultSave } from '../meta/save';
import { BOUNDS as LEADERBOARD_BOUNDS } from './leaderboard';
import { KEEPSAKE_RARITY_IDS, KEEPSAKE_STACK_MAX, KEEPSAKE_TAG_IDS, SHARED_KEEPSAKE_IDS, SHARED_KEEPSAKE_TYPES } from './keepsakes';
import { compareProgress, isEmptyProgress, MAX_PROGRESS_BYTES, mergeUniverses, PROGRESS_BOUNDS, sameProgress, validateProgress, type Progress } from './progress';
import { CREDITED_RUNS_MAX, MAX_RUN_KEY_LENGTH } from './runCredit';

const p = (over: Partial<Progress> = {}, stats: Partial<Progress['stats']> = {}): Progress => ({
  fluff: 50,
  upgrades: { reroll: 1 },
  unlocks: ['safety_pin'],
  characters: {},
  universes: 0,
  ...over,
  stats: { runs: 3, wins: 0, bestRadius: 12.5, bestTier: 3, totalFluffEarned: 90, keepsakesEarned: 0, ...stats },
});

describe('validateProgress', () => {
  it('accepts a normal save and drops zero levels', () => {
    const v = validateProgress(p({ upgrades: { reroll: 1, wide_choice: 0 } }));
    expect(v).toEqual({ ok: true, value: p({ upgrades: { reroll: 1 } }) });
  });

  it('accepts every real unlock id and drops repeats', () => {
    const unlocks = UNLOCKS.map((u) => u.id);
    expect(validateProgress(p({ unlocks })).ok).toBe(true);
    expect(validateProgress(p({ unlocks: ['safety_pin', 'safety_pin'] }))).toEqual({ ok: true, value: p({ unlocks: ['safety_pin'] }) });
  });

  it('accepts every real Upgrade id at max level, and a fresh save', () => {
    const upgrades = Object.fromEntries(UPGRADES.map((u) => [u.id, u.maxLevel]));
    expect(validateProgress(p({ upgrades })).ok).toBe(true);
    const fresh = defaultSave();
    expect(validateProgress({ fluff: fresh.fluff, upgrades: fresh.upgrades, unlocks: fresh.unlocks, stats: fresh.stats }).ok).toBe(true);
    expect(validateProgress({ fluff: fresh.fluff, upgrades: fresh.upgrades, unlocks: fresh.unlocks, characters: fresh.characters, stats: fresh.stats }).ok).toBe(true);
  });

  it('accepts any best radius the leaderboard accepts (a Globe Run reaches millions of cm)', () => {
    expect(validateProgress(p({}, { bestRadius: 6_711_310, bestTier: 13 })).ok).toBe(true);
    expect(PROGRESS_BOUNDS.bestRadius).toBe(LEADERBOARD_BOUNDS.maxRadius.max);
  });

  it.each([
    ['not an object', 'x', 'body'],
    ['negative fluff', p({ fluff: -1 }), 'fluff'],
    ['fractional fluff', p({ fluff: 1.5 }), 'fluff'],
    ['huge fluff', p({ fluff: PROGRESS_BOUNDS.fluff + 1 }), 'fluff'],
    ['upgrades array', { ...p(), upgrades: [] }, 'upgrades'],
    ['bad upgrade id', p({ upgrades: { 'Bad Id': 1 } }), 'upgrades'],
    ['bad level', p({ upgrades: { reroll: 1.2 } }), 'upgrades'],
    ['too many upgrades', p({ upgrades: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`u${i}`, 1])) }), 'upgrades'],
    ['missing unlocks', { ...p(), unlocks: undefined }, 'unlocks'],
    ['unlocks object', { ...p(), unlocks: {} }, 'unlocks'],
    ['bad unlock id', p({ unlocks: ['Bad Id'] }), 'unlocks'],
    ['non-string unlock', { ...p(), unlocks: [3] }, 'unlocks'],
    ['too many unlocks', p({ unlocks: Array.from({ length: 65 }, (_, i) => `u${i}`) }), 'unlocks'],
    ['missing stats', { fluff: 1, upgrades: {}, unlocks: [] }, 'stats'],
    ['wins above runs', p({}, { wins: 4 }), 'stats.wins'],
    ['huge radius', p({}, { bestRadius: PROGRESS_BOUNDS.bestRadius * 1.01 }), 'stats.bestRadius'],
    ['NaN radius', p({}, { bestRadius: Number.NaN }), 'stats.bestRadius'],
    ['string total', p({}, { totalFluffEarned: '9' as unknown as number }), 'stats.totalFluffEarned'],
    ['negative universes', p({ universes: -1 }), 'universes'],
    ['fractional universes', p({ universes: 1.5 }), 'universes'],
  ])('rejects %s', (_, body, field) => {
    const v = validateProgress(body);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.field).toBe(field);
  });
});

describe('progress comparison', () => {
  it('orders by lifetime Fluff, then Runs', () => {
    expect(compareProgress(p({}, { totalFluffEarned: 100 }), p({}, { totalFluffEarned: 90 }))).toBeGreaterThan(0);
    expect(compareProgress(p({}, { totalFluffEarned: 90, runs: 2 }), p({}, { totalFluffEarned: 90, runs: 3 }))).toBeLessThan(0);
    // Spending changes neither counter.
    expect(compareProgress(p({ fluff: 0, upgrades: { fast_feet: 3 } }), p())).toBe(0);
  });

  it('detects empty and equal saves', () => {
    expect(isEmptyProgress({ ...p(), unlocks: ['safety_pin'], fluff: 0, upgrades: {}, stats: { runs: 0, wins: 0, bestRadius: 0, bestTier: 0, totalFluffEarned: 0, keepsakesEarned: 0 } })).toBe(false);
    expect(isEmptyProgress({ fluff: 0, upgrades: {}, unlocks: [], characters: {}, universes: 0, stats: { runs: 0, wins: 0, bestRadius: 0, bestTier: 0, totalFluffEarned: 0, keepsakesEarned: 0 } })).toBe(true);
    expect(isEmptyProgress(p())).toBe(false);
    expect(sameProgress(p({ upgrades: { a: 1, b: 2 } }), p({ upgrades: { b: 2, a: 1 } }))).toBe(true);
    expect(sameProgress(p(), p({ fluff: 51 }))).toBe(false);
    expect(sameProgress(p({ unlocks: ['a', 'b'] }), p({ unlocks: ['b', 'a'] }))).toBe(true);
    expect(sameProgress(p({ unlocks: ['a'] }), p({ unlocks: ['a', 'b'] }))).toBe(false);
    expect(sameProgress(p(), p({ upgrades: { fast_feet: 1, magnetism: 1 } }))).toBe(false);
  });
});

describe('universes', () => {
  it('reads a missing field as 0, compares it in sameProgress but not compareProgress, and merges to the max', () => {
    const { universes: _, ...old } = p();
    expect(validateProgress(old)).toEqual({ ok: true, value: p() });
    expect(validateProgress(p({ universes: 3 }))).toEqual({ ok: true, value: p({ universes: 3 }) });
    expect(sameProgress(p({ universes: 1 }), p())).toBe(false);
    expect(compareProgress(p({ universes: 5 }), p())).toBe(0);
    expect(isEmptyProgress(p({ fluff: 0, upgrades: {}, universes: 1 }, { runs: 0, totalFluffEarned: 0 }))).toBe(false);
    expect(mergeUniverses(2, 5)).toBe(5);
    expect(mergeUniverses(4, undefined)).toBe(4);
  });
});

describe('characters (Keepsake Hoards)', () => {
  const hoards = { lint: { hoard: { 'thick_clog:common': 4, 'reclaim:rare': 1 }, bossesBeaten: ['robovac_9000', 'street_sweeper'] } };

  it('accepts Hoards, drops empty cells and Characters, and reads a missing field as {}', () => {
    const v = validateProgress(p({ characters: { ...hoards, zap: { hoard: { 'arc:epic': 0 }, bossesBeaten: [] } } }));
    expect(v).toEqual({ ok: true, value: p({ characters: hoards }) });
    const { characters: _c, ...older } = p();
    const old = validateProgress(older);
    expect(old.ok && old.value.characters).toEqual({});
    // Older bundles also lack stats.keepsakesEarned.
    const { keepsakesEarned: _k, ...oldStats } = p().stats;
    const o2 = validateProgress({ ...older, stats: oldStats });
    expect(o2.ok && o2.value.stats.keepsakesEarned).toBe(0);
  });

  it('converts Hoard keys from before rarities (grades 1–10, two to a rarity), adding their counts', () => {
    // A stored row from before rarities, as production held it.
    const v = validateProgress(p({ characters: { zap: { hoard: { 'arc:5': 1, 'live_wire:1': 1, 'live_wire:2': 1, 'static_cling:9': 60, 'static_cling:10': 60 }, bossesBeaten: ['ice_sheet'] } } }));
    expect(v.ok && v.value.characters).toEqual({ zap: { hoard: { 'arc:epic': 1, 'live_wire:common': 2, 'static_cling:mythic': 99 }, bossesBeaten: ['ice_sheet'] } });
  });

  it.each([
    ['unknown character', { bob: { hoard: {}, bossesBeaten: [] } }, 'characters'],
    ['prototype key', JSON.parse('{"constructor": {"hoard": {}, "bossesBeaten": []}}') as unknown, 'characters'],
    ["another character's type", { lint: { hoard: { 'arc:common': 1 }, bossesBeaten: [] } }, 'characters.lint.hoard'],
    ['an unknown rarity', { lint: { hoard: { 'reclaim:ultra': 1 }, bossesBeaten: [] } }, 'characters.lint.hoard'],
    ['old grade 11', { lint: { hoard: { 'reclaim:11': 1 }, bossesBeaten: [] } }, 'characters.lint.hoard'],
    ['old grade 01', { lint: { hoard: { 'reclaim:01': 1 }, bossesBeaten: [] } }, 'characters.lint.hoard'],
    ['count over 99', { lint: { hoard: { 'reclaim:common': 100 }, bossesBeaten: [] } }, 'characters.lint.hoard'],
    ['fractional count', { lint: { hoard: { 'reclaim:common': 1.5 }, bossesBeaten: [] } }, 'characters.lint.hoard'],
    ['missing bossesBeaten', { lint: { hoard: {} } }, 'characters.lint'],
    ['bad boss id', { lint: { hoard: {}, bossesBeaten: ['Robo Vac'] } }, 'characters.lint.bossesBeaten'],
    ['array', [], 'characters'],
  ])('rejects %s', (_, characters, field) => {
    const v = validateProgress({ ...p(), characters });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.field).toBe(field);
  });

  it('compares Hoards in sameProgress but not in compareProgress', () => {
    const a = p({ characters: hoards });
    const reordered = { lint: { hoard: { 'reclaim:rare': 1, 'thick_clog:common': 4 }, bossesBeaten: ['street_sweeper', 'robovac_9000'] } };
    expect(sameProgress(a, p({ characters: reordered }))).toBe(true);
    expect(sameProgress(a, p())).toBe(false);
    expect(sameProgress(a, p({ characters: { lint: { ...hoards.lint, hoard: { 'thick_clog:common': 1, 'thick_clog:rare': 1, 'reclaim:rare': 1 } } } }))).toBe(false);
    // Felting changes the Hoard (and spends Fluff) but no lifetime counter.
    expect(compareProgress(a, p({ fluff: 0 }))).toBe(0);
    expect(isEmptyProgress(p({ fluff: 0, upgrades: {}, characters: hoards }, { runs: 0, totalFluffEarned: 0 }))).toBe(false);
  });
});

describe('loadouts (remembered Loadouts)', () => {
  const loadouts = { lint: [{ type: 'reclaim', rarity: 2 }, { type: 'reclaim', rarity: 2 }], zap: [{ type: 'arc', rarity: 5 }] };

  it('accepts Loadouts, drops empty ones, converts old slots and leaves a missing field undefined', () => {
    expect(validateProgress(p({ loadouts: { ...loadouts, tumble: [] } }))).toEqual({ ok: true, value: p({ loadouts }) });
    const v = validateProgress(p());
    expect(v.ok && 'loadouts' in v.value).toBe(false);
    const old = validateProgress({ ...p(), loadouts: { tumble: [{ type: 'snowball', grade: 6 }] } });
    expect(old.ok && old.value.loadouts).toEqual({ tumble: [{ type: 'feast', rarity: 3 }] });
  });

  it.each([
    ['unknown character', { bob: [] }, 'loadouts'],
    ['array', [], 'loadouts'],
    ["another character's type", { lint: [{ type: 'arc', rarity: 1 }] }, 'loadouts.lint'],
    ['three slots', { lint: [{ type: 'reclaim', rarity: 1 }, { type: 'reclaim', rarity: 1 }, { type: 'reclaim', rarity: 1 }] }, 'loadouts.lint'],
    ['rarity 6', { lint: [{ type: 'reclaim', rarity: 6 }] }, 'loadouts.lint'],
  ])('rejects %s', (_, raw, field) => {
    const v = validateProgress({ ...p(), loadouts: raw });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.field).toBe(field);
  });

  it('compares Loadouts (slot order counts; missing reads as none) in sameProgress but not in compareProgress', () => {
    const a = p({ loadouts: { lint: [{ type: 'reclaim', rarity: 1 }, { type: 'thick_clog', rarity: 1 }] } });
    expect(sameProgress(a, p({ loadouts: { lint: [{ type: 'reclaim', rarity: 1 }, { type: 'thick_clog', rarity: 1 }] } }))).toBe(true);
    expect(sameProgress(a, p({ loadouts: { lint: [{ type: 'thick_clog', rarity: 1 }, { type: 'reclaim', rarity: 1 }] } }))).toBe(false);
    expect(sameProgress(a, p())).toBe(false);
    expect(sameProgress(p({ loadouts: {} }), p())).toBe(true);
    expect(compareProgress(a, p())).toBe(0);
  });

  it('carries creditedRuns (missing reads as unknown), compares it as a set, and bounds it', () => {
    const v = validateProgress({ ...p(), creditedRuns: ['k1', 'k2', 'k1'] });
    expect(v).toEqual({ ok: true, value: { ...p(), creditedRuns: ['k1', 'k2'] } });
    const plain = validateProgress(p());
    expect(plain.ok && plain.value.creditedRuns).toBeUndefined();
    const bad = validateProgress({ ...p(), creditedRuns: 'k1' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.field).toBe('creditedRuns');
    expect(sameProgress(p({ creditedRuns: ['k1', 'k2'] }), p({ creditedRuns: ['k2', 'k1'] }))).toBe(true);
    expect(sameProgress(p({ creditedRuns: ['k1'] }), p({ creditedRuns: ['k2'] }))).toBe(false);
    expect(sameProgress(p({ creditedRuns: ['k1'] }), p())).toBe(true);
    expect(compareProgress(p({ creditedRuns: ['k1'] }), p())).toBe(0);
  });
});

describe('MAX_PROGRESS_BYTES (api/progress.ts)', () => {
  it('fits the largest body validateProgress accepts: every Hoard cell, tagged or not, every shared cell and each list at its bound', () => {
    /** `n` distinct ids of `len` characters. */
    const ids = (n: number, len: number, alphabet = 'abcdefghijklmnopqrstuvwxyz') =>
      Array.from({ length: n }, (_, i) => `${alphabet[i % alphabet.length]}${String(i).padStart(len - 1, '0')}`);
    const full = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, KEEPSAKE_STACK_MAX]));
    const characters = Object.fromEntries(
      Object.entries(SHARED_KEEPSAKE_TYPES).map(([id, types]) => [
        id,
        {
          hoard: full(types.flatMap((t) => ['', ...KEEPSAKE_TAG_IDS.map((tag) => `+${tag}`)].flatMap((tag) => KEEPSAKE_RARITY_IDS.map((r) => `${t}${tag}:${r}`)))),
          bossesBeaten: ids(PROGRESS_BOUNDS.bossesBeaten, 40),
        },
      ]),
    );
    const longest = KEEPSAKE_TAG_IDS.reduce((a, b) => (b.length > a.length ? b : a));
    const body = {
      fluff: PROGRESS_BOUNDS.fluff,
      upgrades: Object.fromEntries(ids(PROGRESS_BOUNDS.upgradeCount, 40).map((u) => [u, PROGRESS_BOUNDS.upgradeLevel])),
      unlocks: ids(PROGRESS_BOUNDS.unlockCount, 40),
      characters,
      sharedHoard: full(SHARED_KEEPSAKE_IDS.flatMap((t) => KEEPSAKE_RARITY_IDS.map((r) => `${t}:${r}`))),
      recipes: ids(PROGRESS_BOUNDS.recipeCount, 64),
      loadouts: Object.fromEntries(Object.entries(SHARED_KEEPSAKE_TYPES).map(([id, types]) => [id, [types[0], types[1]].map((type) => ({ type, rarity: 5, tag: longest }))])),
      stats: { runs: PROGRESS_BOUNDS.count, wins: PROGRESS_BOUNDS.count, bestRadius: PROGRESS_BOUNDS.bestRadius, bestTier: PROGRESS_BOUNDS.bestTier, totalFluffEarned: PROGRESS_BOUNDS.count * 100, keepsakesEarned: PROGRESS_BOUNDS.count },
      universes: PROGRESS_BOUNDS.count,
      creditedRuns: ids(CREDITED_RUNS_MAX, MAX_RUN_KEY_LENGTH),
    };
    const v = validateProgress(body);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    // Nothing was dropped: the body is as big as the validator lets it be.
    expect(Object.keys(v.value.characters.lint!.hoard)).toHaveLength(SHARED_KEEPSAKE_TYPES.lint!.length * (KEEPSAKE_TAG_IDS.length + 1) * KEEPSAKE_RARITY_IDS.length);
    expect(v.value.recipes).toHaveLength(PROGRESS_BOUNDS.recipeCount);
    const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
    expect(bytes).toBeGreaterThan(16_384); // the old limit refused it
    expect(bytes).toBeLessThanOrEqual(MAX_PROGRESS_BYTES);
  });
});
