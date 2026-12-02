/**
 * Keepsake ids and bounds shared by the client and the Vercel functions (cloud save Hoards,
 * leaderboard Loadouts). Mirrored from `src/data/keepsakes.ts`; `keepsakes.test.ts` asserts the
 * mirror matches. Pure and dependency-free (see the note in `./score.ts`).
 */

/** Ability Keepsake type ids per Character, mirrored from KEEPSAKE_TYPES (test-synced). */
export const SHARED_KEEPSAKE_TYPES: Readonly<Record<string, readonly string[]>> = {
  lint: ['long_strand', 'quick_shed', 'thick_clog', 'dinner_bell', 'reclaim'],
  tumble: ['dense_core', 'lingering_mass', 'collapse', 'feast', 'unmoved'],
  zap: ['live_wire', 'long_reach', 'arc', 'static_cling', 'grounding'],
};

/**
 * Shared Keepsake type ids (from Fusing and Stitching, usable by any Character), mirrored from
 * SHARED_KEEPSAKES in src/data/sharedKeepsakes.ts (test-synced): the written results, then the
 * fallback Patches.
 */
export const SHARED_KEEPSAKE_IDS: readonly string[] = [
  'whetstone', 'magnetism', 'spark_plug', 'gum_wad', 'fast_feet', 'pin_cushion', 'lightning_rod', 'bramble', 'dynamo', 'lint_roller', 'static_balloon',
  'patch_sharp_bouncy', 'patch_sharp_heavy', 'patch_sharp_hot', 'patch_magnetic_bouncy', 'patch_magnetic_heavy', 'patch_magnetic_hot',
  'patch_charged_bouncy', 'patch_charged_heavy', 'patch_charged_hot', 'patch_sticky_bouncy', 'patch_sticky_heavy', 'patch_sticky_hot',
  'patch_bouncy_heavy', 'patch_bouncy_hot', 'patch_heavy', 'patch_heavy_hot', 'patch_hot',
];

/** Keepsake tags (mirrors KEEPSAKE_TAGS, test-synced): a stitched Ability Keepsake carries one. */
export const KEEPSAKE_TAG_IDS: readonly string[] = ['sharp', 'magnetic', 'charged', 'sticky', 'bouncy', 'heavy', 'hot'];

/** True for a shared Keepsake type id. */
export function isSharedKeepsakeId(type: unknown): type is string {
  return typeof type === 'string' && SHARED_KEEPSAKE_IDS.includes(type);
}

/** True for a Keepsake tag id. */
export function isKeepsakeTagId(tag: unknown): tag is string {
  return typeof tag === 'string' && KEEPSAKE_TAG_IDS.includes(tag);
}

/**
 * Tumble's type ids from before Amass replaced Hunker, mapped to their replacements (mirrors
 * LEGACY_KEEPSAKE_TYPES, test-synced). Old cloud saves, leaderboard rows and cached clients still
 * send them; they are read as the new ids.
 */
export const LEGACY_KEEPSAKE_TYPES: Readonly<Record<string, string>> = {
  loose_roots: 'lingering_mass',
  bristle_back: 'collapse',
  snowball: 'feast',
  dead_weight: 'dense_core',
  thick_undercoat: 'unmoved',
};

/** A stored type id as today's id (legacy ids renamed; anything else, including non-strings, unchanged). */
export function currentKeepsakeTypeId<T>(type: T): T | string {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_KEEPSAKE_TYPES, type) ? LEGACY_KEEPSAKE_TYPES[type]! : type;
}

/** Rarities 1..KEEPSAKE_MAX_RARITY (mirrors MAX_RARITY). */
export const KEEPSAKE_MAX_RARITY = 5;
/** Rarity ids in order, common = 1 (mirrors RARITIES[].id). Hoard keys use these ("thick_clog:epic"). */
export const KEEPSAKE_RARITY_IDS: readonly string[] = ['common', 'rare', 'epic', 'legendary', 'mythic'];
/** Most Keepsakes of one type and rarity a Hoard holds (mirrors HOARD_STACK_MAX). */
export const KEEPSAKE_STACK_MAX = 99;
/** Keepsake slots in a Loadout (mirrors LOADOUT_SLOTS). */
export const KEEPSAKE_LOADOUT_SLOTS = 2;

export interface SharedKeepsakeRef {
  type: string;
  rarity: number;
  /** A stitched Ability Keepsake's tag (never on a shared type). */
  tag?: string;
}

/** The Character's mirrored type ids (undefined for an unknown Character). */
export function keepsakeTypesForCharacter(characterId: string): readonly string[] | undefined {
  return Object.prototype.hasOwnProperty.call(SHARED_KEEPSAKE_TYPES, characterId) ? SHARED_KEEPSAKE_TYPES[characterId] : undefined;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** True if `type` is one of the Character's own Keepsake types. */
export function isKeepsakeTypeFor(characterId: string, type: unknown): type is string {
  return typeof type === 'string' && (keepsakeTypesForCharacter(characterId)?.includes(type) ?? false);
}

export function isKeepsakeRarity(rarity: unknown): rarity is number {
  return typeof rarity === 'number' && Number.isInteger(rarity) && rarity >= 1 && rarity <= KEEPSAKE_MAX_RARITY;
}

/**
 * A grade 1–10 from before rarities as a rarity (1–2 common … 9–10 mythic), or null. Mirrors
 * `rarityFromLegacyGrade`; old leaderboard rows, cloud saves and cached clients still send grades.
 */
export function rarityFromGrade(grade: unknown): number | null {
  return typeof grade === 'number' && Number.isInteger(grade) && grade >= 1 && grade <= 10 ? Math.ceil(grade / 2) : null;
}

/**
 * Validates an untrusted Loadout for a Character: an array of 0–2 `{ type, rarity, tag? }` with the
 * Character's own Ability types (optionally with a tag) or shared types (no tag), duplicates allowed,
 * and rarities 1–5. A slot from an older client, `{ type, grade }` (1–10) or a legacy Tumble type, is
 * converted. Returns a clean copy or null.
 */
export function parseLoadout(characterId: string, raw: unknown): SharedKeepsakeRef[] | null {
  if (!Array.isArray(raw) || raw.length > KEEPSAKE_LOADOUT_SLOTS) return null;
  const out: SharedKeepsakeRef[] = [];
  for (const k of raw) {
    if (!isObj(k)) return null;
    const type = currentKeepsakeTypeId(k.type);
    const shared = isSharedKeepsakeId(type);
    if (!shared && !isKeepsakeTypeFor(characterId, type)) return null;
    if (k.tag !== undefined && (shared || !isKeepsakeTagId(k.tag))) return null;
    const rarity = k.rarity !== undefined ? (isKeepsakeRarity(k.rarity) ? k.rarity : null) : rarityFromGrade(k.grade);
    if (rarity === null) return null;
    out.push(k.tag !== undefined ? { type: type as string, rarity, tag: k.tag as string } : { type: type as string, rarity });
  }
  return out;
}

/** Hoard key for a type, tag and rarity ("thick_clog:epic", "thick_clog+charged:epic"). */
export function sharedHoardKey(ref: SharedKeepsakeRef): string {
  return `${ref.type}${ref.tag ? `+${ref.tag}` : ''}:${KEEPSAKE_RARITY_IDS[ref.rarity - 1]}`;
}

/** Parses a key of the shared Keepsake Hoard ("pin_cushion:rare"), or null. */
export function parseSharedKeepsakeKey(key: string): SharedKeepsakeRef | null {
  const i = key.lastIndexOf(':');
  if (i <= 0) return null;
  const type = key.slice(0, i);
  const id = KEEPSAKE_RARITY_IDS.indexOf(key.slice(i + 1));
  return isSharedKeepsakeId(type) && id >= 0 ? { type, rarity: id + 1 } : null;
}

/**
 * Parses a Hoard key ("thick_clog:epic") for a Character, or null. A key from before rarities
 * ("thick_clog:6") or with a legacy Tumble type ("snowball:epic") is converted; callers re-key with
 * `sharedHoardKey` and add counts together.
 */
export function parseSharedHoardKey(characterId: string, key: string): SharedKeepsakeRef | null {
  const i = key.lastIndexOf(':');
  if (i <= 0) return null;
  const [stored, tag, extra] = key.slice(0, i).split('+');
  const type = currentKeepsakeTypeId(stored);
  const r = key.slice(i + 1);
  if (!isKeepsakeTypeFor(characterId, type) || extra !== undefined) return null;
  if (tag !== undefined && !isKeepsakeTagId(tag)) return null;
  const withTag = (rarity: number): SharedKeepsakeRef => (tag ? { type, rarity, tag } : { type, rarity });
  const id = KEEPSAKE_RARITY_IDS.indexOf(r);
  if (id >= 0) return withTag(id + 1);
  const grade = Number(r);
  const rarity = /^\d+$/.test(r) && String(grade) === r && !tag ? rarityFromGrade(grade) : null;
  return rarity === null ? null : withTag(rarity);
}
