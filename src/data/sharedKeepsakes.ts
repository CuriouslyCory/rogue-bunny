/**
 * Shared Keepsakes, recipes, Fusing and Stitching (docs/design.md, "Fusing (end of Run)", "Keepsakes
 * (brought into a Run)", "Merging Keepsakes (Under the Couch)"). Pure data and lookups; the rules that
 * spend and credit them live in src/meta/fusing.ts and src/meta/meta.ts, the in-Run effects in
 * src/abilities/sharedKeepsakeEffects.ts. Every number is a starting value to tune.
 *
 * A shared Keepsake has one or two **tags** and is usable by any Character. Its effects are simple:
 * rarity-scaled stat changes (below the Character's caps, like a Perk), wider weak points, and Trinket
 * rules it carries into the Run (`rules`: the Trinket's rule fires as if the Bunny held it).
 *
 * **Recipes are data.** A recipe takes a list of inputs (tags, or specific Trinket or Keepsake ids)
 * and names a result. Phase 1 writes a result for every pair of the four House tags (6 hybrids and 4
 * same-tag results, Pin Cushion among them) plus Fast Feet (two Bouncy). Any inputs without a written
 * recipe get the generic tag-based fallback: a "Patch" Keepsake carrying each tag's own effect
 * (`TAG_EFFECTS`), one per tag set, so every result is still a stored type. Adding a recipe, a hybrid of
 * hybrids or a three-input merge is a new `RECIPES` row (and, for a new result, a new type here).
 *
 * Lookup (`findRecipe`): the written recipe with the most id inputs that matches wins; a tag input
 * matches an input's **main tag** (its first). With no written recipe, the result is the Patch for the
 * inputs' distinct main tags (at most two, in input order). Two inputs with one main tag make that
 * tag's single-tag result.
 */
import type { EffectValue, KeepsakeType } from './keepsakes';
import { TRINKETS } from './trinkets';

/** A Trinket or Keepsake trait (docs/design.md, "Trinkets"). The House's Trinkets use the first four. */
export type KeepsakeTag = 'sharp' | 'magnetic' | 'charged' | 'sticky' | 'bouncy' | 'heavy' | 'hot';

export const KEEPSAKE_TAGS: readonly KeepsakeTag[] = ['sharp', 'magnetic', 'charged', 'sticky', 'bouncy', 'heavy', 'hot'];

export const TAG_INFO: Readonly<Record<KeepsakeTag, { readonly name: string; readonly icon: string }>> = {
  sharp: { name: 'Sharp', icon: '📍' },
  magnetic: { name: 'Magnetic', icon: '🧲' },
  charged: { name: 'Charged', icon: '⚡' },
  sticky: { name: 'Sticky', icon: '🍯' },
  bouncy: { name: 'Bouncy', icon: '🏀' },
  heavy: { name: 'Heavy', icon: '🪨' },
  hot: { name: 'Hot', icon: '🔥' },
};

export function isKeepsakeTag(v: unknown): v is KeepsakeTag {
  return typeof v === 'string' && (KEEPSAKE_TAGS as readonly string[]).includes(v);
}

/**
 * The effects a shared Keepsake (or a tag on a stitched Ability Keepsake) can have. Stat keys add to a
 * Bunny stat below the Character's cap: `add` adds the value, `mul` multiplies by (1 + value), `cut`
 * multiplies by (1 − value). `widen` widens each edge of every weak-point arc by that many degrees.
 */
export type SharedEffectKey = 'widen' | 'magnet' | 'dashCooldown' | 'guard' | 'speed' | 'knockback' | 'dashSpeed';

export const SHARED_EFFECT_STATS = {
  magnet: { stat: 'magnetRadius', op: 'add' },
  dashCooldown: { stat: 'dashCooldown', op: 'cut' },
  guard: { stat: 'damageReduction', op: 'add' },
  speed: { stat: 'speed', op: 'mul' },
  knockback: { stat: 'knockbackResistance', op: 'add' },
  dashSpeed: { stat: 'dashSpeed', op: 'mul' },
} as const satisfies Record<Exclude<SharedEffectKey, 'widen'>, { stat: string; op: 'add' | 'mul' | 'cut' }>;

/**
 * Each tag's own effect, at a single-tag Keepsake's strength (common → mythic). Single-tag results
 * use it as it is; a Patch (the fallback) gets each of its tags' at `FALLBACK_PAIR_SHARE`; a stitched
 * Ability Keepsake gets its tag's at `ABILITY_TAG_SHARE`.
 */
export const TAG_EFFECTS: Readonly<Record<KeepsakeTag, { readonly key: SharedEffectKey; readonly value: EffectValue }>> = {
  sharp: { key: 'widen', value: { common: 4, mythic: 12 } },
  magnetic: { key: 'magnet', value: { common: 0.2, mythic: 0.8 } },
  charged: { key: 'dashCooldown', value: { common: 0.05, mythic: 0.2 } },
  sticky: { key: 'guard', value: { common: 0.03, mythic: 0.12 } },
  bouncy: { key: 'speed', value: { common: 0.05, mythic: 0.15 } },
  heavy: { key: 'knockback', value: { common: 0.05, mythic: 0.2 } },
  hot: { key: 'dashSpeed', value: { common: 0.05, mythic: 0.2 } },
};

/** Share of each tag's effect a two-tag Patch (the fallback result) carries. */
export const FALLBACK_PAIR_SHARE = 0.6;
/** Share of its tag's effect a stitched Ability Keepsake carries (on top of its Ability effect). */
export const ABILITY_TAG_SHARE = 0.5;

/** Trinket rules a shared Keepsake can carry into a Run (their numbers stay in TRINKET_EFFECTS). */
export type TrinketRuleId = 'cactus_spine' | 'aa_battery' | 'chewing_gum' | 'balloon' | 'burr' | 'copper_coil' | 'paper_clip';

export type AuthoredSharedKeepsakeId =
  | 'whetstone'
  | 'magnetism'
  | 'spark_plug'
  | 'gum_wad'
  | 'fast_feet'
  | 'pin_cushion'
  | 'lightning_rod'
  | 'bramble'
  | 'dynamo'
  | 'lint_roller'
  | 'static_balloon';

/** The fallback result for a tag set without a written recipe ("patch_heavy", "patch_sharp_bouncy"). */
export type PatchKeepsakeId = `patch_${KeepsakeTag}` | `patch_${KeepsakeTag}_${KeepsakeTag}`;

export type SharedKeepsakeTypeId = AuthoredSharedKeepsakeId | PatchKeepsakeId;

export interface SharedKeepsakeType extends Omit<KeepsakeType, 'id' | 'characterId'> {
  id: SharedKeepsakeTypeId;
  /** Shared Keepsakes belong to no Character. */
  characterId: null;
  /** One or two tags; the first is its main tag (what recipes read). */
  tags: readonly KeepsakeTag[];
  /** Rarity-scaled effects by `SharedEffectKey`. */
  effects: Readonly<Partial<Record<SharedEffectKey, EffectValue>>>;
  /** Trinket rules it carries. */
  rules: readonly TrinketRuleId[];
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const n1 = (x: number): string => (Math.round(x * 10) / 10).toString();
const n2 = (x: number): string => (Math.round(x * 100) / 100).toString();

/** One effect in words, at a value. */
export function describeSharedEffect(key: SharedEffectKey, v: number): string {
  switch (key) {
    case 'widen':
      return `weak points ${Math.round(v * 2)}° wider`;
    case 'magnet':
      return `magnet +${n1(v)} r`;
    case 'dashCooldown':
      return `Dash cooldown −${pct(v)}`;
    case 'guard':
      return `hits shed ${pct(v)} less`;
    case 'speed':
      return `speed +${pct(v)}`;
    case 'knockback':
      return `knockback resistance +${n2(v)}`;
    case 'dashSpeed':
      return `Dash speed +${pct(v)}`;
  }
}

const EFFECT_ORDER: readonly SharedEffectKey[] = ['widen', 'magnet', 'dashCooldown', 'guard', 'speed', 'knockback', 'dashSpeed'];

function sharedType(
  id: SharedKeepsakeTypeId,
  name: string,
  icon: string,
  tags: readonly KeepsakeTag[],
  effects: Partial<Record<SharedEffectKey, EffectValue>>,
  rules: readonly TrinketRuleId[] = [],
  lead = '',
): SharedKeepsakeType {
  return {
    id,
    characterId: null,
    name,
    icon,
    tags,
    effects,
    rules,
    describe: (v) => {
      const parts = [
        ...rules.map((r) => TRINKETS[r].description),
        ...EFFECT_ORDER.filter((k) => effects[k]).map((k) => describeSharedEffect(k, v(k))),
      ];
      const text = parts.join('; ');
      return lead ? `${lead}: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text.charAt(0).toUpperCase() + text.slice(1);
    },
  };
}

const tagValue = (tag: KeepsakeTag, share = 1): Partial<Record<SharedEffectKey, EffectValue>> => {
  const e = TAG_EFFECTS[tag];
  return { [e.key]: { common: e.value.common * share, mythic: e.value.mythic * share } };
};

/** The written shared Keepsakes: five single-tag results and six hybrids. */
export const AUTHORED_SHARED_KEEPSAKES: readonly SharedKeepsakeType[] = [
  // Single-tag (two Trinkets with one main tag, or a lone Trinket one rarity lower): the tag's own effect.
  sharedType('whetstone', 'Whetstone', '🪒', ['sharp'], tagValue('sharp')),
  sharedType('magnetism', 'Magnetism', '🧲', ['magnetic'], tagValue('magnetic')),
  sharedType('spark_plug', 'Spark Plug', '🔌', ['charged'], tagValue('charged')),
  sharedType('gum_wad', 'Gum Wad', '🍬', ['sticky'], tagValue('sticky')),
  // The Fast Feet Upgrade, back as a Keepsake (no Bouncy Trinkets in the House yet).
  sharedType('fast_feet', 'Fast Feet', '👟', ['bouncy'], tagValue('bouncy')),
  // Hybrids: a Trinket rule of their own plus a smaller stat.
  sharedType('pin_cushion', 'Pin Cushion', '🪡', ['sharp', 'magnetic'], { magnet: { common: 0.15, mythic: 0.5 } }, ['burr'], 'Magnetic pull drags Hazards onto the spikes'),
  sharedType('lightning_rod', 'Lightning Rod', '🔱', ['sharp', 'charged'], { dashCooldown: { common: 0.03, mythic: 0.12 } }, ['cactus_spine']),
  sharedType('bramble', 'Bramble', '🌿', ['sharp', 'sticky'], { widen: { common: 3, mythic: 8 } }, ['chewing_gum']),
  sharedType('dynamo', 'Dynamo', '🌀', ['magnetic', 'charged'], { magnet: { common: 0.1, mythic: 0.4 } }, ['copper_coil']),
  sharedType('lint_roller', 'Lint Roller', '🧻', ['magnetic', 'sticky'], { guard: { common: 0.02, mythic: 0.08 } }, ['paper_clip']),
  sharedType('static_balloon', 'Static Balloon', '🎈', ['charged', 'sticky'], { dashCooldown: { common: 0.03, mythic: 0.12 } }, ['balloon']),
];

/** A recipe input: any input whose main tag is `tag`, or the Trinket or Keepsake with this id. */
export type RecipeInput = { readonly tag: KeepsakeTag } | { readonly id: string };

export interface Recipe {
  /** Recipe book key (unique). */
  readonly id: string;
  readonly inputs: readonly RecipeInput[];
  readonly result: SharedKeepsakeTypeId;
}

/** Tags in `KEEPSAKE_TAGS` order. */
const byTagOrder = (tags: readonly KeepsakeTag[]): KeepsakeTag[] => [...tags].sort((a, b) => KEEPSAKE_TAGS.indexOf(a) - KEEPSAKE_TAGS.indexOf(b));

/** Recipe book key for two main tags ("sharp+magnetic", "sharp+sharp"). */
export function tagRecipeKey(a: KeepsakeTag, b: KeepsakeTag): string {
  return byTagOrder([a, b]).join('+');
}

const tagRecipe = (a: KeepsakeTag, b: KeepsakeTag, result: AuthoredSharedKeepsakeId): Recipe => ({ id: tagRecipeKey(a, b), inputs: [{ tag: a }, { tag: b }], result });

/** The written recipes (one result per House tag pair, plus Fast Feet). */
export const RECIPES: readonly Recipe[] = [
  tagRecipe('sharp', 'sharp', 'whetstone'),
  tagRecipe('magnetic', 'magnetic', 'magnetism'),
  tagRecipe('charged', 'charged', 'spark_plug'),
  tagRecipe('sticky', 'sticky', 'gum_wad'),
  tagRecipe('bouncy', 'bouncy', 'fast_feet'),
  tagRecipe('sharp', 'magnetic', 'pin_cushion'),
  tagRecipe('sharp', 'charged', 'lightning_rod'),
  tagRecipe('sharp', 'sticky', 'bramble'),
  tagRecipe('magnetic', 'charged', 'dynamo'),
  tagRecipe('magnetic', 'sticky', 'lint_roller'),
  tagRecipe('charged', 'sticky', 'static_balloon'),
];

/** Every tag set a recipe can resolve to: 7 single tags and 21 pairs, in book order. */
export const TAG_SETS: readonly (readonly KeepsakeTag[])[] = KEEPSAKE_TAGS.flatMap((a, i) => [[a], ...KEEPSAKE_TAGS.slice(i + 1).map((b) => [a, b])]);

/** The fallback type id for a tag set ("patch_heavy", "patch_sharp_bouncy"). */
export function patchId(tags: readonly KeepsakeTag[]): PatchKeepsakeId {
  return `patch_${byTagOrder([...new Set(tags)]).join('_')}` as PatchKeepsakeId;
}

/** The generic result for every tag set without a written recipe: each tag's own effect. */
export const PATCH_KEEPSAKES: readonly SharedKeepsakeType[] = TAG_SETS.filter((set) => {
  const [a, b = a] = set;
  return !RECIPES.some((r) => r.id === tagRecipeKey(a!, b!));
}).map((set) => {
  const share = set.length > 1 ? FALLBACK_PAIR_SHARE : 1;
  const name = `${set.map((t) => TAG_INFO[t].name).join('-')} Patch`;
  return sharedType(patchId(set), name, '🧶', set, Object.assign({}, ...set.map((t) => tagValue(t, share))));
});

export const SHARED_KEEPSAKES: readonly SharedKeepsakeType[] = [...AUTHORED_SHARED_KEEPSAKES, ...PATCH_KEEPSAKES];

export function getSharedKeepsake(id: string): SharedKeepsakeType | undefined {
  return SHARED_KEEPSAKES.find((t) => t.id === id);
}

/** The Trinket rules a Loadout's shared Keepsakes carry. */
export function loadoutRules(loadout: readonly { type: string }[]): ReadonlySet<TrinketRuleId> {
  return new Set(loadout.flatMap((k) => getSharedKeepsake(k.type)?.rules ?? []));
}

// --- Recipe lookup ---

/** One input to a recipe: a Trinket or a shared Keepsake (its id and tags, main tag first). */
export interface RecipeItem {
  readonly id: string;
  readonly tags: readonly KeepsakeTag[];
}

export interface RecipeMatch {
  /** Recipe book key: the written recipe's id, or the inputs' tag key for the fallback. */
  key: string;
  result: SharedKeepsakeTypeId;
  /** The written recipe, or null for the fallback. */
  recipe: Recipe | null;
}

const inputMatches = (input: RecipeInput, item: RecipeItem): boolean => ('id' in input ? input.id === item.id : item.tags[0] === input.tag);

/** True if the recipe's inputs can be matched one to one with the items. */
function matchesAll(inputs: readonly RecipeInput[], items: readonly RecipeItem[]): boolean {
  if (inputs.length !== items.length) return false;
  const used = new Array<boolean>(items.length).fill(false);
  const go = (i: number): boolean => {
    if (i === inputs.length) return true;
    for (let j = 0; j < items.length; j++) {
      if (used[j] || !inputMatches(inputs[i]!, items[j]!)) continue;
      used[j] = true;
      if (go(i + 1)) return true;
      used[j] = false;
    }
    return false;
  };
  return go(0);
}

/** The distinct main tags of the items, in input order (at most two). */
export function mainTags(items: readonly RecipeItem[]): KeepsakeTag[] {
  const out: KeepsakeTag[] = [];
  for (const it of items) {
    const t = it.tags[0];
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 2);
}

/** What `items` make: the most specific written recipe, else the fallback Patch for their main tags. */
export function findRecipe(items: readonly RecipeItem[], table: readonly Recipe[] = RECIPES): RecipeMatch {
  let best: Recipe | null = null;
  let bestIds = -1;
  for (const r of table) {
    if (!matchesAll(r.inputs, items)) continue;
    const ids = r.inputs.filter((i) => 'id' in i).length;
    if (ids > bestIds) [best, bestIds] = [r, ids];
  }
  if (best) return { key: best.id, result: best.result, recipe: best };
  const tags = mainTags(items);
  const [a, b = a] = tags;
  if (!a) throw new Error('findRecipe: inputs without tags');
  const key = tagRecipeKey(a, b!);
  const written = table.find((r) => r.id === key);
  return written ? { key, result: written.result, recipe: written } : { key, result: patchId(tags), recipe: null };
}

/** The single-tag result for a tag (what a lone Trinket fuses into). */
export function singleTagResult(tag: KeepsakeTag, table: readonly Recipe[] = RECIPES): RecipeMatch {
  const item = { id: '', tags: [tag] };
  return findRecipe([item, item], table);
}

// --- Recipe book ---

export interface RecipeBookEntry {
  /** Key stored once the recipe is known. */
  key: string;
  /** The inputs as the book shows them. */
  inputs: string;
  result: SharedKeepsakeTypeId;
}

/** Every tag pair (and written id recipe) in the book, written ones first. */
export function recipeBook(table: readonly Recipe[] = RECIPES): RecipeBookEntry[] {
  const out: RecipeBookEntry[] = [];
  const label = (i: RecipeInput) => ('tag' in i ? TAG_INFO[i.tag].name : (TRINKETS[i.id as keyof typeof TRINKETS]?.name ?? getSharedKeepsake(i.id)?.name ?? i.id));
  for (const r of table) out.push({ key: r.id, inputs: r.inputs.map(label).join(' + '), result: r.result });
  for (const set of TAG_SETS) {
    const [a, b = a] = set;
    const key = tagRecipeKey(a!, b!);
    if (out.some((e) => e.key === key)) continue;
    out.push({ key, inputs: `${TAG_INFO[a!].name} + ${TAG_INFO[b!].name}`, result: patchId(set) });
  }
  return out;
}

/** Book key for a stitched Ability Keepsake: the Character whose Ability it changes, and the tag. */
export function abilityRecipeKey(characterId: string, tag: KeepsakeTag): string {
  return `ability:${characterId}+${tag}`;
}

/**
 * Written new versions of an Ability (a shared Keepsake stitched to one of its Keepsakes). Without
 * one, the stitched Ability Keepsake gains its tag's own effect at `ABILITY_TAG_SHARE` (also given to
 * these). Lint + Charged: the Decoy discharges when a Hazard clogs on it or shoots it.
 */
export const ABILITY_TAG_SPECIALS: readonly { id: 'decoy_discharge'; characterId: string; tag: KeepsakeTag; name: string; description: string }[] = [
  { id: 'decoy_discharge', characterId: 'lint', tag: 'charged', name: 'Discharging Decoy', description: 'your Decoy discharges when it is hit, stunning Hazards near it' },
];

export function abilitySpecial(characterId: string | null | undefined, tag: KeepsakeTag | undefined) {
  return ABILITY_TAG_SPECIALS.find((s) => s.characterId === characterId && s.tag === tag);
}

/** Discharging Decoy: reach (r, from the Decoy to a Hazard's edge) and stun (s). */
export const DECOY_DISCHARGE = { radius: 3, stun: 1 } as const;

// --- Fusing and Stitching numbers ---

export const FUSING = {
  /** Keepsakes every Run earns (win or loss), and the extra one for beating the boss. */
  perRun: 1,
  perBoss: 1,
  /**
   * How far the Run got raises the rarity: reaching the Boss Room adds `bossRoomBonus`, beating the
   * boss `bossBeatenBonus` (instead). Base rarity: the two Trinkets' average, rounded up.
   */
  bossRoomBonus: 1,
  bossBeatenBonus: 2,
  /** A lone Trinket fuses this many rarities lower (Common at least). */
  loneDrop: 1,
} as const;

/** Fluff to stitch two Keepsakes into a result of `rarity`: 30 × r² (common 30 … mythic 750). */
export const stitchCost = (rarity: number): number => 30 * rarity * rarity;
