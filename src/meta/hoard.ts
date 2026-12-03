/**
 * Pure helpers for a Character's Hoard (Keepsake counts by "type:rarity", or "type+tag:rarity" for a
 * stitched one), the shared Keepsake Hoard (shared Keepsakes from Fusing and Stitching, usable by any
 * Character) and Loadouts, shared by the save (sanitising), MetaProgress (felting, shedding, drops,
 * Fusing, Stitching) and the UI.
 */
import {
  getKeepsakeType,
  hoardKey,
  HOARD_STACK_MAX,
  isLoadoutFor,
  isSharedType,
  keepsakeTypesFor,
  LOADOUT_SLOTS,
  parseHoardKey,
  refFromStored,
  sameKeepsake,
  type KeepsakeRef,
  type Loadout,
} from '../data/keepsakes';
import { KEEPSAKE_TAGS, SHARED_KEEPSAKES } from '../data/sharedKeepsakes';

/** Keepsake counts by Hoard key (1–99; empty cells are left out). */
export type HoardCells = Record<string, number>;

/** One Character's Keepsakes in the save. */
export interface CharacterHoard {
  /** "type:rarity" ("thick_clog:epic") → count (1–99; empty cells are left out). */
  hoard: Record<string, number>;
  /** Ids of the bosses this Character has absorbed (sets the Felting ceiling and first kills). */
  bossesBeaten: string[];
}

export const emptyCharacterHoard = (): CharacterHoard => ({ hoard: {}, bossesBeaten: [] });

/** Most boss ids kept per Character (more than the game will ever have). */
export const MAX_BOSSES_BEATEN = 32;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** True for a Character that has Keepsake types. */
export const hasKeepsakes = (characterId: string): boolean => keepsakeTypesFor(characterId).length > 0;

/** Count of one Keepsake in a Hoard. */
export function countOf(h: CharacterHoard | undefined, ref: KeepsakeRef): number {
  return h?.hoard[hoardKey(ref)] ?? 0;
}

/** Count of one Keepsake in a set of cells (the shared Hoard). */
export function countIn(cells: HoardCells | undefined, ref: KeepsakeRef): number {
  return cells?.[hoardKey(ref)] ?? 0;
}

/** Adds `n` (may be negative) to a cell, bounded to 0..99. Returns the change actually applied. */
export function addToCells(cells: HoardCells, ref: KeepsakeRef, n: number): number {
  const key = hoardKey(ref);
  const before = cells[key] ?? 0;
  const after = Math.max(0, Math.min(HOARD_STACK_MAX, before + n));
  if (after > 0) cells[key] = after;
  else delete cells[key];
  return after - before;
}

/** Adds `n` (may be negative) to a Character's Hoard cell, bounded to 0..99. Returns the change actually applied. */
export function addToHoard(h: CharacterHoard, ref: KeepsakeRef, n: number): number {
  return addToCells(h.hoard, ref, n);
}

type Entry = KeepsakeRef & { count: number };

/** Non-empty cells, by type order, then untagged before each tag (in tag order), then rarity. */
function entriesOf(cells: HoardCells | undefined, typeOrder: readonly string[]): Entry[] {
  if (!cells) return [];
  const out: Entry[] = [];
  for (const [key, count] of Object.entries(cells)) {
    const ref = parseHoardKey(key);
    if (ref && count > 0 && typeOrder.includes(ref.type)) out.push({ ...ref, count });
  }
  const tagRank = (r: KeepsakeRef) => (r.tag ? KEEPSAKE_TAGS.indexOf(r.tag) + 1 : 0);
  return out.sort((a, b) => typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type) || tagRank(a) - tagRank(b) || a.rarity - b.rarity);
}

/** Every non-empty cell of a Character's Hoard, by type order, tag, then rarity. */
export function hoardEntries(characterId: string, h: CharacterHoard | undefined): Entry[] {
  return entriesOf(h?.hoard, keepsakeTypesFor(characterId).map((t) => t.id));
}

/** Every non-empty cell of the shared Keepsake Hoard, by type order then rarity. */
export function sharedHoardEntries(shared: HoardCells | undefined): Entry[] {
  return entriesOf(shared, SHARED_KEEPSAKES.map((t) => t.id));
}

/**
 * Keeps the Loadout slots the Hoards can still fill (two slots of the same Keepsake need two of it):
 * Ability Keepsakes from the Character's Hoard, shared ones from the shared Hoard. In order. Drops
 * anything that isn't the Character's (or shared) or is malformed.
 */
export function repairLoadout(characterId: string, loadout: readonly unknown[] | undefined, h: CharacterHoard | undefined, shared?: HoardCells): KeepsakeRef[] {
  const out: KeepsakeRef[] = [];
  if (!Array.isArray(loadout)) return out;
  for (const k of loadout) {
    if (out.length >= LOADOUT_SLOTS || !isObj(k)) continue;
    const ref = refFromStored(k);
    if (!ref || !isLoadoutFor(characterId, [ref])) continue;
    const n = out.filter((o) => sameKeepsake(o, ref)).length + 1;
    const have = isSharedType(ref.type) ? countIn(shared, ref) : countOf(h, ref);
    if (have < n) continue;
    out.push(ref);
  }
  return out;
}

/** Sanitises the stored shared Keepsake Hoard (never throws): known shared types, counts 1–99. */
export function sanitizeSharedHoard(raw: unknown): HoardCells {
  const out: HoardCells = {};
  if (!isObj(raw)) return out;
  for (const [key, n] of Object.entries(raw)) {
    const ref = parseHoardKey(key);
    if (!ref || !isSharedType(ref.type) || typeof n !== 'number' || !Number.isFinite(n)) continue;
    const c = Math.min(HOARD_STACK_MAX, Math.floor(n));
    if (c > 0) out[hoardKey(ref)] = c;
  }
  return out;
}

/** Sanitises one Character's stored Hoard (never throws). Keys from before rarities are converted, their counts added up. */
export function sanitizeCharacterHoard(characterId: string, raw: unknown): CharacterHoard {
  const out = emptyCharacterHoard();
  if (!isObj(raw)) return out;
  if (isObj(raw.hoard)) {
    for (const [key, n] of Object.entries(raw.hoard)) {
      const ref = parseHoardKey(key, true);
      if (!ref || getKeepsakeType(ref.type)?.characterId !== characterId) continue;
      if (typeof n !== 'number' || !Number.isFinite(n)) continue;
      const k = hoardKey(ref);
      const c = Math.min(HOARD_STACK_MAX, (out.hoard[k] ?? 0) + Math.floor(n));
      if (c > 0) out.hoard[k] = c;
    }
  }
  if (Array.isArray(raw.bossesBeaten)) {
    for (const b of raw.bossesBeaten) {
      if (typeof b === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(b) && !out.bossesBeaten.includes(b) && out.bossesBeaten.length < MAX_BOSSES_BEATEN) out.bossesBeaten.push(b);
    }
  }
  return out;
}

/** Same Keepsakes in the same slots. */
export function sameLoadout(a: Loadout | undefined, b: Loadout | undefined): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((k, i) => sameKeepsake(k, y[i]));
}
