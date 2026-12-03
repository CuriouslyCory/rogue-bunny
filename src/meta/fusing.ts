/**
 * Fusing and Stitching rules (pure, no DOM; docs/design.md, "Fusing (end of Run)" and "Merging
 * Keepsakes (Under the Couch)"). Numbers and recipes: src/data/sharedKeepsakes.ts. MetaProgress
 * (./meta.ts) spends and credits what these rules decide; the Fusing screen and Under the Couch only
 * show them.
 *
 * Fusing, at the end of a ranked Run that carried Trinkets:
 * - Every Run earns `FUSING.perRun` Keepsake, win or loss, and beating the boss `FUSING.perBoss` more.
 * - Each earned Keepsake is fused from a pair the player picks. With too few Trinkets left for a
 *   pair, a lone Trinket becomes its main tag's single-tag Keepsake `FUSING.loneDrop` rarity lower
 *   (Common at least). An earned Keepsake with no Trinket left is not awarded; Trinkets left after
 *   every earned Keepsake is fused are lost. A Run without Trinkets pays Fluff only (no offer).
 * - The result comes from the recipe table (`findRecipe`, by main tags, with the generic fallback).
 * - Rarity: the pair's average rarity, rounded up, plus how far the Run got (`progressBonus`:
 *   `bossRoomBonus` for reaching the Boss Room, `bossBeatenBonus` for beating the boss), at most Mythic.
 *
 * Stitching, Under the Couch, for `stitchCost(result rarity)` Fluff:
 * - Two different shared Keepsakes make the recipe for their main tags (a hybrid when they differ).
 * - A shared Keepsake and an Ability Keepsake make a new version of that Ability Keepsake: the same
 *   type carrying the shared one's main tag (`KeepsakeRef.tag`; its effect in
 *   src/abilities/sharedKeepsakeEffects.ts, with `ABILITY_TAG_SPECIALS` such as the Discharging Decoy).
 *   A tag it already had is replaced.
 * - Two Ability Keepsakes don't stitch (Felting merges copies of one).
 * - The result's rarity is the two inputs' average, rounded up.
 */
import { getKeepsakeType, MAX_RARITY, sameKeepsake, type KeepsakeRef, type KeepsakeTypeId } from '../data/keepsakes';
import {
  abilityRecipeKey,
  findRecipe,
  FUSING,
  getSharedKeepsake,
  singleTagResult,
  stitchCost,
  type KeepsakeTag,
  type RecipeItem,
} from '../data/sharedKeepsakes';
import { TRINKETS, type TrinketId } from '../data/trinkets';
import { rarityFromId } from '../data/keepsakes';
import type { RunEndReason, RunStats } from '../game/runStats';

const clampRarity = (r: number): number => Math.max(1, Math.min(MAX_RARITY, Math.round(r)));

/** Two inputs' rarity: their average, rounded up. */
export const pairRarity = (a: number, b: number): number => clampRarity(Math.ceil((a + b) / 2));

/** A Trinket the Run carried, as Fusing reads it. */
export interface FusingTrinket {
  id: TrinketId;
  name: string;
  icon: string;
  tags: readonly KeepsakeTag[];
  rarity: number;
}

export function fusingTrinket(id: string): FusingTrinket | null {
  const t = Object.prototype.hasOwnProperty.call(TRINKETS, id) ? TRINKETS[id as TrinketId] : null;
  if (!t) return null;
  return { id: t.id, name: t.name, icon: t.icon, tags: t.tags, rarity: rarityFromId(t.rarity) ?? 1 };
}

/** What the end of a Run offers to fuse. */
export interface FusingOffer {
  runKey: string;
  /** Keepsakes earned: 1 for finishing, 1 more for beating the boss. */
  earned: number;
  /** The Trinkets carried, in the order taken. */
  trinkets: FusingTrinket[];
  /** Rarity added for how far the Run got. */
  bonus: number;
  bossBeaten: boolean;
}

/** Whether the Run beat its boss: won, or cleared an Area. */
export function beatBoss(reason: RunEndReason, stats: Pick<RunStats, 'areas'>): boolean {
  return reason === 'victory' || (stats.areas ?? []).some((a) => a.cleared);
}

/** Rarity added for how far the Run got: beating the boss, else reaching the Boss Room (the Floor's last row). */
export function progressBonus(reason: RunEndReason, stats: Pick<RunStats, 'areas' | 'floor'>): number {
  if (beatBoss(reason, stats)) return FUSING.bossBeatenBonus;
  const f = stats.floor;
  return f && f.rows > 0 && f.row >= f.rows - 1 ? FUSING.bossRoomBonus : 0;
}

/** The Fusing offer for a finished Run, or null when it carried no Trinket (it pays Fluff only). */
export function fusingOffer(e: { runKey: string; reason: RunEndReason; stats: Pick<RunStats, 'areas' | 'floor' | 'trinkets'> }): FusingOffer | null {
  const trinkets = (e.stats.trinkets ?? []).map(fusingTrinket).filter((t): t is FusingTrinket => t !== null);
  if (trinkets.length === 0) return null;
  const bossBeaten = beatBoss(e.reason, e.stats);
  return { runKey: e.runKey, earned: FUSING.perRun + (bossBeaten ? FUSING.perBoss : 0), trinkets, bonus: progressBonus(e.reason, e.stats), bossBeaten };
}

/** How many Keepsakes an offer can award (pairs, plus one lone Trinket when too few are left for a pair). */
export function fusingSlots(offer: Pick<FusingOffer, 'earned' | 'trinkets'>): { pairs: number; lone: boolean } {
  const n = offer.trinkets.length;
  const pairs = Math.min(offer.earned, Math.floor(n / 2));
  return { pairs, lone: pairs < offer.earned && n - 2 * pairs === 1 };
}

/** One fused Keepsake and the recipe book key it reveals. */
export interface Fused {
  ref: KeepsakeRef;
  key: string;
  /** The Trinket ids it was fused from (one for a lone Trinket). */
  from: string[];
}

const item = (t: FusingTrinket): RecipeItem => ({ id: t.id, tags: t.tags });

/** A pair of Trinkets fused (the recipe for their main tags), with the Run's bonus. */
export function fusePair(a: FusingTrinket, b: FusingTrinket, bonus: number): Fused {
  const m = findRecipe([item(a), item(b)]);
  return { ref: { type: m.result, rarity: clampRarity(pairRarity(a.rarity, b.rarity) + bonus) }, key: m.key, from: [a.id, b.id] };
}

/** A lone Trinket fused: its main tag's single-tag Keepsake, one rarity lower. */
export function fuseLone(a: FusingTrinket, bonus: number): Fused {
  const m = singleTagResult(a.tags[0]!);
  return { ref: { type: m.result, rarity: clampRarity(a.rarity + bonus - FUSING.loneDrop) }, key: m.key, from: [a.id] };
}

export type FusingResult = { ok: true; fused: Fused[] } | { ok: false; reason: 'count' | 'unknown' | 'repeat' | 'lone' };

/**
 * Fuses the player's picks: `groups` holds the pairs (and, last, the lone Trinket when the offer has
 * one). Exactly `fusingSlots` groups: every earned Keepsake that can be made is made. `unknown`: a
 * Trinket the Run didn't carry; `repeat`: one used twice; `lone`: a single where a pair was due.
 */
export function resolveFusing(offer: FusingOffer, groups: ReadonlyArray<readonly string[]>): FusingResult {
  const slots = fusingSlots(offer);
  if (groups.length !== slots.pairs + (slots.lone ? 1 : 0)) return { ok: false, reason: 'count' };
  const used = new Set<string>();
  const fused: Fused[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    const want = i < slots.pairs ? 2 : 1;
    if (g.length !== want) return { ok: false, reason: g.length === 1 ? 'lone' : 'count' };
    const ts = g.map((id) => offer.trinkets.find((t) => t.id === id));
    if (ts.some((t) => !t)) return { ok: false, reason: 'unknown' };
    for (const id of g) {
      if (used.has(id)) return { ok: false, reason: 'repeat' };
      used.add(id);
    }
    fused.push(want === 2 ? fusePair(ts[0]!, ts[1]!, offer.bonus) : fuseLone(ts[0]!, offer.bonus));
  }
  return { ok: true, fused };
}

// --- Stitching ---

/** One input to Stitching: a shared Keepsake, or an Ability Keepsake with the Character that holds it. */
export interface StitchInput {
  ref: KeepsakeRef;
  /** For an Ability Keepsake: the Character whose Hoard holds it. */
  characterId?: string;
}

export type StitchPlan =
  | { ok: true; result: KeepsakeRef; /** Where the result goes: a Character's Hoard, or null for the shared Hoard. */ owner: string | null; key: string; cost: number }
  | { ok: false; reason: 'unknown' | 'same' | 'abilities' };

const sharedItem = (type: KeepsakeTypeId): RecipeItem | null => {
  const t = getSharedKeepsake(type);
  return t ? { id: t.id, tags: t.tags } : null;
};

/** What stitching `a` and `b` would make (see the file header). */
export function stitchPlan(a: StitchInput, b: StitchInput): StitchPlan {
  const ta = getKeepsakeType(a.ref.type);
  const tb = getKeepsakeType(b.ref.type);
  if (!ta || !tb) return { ok: false, reason: 'unknown' };
  const rarity = pairRarity(a.ref.rarity, b.ref.rarity);
  if (ta.characterId === null && tb.characterId === null) {
    if (ta.id === tb.id) return { ok: false, reason: 'same' };
    const m = findRecipe([sharedItem(ta.id)!, sharedItem(tb.id)!]);
    const result = { type: m.result, rarity };
    return { ok: true, result, owner: null, key: m.key, cost: stitchCost(rarity) };
  }
  if (ta.characterId !== null && tb.characterId !== null) return { ok: false, reason: 'abilities' };
  const [shared, ability] = ta.characterId === null ? [a, b] : [b, a];
  const abilityType = getKeepsakeType(ability.ref.type)!;
  if (!ability.characterId || abilityType.characterId !== ability.characterId) return { ok: false, reason: 'unknown' };
  const tag = getSharedKeepsake(shared.ref.type)!.tags[0]!;
  const result: KeepsakeRef = { type: ability.ref.type, rarity, tag };
  if (sameKeepsake(result, ability.ref)) return { ok: false, reason: 'same' };
  return { ok: true, result, owner: ability.characterId, key: abilityRecipeKey(ability.characterId, tag), cost: stitchCost(rarity) };
}

// --- The browser's Fusing step ---

/**
 * Which finished Run still has a Fusing offer to show (the browser holds one, `fusingSession()`).
 * Only ranked Runs fuse (as only they drop Keepsakes: not `?debug`, `?area=` or after the cheat
 * code); `ranked` is set on runStarted and cleared on cheatsUnlocked. Each Run is fused once; the
 * offer lives in memory, so reloading before the Fusing screen closes forfeits it.
 */
export class FusingSession {
  ranked = false;
  private offer: FusingOffer | null = null;
  private readonly done = new Set<string>();

  /** The offer for a finished Run not fused yet, or null (unranked, no Trinkets, or already fused). */
  offerFor(e: { runKey: string; reason: RunEndReason; stats: Pick<RunStats, 'areas' | 'floor' | 'trinkets'> }): FusingOffer | null {
    if (this.done.has(e.runKey)) return null;
    if (this.offer?.runKey !== e.runKey) this.offer = this.ranked ? fusingOffer(e) : null;
    return this.offer;
  }

  /** The Run's Fusing is over (fused, or nothing to fuse): it is never offered again. */
  complete(runKey: string): void {
    this.done.add(runKey);
    if (this.offer?.runKey === runKey) this.offer = null;
  }
}

let session: FusingSession | null = null;

export function fusingSession(): FusingSession {
  session ??= new FusingSession();
  return session;
}
