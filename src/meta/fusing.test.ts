/**
 * Fusing, Stitching, recipe lookup (with the fallback) and the saved shapes they add (docs/design.md,
 * "Fusing (end of Run)", "Merging Keepsakes (Under the Couch)").
 */
import { describe, expect, it } from 'vitest';
import { getKeepsakeType, hoardKey, isLoadoutFor, KEEPSAKE_TYPES, parseHoardKey } from '../data/keepsakes';
import {
  findRecipe,
  FUSING,
  KEEPSAKE_TAGS,
  PATCH_KEEPSAKES,
  recipeBook,
  RECIPES,
  SHARED_KEEPSAKES,
  singleTagResult,
  stitchCost,
  TAG_SETS,
  type Recipe,
} from '../data/sharedKeepsakes';
import { TRINKETS } from '../data/trinkets';
import type { RunStats } from '../game/runStats';
import { KEEPSAKE_TAG_IDS, parseLoadout, SHARED_KEEPSAKE_IDS } from '../shared/keepsakes';
import { validateProgress } from '../shared/progress';
import { progressOf } from './cloudSave';
import { fusePair, fuseLone, fusingOffer, fusingSlots, fusingTrinket, pairRarity, progressBonus, resolveFusing, stitchPlan, type FusingOffer } from './fusing';
import { MetaProgress } from './meta';
import { parseSave, serializeSave, type KeyValueStorage } from './save';

const memStorage = (): KeyValueStorage => {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

const t = (id: keyof typeof TRINKETS) => fusingTrinket(id)!;
const ended = (trinkets: string[], over: Partial<RunStats> = {}, reason: 'died' | 'victory' | 'quit' = 'died') => ({
  runKey: 'run-1',
  reason,
  stats: { trinkets, floor: { row: 1, rows: 4 }, areas: [], ...over } as Pick<RunStats, 'trinkets' | 'floor' | 'areas'>,
});

describe('recipes', () => {
  it('writes a result for every pair of the House tags, Pin Cushion among them, and Fast Feet', () => {
    const house = KEEPSAKE_TAGS.slice(0, 4);
    for (const a of house) for (const b of house) expect(findRecipe([{ id: 'x', tags: [a] }, { id: 'y', tags: [b] }]).recipe, `${a}+${b}`).not.toBeNull();
    expect(RECIPES).toHaveLength(11);
    expect(findRecipe([{ id: 'thumbtack', tags: TRINKETS.thumbtack.tags }, { id: 'fridge_magnet', tags: TRINKETS.fridge_magnet.tags }]).result).toBe('pin_cushion');
    expect(singleTagResult('bouncy').result).toBe('fast_feet');
    expect(singleTagResult('magnetic').result).toBe('magnetism');
  });

  it('reads each input’s main tag; two inputs with one main tag make the single-tag result', () => {
    // Thumbtack is Sharp first: with Cactus Spine (Sharp) it is a same-tag pair.
    const m = findRecipe([{ id: 'thumbtack', tags: TRINKETS.thumbtack.tags }, { id: 'cactus_spine', tags: TRINKETS.cactus_spine.tags }]);
    expect(m).toMatchObject({ key: 'sharp+sharp', result: 'whetstone' });
    // Copper Coil is Magnetic first: with Burr (Sharp first) it makes Pin Cushion.
    expect(findRecipe([{ id: 'copper_coil', tags: TRINKETS.copper_coil.tags }, { id: 'burr', tags: TRINKETS.burr.tags }]).result).toBe('pin_cushion');
  });

  it('falls back to the generic Patch for inputs without a written recipe, one per tag set', () => {
    const m = findRecipe([{ id: 'magnetism', tags: ['magnetic'] }, { id: 'fast_feet', tags: ['bouncy'] }]);
    expect(m).toMatchObject({ key: 'magnetic+bouncy', result: 'patch_magnetic_bouncy', recipe: null });
    expect(singleTagResult('heavy')).toMatchObject({ key: 'heavy+heavy', result: 'patch_heavy', recipe: null });
    // A Patch carries each of its tags' own effect.
    const patch = getKeepsakeType('patch_magnetic_bouncy')!;
    expect(Object.keys(patch.effects).sort()).toEqual(['magnet', 'speed']);
    // Every tag set resolves to exactly one stored type.
    expect(TAG_SETS).toHaveLength(28);
    expect(SHARED_KEEPSAKES).toHaveLength(28);
    expect(PATCH_KEEPSAKES).toHaveLength(17);
    expect(recipeBook()).toHaveLength(28);
  });

  it('prefers the written recipe with the most specific inputs, and adding one is only data', () => {
    const table: Recipe[] = [...RECIPES, { id: 'tack_magnet', inputs: [{ id: 'thumbtack' }, { tag: 'magnetic' }], result: 'dynamo' }];
    const tack = { id: 'thumbtack', tags: TRINKETS.thumbtack.tags };
    expect(findRecipe([tack, { id: 'fridge_magnet', tags: ['magnetic'] }], table)).toMatchObject({ key: 'tack_magnet', result: 'dynamo' });
    expect(findRecipe([{ id: 'safety_pin', tags: ['sharp'] }, { id: 'fridge_magnet', tags: ['magnetic'] }], table).result).toBe('pin_cushion');
    // A three-input recipe is a row like any other.
    const three: Recipe[] = [{ id: 'triple', inputs: [{ tag: 'sharp' }, { tag: 'sharp' }, { tag: 'charged' }], result: 'lightning_rod' }];
    const sharp = { id: 'a', tags: ['sharp'] as const };
    expect(findRecipe([sharp, { id: 'c', tags: ['charged'] }, sharp], three).key).toBe('triple');
  });
});

describe('Fusing', () => {
  it('earns 1 Keepsake for finishing and 1 more for beating the boss; no Trinkets, no offer', () => {
    expect(fusingOffer(ended([]))).toBeNull();
    expect(fusingOffer(ended(['thumbtack']))!.earned).toBe(FUSING.perRun);
    expect(fusingOffer(ended(['thumbtack'], {}, 'victory'))!.earned).toBe(FUSING.perRun + FUSING.perBoss);
  });

  it('raises the rarity by how far the Run got', () => {
    expect(progressBonus('died', { floor: { row: 1, rows: 4 }, areas: [] })).toBe(0);
    expect(progressBonus('died', { floor: { row: 3, rows: 4 }, areas: [] })).toBe(FUSING.bossRoomBonus);
    expect(progressBonus('victory', { floor: { row: 3, rows: 4 }, areas: [] })).toBe(FUSING.bossBeatenBonus);
    // Two Commons early: Common. Common + Rare: the average rounded up. A win adds its bonus.
    expect(fusePair(t('thumbtack'), t('fridge_magnet'), 0).ref).toEqual({ type: 'pin_cushion', rarity: 1 });
    expect(fusePair(t('thumbtack'), t('aa_battery'), 0).ref).toEqual({ type: 'lightning_rod', rarity: 2 });
    expect(fusePair(t('copper_coil'), t('aa_battery'), FUSING.bossBeatenBonus).ref.rarity).toBe(5);
    expect(pairRarity(1, 2)).toBe(2);
  });

  it('a lone Trinket makes its main tag’s single-tag Keepsake one rarity lower, Common at least', () => {
    expect(fuseLone(t('aa_battery'), 0)).toMatchObject({ ref: { type: 'spark_plug', rarity: 1 }, key: 'charged+charged' });
    expect(fuseLone(t('fridge_magnet'), 0).ref).toEqual({ type: 'magnetism', rarity: 1 });
    expect(fuseLone(t('copper_coil'), 1).ref).toEqual({ type: 'magnetism', rarity: 3 });
  });

  it('fuses the pairs the player picks; leftovers are lost; a lone Trinket only when too few are left', () => {
    const offer = fusingOffer(ended(['thumbtack', 'fridge_magnet', 'aa_battery', 'chewing_gum', 'balloon'], {}, 'victory'))!;
    expect(fusingSlots(offer)).toEqual({ pairs: 2, lone: false });
    const r = resolveFusing(offer, [
      ['thumbtack', 'fridge_magnet'],
      ['aa_battery', 'chewing_gum'],
    ]);
    expect(r.ok && r.fused.map((f) => f.ref.type)).toEqual(['pin_cushion', 'static_balloon']);
    expect(resolveFusing(offer, [['thumbtack', 'fridge_magnet']])).toEqual({ ok: false, reason: 'count' });
    expect(resolveFusing(offer, [['thumbtack', 'fridge_magnet'], ['thumbtack', 'balloon']])).toEqual({ ok: false, reason: 'repeat' });
    expect(resolveFusing(offer, [['thumbtack', 'fridge_magnet'], ['burr', 'balloon']])).toEqual({ ok: false, reason: 'unknown' });

    // Won with three Trinkets: one pair, then the last one alone.
    const three = fusingOffer(ended(['thumbtack', 'fridge_magnet', 'aa_battery'], {}, 'victory'))!;
    expect(fusingSlots(three)).toEqual({ pairs: 1, lone: true });
    const r3 = resolveFusing(three, [['thumbtack', 'aa_battery'], ['fridge_magnet']]);
    expect(r3.ok && r3.fused.map((f) => f.ref)).toEqual([
      { type: 'lightning_rod', rarity: 4 },
      { type: 'magnetism', rarity: 2 },
    ]);
    expect(resolveFusing(three, [['thumbtack'], ['fridge_magnet', 'aa_battery']])).toEqual({ ok: false, reason: 'lone' });

    // One Trinket, boss beaten: the second earned Keepsake has nothing left and is not awarded.
    const one: FusingOffer = fusingOffer(ended(['burr'], {}, 'victory'))!;
    expect(fusingSlots(one)).toEqual({ pairs: 0, lone: true });
    const r1 = resolveFusing(one, [['burr']]);
    expect(r1.ok && r1.fused).toHaveLength(1);
  });
});

describe('Stitching', () => {
  it('two different shared Keepsakes make the recipe for their main tags', () => {
    const p = stitchPlan({ ref: { type: 'whetstone', rarity: 2 } }, { ref: { type: 'magnetism', rarity: 3 } });
    expect(p).toEqual({ ok: true, result: { type: 'pin_cushion', rarity: 3 }, owner: null, key: 'sharp+magnetic', cost: stitchCost(3) });
    expect(stitchPlan({ ref: { type: 'magnetism', rarity: 1 } }, { ref: { type: 'magnetism', rarity: 2 } })).toEqual({ ok: false, reason: 'same' });
    // No written recipe: the fallback.
    const f = stitchPlan({ ref: { type: 'fast_feet', rarity: 1 } }, { ref: { type: 'spark_plug', rarity: 1 } });
    expect(f.ok && f.result).toEqual({ type: 'patch_charged_bouncy', rarity: 1 });
  });

  it('a shared Keepsake and an Ability Keepsake make a new version of that Ability: AA Battery’s Charged on Decoy', () => {
    const p = stitchPlan({ ref: { type: 'spark_plug', rarity: 1 } }, { ref: { type: 'long_strand', rarity: 3 }, characterId: 'lint' });
    expect(p).toEqual({ ok: true, result: { type: 'long_strand', rarity: 2, tag: 'charged' }, owner: 'lint', key: 'ability:lint+charged', cost: stitchCost(2) });
    expect(stitchPlan({ ref: { type: 'arc', rarity: 1 }, characterId: 'zap' }, { ref: { type: 'long_strand', rarity: 1 }, characterId: 'lint' })).toEqual({ ok: false, reason: 'abilities' });
  });

  it('MetaProgress spends both inputs and the Fluff, credits the result and learns the recipe', () => {
    const meta = new MetaProgress(memStorage());
    meta.store.update((d) => {
      d.fluff = 1000;
      d.characters.lint = { hoard: { 'long_strand:epic': 1 }, bossesBeaten: ['robovac_9000'] };
    });
    meta.creditFused([
      { ref: { type: 'spark_plug', rarity: 2 }, key: 'charged+charged', from: ['aa_battery'] },
      { ref: { type: 'magnetism', rarity: 2 }, key: 'magnetic+magnetic', from: ['fridge_magnet'] },
    ]);
    expect(meta.recipes).toEqual(['charged+charged', 'magnetic+magnetic']);
    meta.setLastLoadout('lint', [{ type: 'spark_plug', rarity: 2 }]);

    const r = meta.stitch({ ref: { type: 'spark_plug', rarity: 2 } }, { ref: { type: 'long_strand', rarity: 3 }, characterId: 'lint' });
    expect(r).toMatchObject({ ok: true, result: { type: 'long_strand', rarity: 3, tag: 'charged' }, first: true });
    expect(meta.fluff).toBe(1000 - stitchCost(3));
    expect(meta.hoardOf('lint').hoard).toEqual({ 'long_strand+charged:epic': 1 });
    expect(meta.sharedHoard).toEqual({ 'magnetism:rare': 1 });
    expect(meta.knowsRecipe('ability:lint+charged')).toBe(true);
    // The stitched-away Keepsake left the Loadout.
    expect(meta.lastLoadout('lint')).toEqual([]);
    // Inputs gone: the same Stitch is refused without spending.
    expect(meta.stitch({ ref: { type: 'spark_plug', rarity: 2 } }, { ref: { type: 'long_strand', rarity: 3 }, characterId: 'lint' })).toMatchObject({ ok: false, reason: 'missing' });
    expect(meta.fluff).toBe(1000 - stitchCost(3));
  });

  it('Felting and shedding work on shared Keepsakes too', () => {
    const meta = new MetaProgress(memStorage());
    meta.store.update((d) => {
      d.fluff = 1000;
      d.sharedHoard = { 'gum_wad:common': 3 };
    });
    expect(meta.felt(null, { type: 'gum_wad', rarity: 1 })).toMatchObject({ ok: true, result: { type: 'gum_wad', rarity: 2 } });
    expect(meta.sharedHoard).toEqual({ 'gum_wad:rare': 1 });
    expect(meta.shed(null, { type: 'gum_wad', rarity: 2 })).toMatchObject({ ok: true });
    expect(meta.sharedHoard).toEqual({});
  });
});

describe('saved shapes', () => {
  it('Loadouts may name shared types for any Character, and stitched Ability Keepsakes with a tag', () => {
    expect(isLoadoutFor('zap', [{ type: 'pin_cushion', rarity: 2 }, { type: 'arc', rarity: 1, tag: 'sticky' }])).toBe(true);
    expect(isLoadoutFor('lint', [{ type: 'pin_cushion', rarity: 2, tag: 'sharp' }])).toBe(false);
    expect(parseLoadout('zap', [{ type: 'pin_cushion', rarity: 2 }, { type: 'arc', rarity: 1, tag: 'sticky' }])).toEqual([
      { type: 'pin_cushion', rarity: 2 },
      { type: 'arc', rarity: 1, tag: 'sticky' },
    ]);
    expect(parseLoadout('zap', [{ type: 'arc', rarity: 1, tag: 'shiny' }])).toBeNull();
    expect(parseLoadout('zap', [{ type: 'pin_cushion', rarity: 1, tag: 'sharp' }])).toBeNull();
    expect(hoardKey({ type: 'arc', rarity: 3, tag: 'charged' })).toBe('arc+charged:epic');
    expect(parseHoardKey('arc+charged:epic')).toEqual({ type: 'arc', rarity: 3, tag: 'charged' });
    expect(parseHoardKey('pin_cushion+sharp:epic')).toBeNull();
  });

  it('mirrors the shared type ids and tags for the server', () => {
    expect(SHARED_KEEPSAKE_IDS).toEqual(SHARED_KEEPSAKES.map((s) => s.id));
    expect(KEEPSAKE_TAG_IDS).toEqual(KEEPSAKE_TAGS);
    expect(SHARED_KEEPSAKE_IDS.some((id) => KEEPSAKE_TYPES.some((k) => k.id === id))).toBe(false);
  });

  it('the device save keeps shared Keepsakes, known recipes, stitched Keepsakes and Loadouts naming them', () => {
    const meta = new MetaProgress(memStorage());
    meta.store.update((d) => {
      d.characters.lint = { hoard: { 'long_strand+charged:epic': 2 }, bossesBeaten: [] };
    });
    meta.creditFused([{ ref: { type: 'pin_cushion', rarity: 2 }, key: 'sharp+magnetic', from: ['thumbtack', 'fridge_magnet'] }]);
    meta.setLastLoadout('lint', [{ type: 'pin_cushion', rarity: 2 }, { type: 'long_strand', rarity: 3, tag: 'charged' }]);
    const back = parseSave(serializeSave(meta.data)).data;
    expect(back.sharedHoard).toEqual({ 'pin_cushion:rare': 1 });
    expect(back.recipes).toEqual(['sharp+magnetic']);
    expect(back.characters.lint!.hoard).toEqual({ 'long_strand+charged:epic': 2 });
    expect(back.lastLoadout.lint).toEqual([{ type: 'pin_cushion', rarity: 2 }, { type: 'long_strand', rarity: 3, tag: 'charged' }]);
    // Garbage is dropped field by field.
    const bad = parseSave(JSON.stringify({ version: 1, sharedHoard: { 'nope:rare': 1, 'whetstone:epic': 'x', 'dynamo:rare': 2 }, recipes: ['ok+key', 7, 'BAD'] })).data;
    expect(bad.sharedHoard).toEqual({ 'dynamo:rare': 2 });
    expect(bad.recipes).toEqual(['ok+key']);
  });

  it('the cloud save validates and keeps them; a body without them leaves them unknown', () => {
    const meta = new MetaProgress(memStorage());
    meta.store.update((d) => {
      d.characters.zap = { hoard: { 'arc+sticky:common': 1 }, bossesBeaten: [] };
      d.sharedHoard = { 'pin_cushion:rare': 1 };
      d.recipes = ['sharp+magnetic', 'ability:zap+sticky'];
    });
    meta.setLastLoadout('zap', [{ type: 'pin_cushion', rarity: 2 }, { type: 'arc', rarity: 1, tag: 'sticky' }]);
    const p = progressOf(meta.data);
    const v = validateProgress(JSON.parse(JSON.stringify(p)));
    expect(v.ok && v.value).toEqual(p);
    expect(v.ok && v.value.loadouts).toEqual({ zap: [{ type: 'pin_cushion', rarity: 2 }, { type: 'arc', rarity: 1, tag: 'sticky' }] });
    const { sharedHoard: _s, recipes: _r, ...older } = p;
    const o = validateProgress(older);
    expect(o.ok && o.value.sharedHoard).toBeUndefined();
    expect(validateProgress({ ...p, sharedHoard: { 'long_strand:rare': 1 } }).ok).toBe(false);
    expect(validateProgress({ ...p, recipes: ['Not A Key'] }).ok).toBe(false);
  });
});
