/**
 * Meta-progression on top of SaveStore: Fluff wallet, Upgrade purchases, Run awards,
 * last Character and Difficulty, settings, each Character's Keepsake Hoard (credit, Felting,
 * shedding, the remembered Loadout), and the shared Keepsakes (Fusing, Stitching, the recipe book;
 * rules in ./fusing.ts). `getMeta()` returns the browser singleton (localStorage).
 *
 * Every check that decides a write (can this be afforded? is the Keepsake still there?) runs inside
 * the store's update callback, on the freshly read save, so another tab's spend is never undone.
 */
import type { DifficultyId } from '../data/difficulty';
import { copyRef, FELT_INPUT, feltCeiling, feltCost, getKeepsakeType, HOARD_STACK_MAX, isSharedType, MAX_RARITY, shedValue, type KeepsakeRef, type Loadout } from '../data/keepsakes';
import { PROGRESS_BOUNDS } from '../shared/progress';
import { getUnlock } from '../data/unlocks';
import { getUpgrade } from '../data/upgrades';
import type { StatModifier } from '../entities/stats';
import type { RunEndReason } from '../game/runStats';
import { CREDITED_RUNS_MAX, type CreditStats } from '../shared/runCredit';
import { AREA_ORDER } from '../world/types';
import { CreditedRunsMirrorStore } from './creditedRuns';
import { fluffForRun } from './fluff';
import { stitchPlan, type Fused, type StitchInput, type StitchPlan } from './fusing';
import { addToCells, addToHoard, countIn, countOf, emptyCharacterHoard, hasKeepsakes, repairLoadout, sameLoadout, type CharacterHoard, type HoardCells } from './hoard';
import { browserStorage, browserStorageEvents, type KeyValueStorage, type SaveData, type SaveSettings, SaveStore, type StorageEventSource, type StoreStatus } from './save';
import { levelOf, upgradeCost, upgradeModifiers } from './upgrades';

declare module '../core/events' {
  interface GameEvents {
    /**
     * Fluff for a finished Run. `pending`: the Run is credited by the Account's answer, not yet
     * (`amount` is what it will be; `total` the wallet without it): it fires again with `pending:
     * false` once the credit lands, `amount: 0` if the server refused it (src/meta/savedRuns.ts).
     */
    fluffAwarded: { runKey: string; amount: number; total: number; reason: RunEndReason; pending: boolean };
    upgradePurchased: { upgradeId: string; level: number; cost: number; fluffLeft: number };
    /** An unlock was bought in the Shop (src/data/unlocks.ts). */
    unlockPurchased: { unlockId: string; cost: number; fluffLeft: number };
  }
}

/** What crediting a Run reads: the `runEnded` payload, or a ledger row (docs/adr/0003). */
export interface RunCreditInput {
  runKey: string;
  reason: RunEndReason;
  stats: CreditStats;
}

export interface RunAward {
  fluff: number;
  total: number;
  newBestRadius: boolean;
  /** The player's Universes count after this Run (one more than before after a Universe victory). */
  universes: number;
}

/** How a credit reached this copy (docs/adr/0003, "Implementation notes"). */
export interface AwardOptions {
  /**
   * The Account's ledger has, or will get, a row for this key (default): it is remembered in the
   * synced `creditedRuns`. False for a Run credited with no Account: no row will ever exist for it,
   * so it is remembered on this device only and takes no slot from keys the sweep can bring back.
   */
  ledger?: boolean;
  /**
   * Count a Universe victory in `universes` (default). False for a ledger row that reached this
   * copy by the sweep or an upload's answer: another device's Run (its copy counted it, and the
   * cloud save's merge keeps the larger count), or this copy's own Run whose key a merge dropped
   * while the larger count survived. Only the device that ended the Run counts it.
   */
  countUniverse?: boolean;
}

/** The Area whose `victory` ends the story (the Universe; the only Area that emits one). */
const LAST_AREA = AREA_ORDER[AREA_ORDER.length - 1]!;

/** True for a Run that won the last Area: it counts one more Universe. */
export function endsUniverse(e: Pick<RunCreditInput, 'reason' | 'stats'>): boolean {
  return e.reason === 'victory' && e.stats.area === LAST_AREA;
}

export type BuyResult = { ok: true; level: number; cost: number } | { ok: false; reason: 'maxed' | 'unknown' | 'poor' };

/**
 * Whether three of a Keepsake can be felted into one of the next rarity. `count`: fewer than 3;
 * `max`: already mythic; `ceiling`: the result would pass the Character's ceiling (one rarity above
 * its best boss's peak); `poor`: not enough Fluff; `full`: the result's cell already holds 99.
 */
export type FeltCheck =
  | { ok: true; result: KeepsakeRef; cost: number; ceiling: number }
  | { ok: false; reason: 'unknown' | 'count' | 'max' | 'ceiling' | 'poor' | 'full'; result?: KeepsakeRef; cost?: number; ceiling: number };

export type FeltResult = (FeltCheck & { ok: false }) | { ok: true; result: KeepsakeRef; cost: number; ceiling: number; first: boolean };

export type ShedResult = { ok: true; fluff: number } | { ok: false; reason: 'unknown' | 'none' };

/** Drops Loadout slots the Hoards can no longer fill (after Felting, shedding, Stitching or a swap). */
function repairStoredLoadout(d: SaveData, characterId: string): void {
  const l = d.lastLoadout[characterId];
  if (!l) return;
  const repaired = repairLoadout(characterId, l, d.characters[characterId], d.sharedHoard);
  if (repaired.length) d.lastLoadout[characterId] = repaired;
  else delete d.lastLoadout[characterId];
}

/** The same for every Character (a shared Keepsake can sit in any Character's Loadout). */
function repairAllLoadouts(d: SaveData): void {
  for (const id of Object.keys(d.lastLoadout)) repairStoredLoadout(d, id);
}

/** Whether `d` allows Felting three of `ref` (see FeltCheck). `characterId` null: a shared Keepsake (no ceiling). */
function feltCheckOn(d: SaveData, characterId: string | null, ref: KeepsakeRef): FeltCheck {
  const h = characterId === null ? undefined : d.characters[characterId];
  const cells = characterId === null ? d.sharedHoard : h?.hoard;
  const ceiling = characterId === null ? MAX_RARITY : feltCeiling(h?.bossesBeaten ?? []);
  const type = getKeepsakeType(ref.type);
  if (!type || type.characterId !== characterId) return { ok: false, reason: 'unknown', ceiling };
  if (ref.rarity >= MAX_RARITY) return { ok: false, reason: 'max', ceiling };
  const result = { ...copyRef(ref), rarity: ref.rarity + 1 };
  const cost = feltCost(result.rarity);
  if (countIn(cells, ref) < FELT_INPUT) return { ok: false, reason: 'count', result, cost, ceiling };
  if (result.rarity > ceiling) return { ok: false, reason: 'ceiling', result, cost, ceiling };
  if (countIn(cells, result) >= 99) return { ok: false, reason: 'full', result, cost, ceiling };
  if (d.fluff < cost) return { ok: false, reason: 'poor', result, cost, ceiling };
  return { ok: true, result, cost, ceiling };
}

/** Whether Stitching `a` and `b` can go ahead (`plan` from ./fusing.ts, then counts, room and Fluff). */
export type StitchCheck =
  | { ok: true; result: KeepsakeRef; owner: string | null; key: string; cost: number }
  | { ok: false; reason: 'unknown' | 'same' | 'abilities' | 'missing' | 'full' | 'poor'; result?: KeepsakeRef; cost?: number };

/** The Hoard cells a Stitching input comes from. */
const cellsFor = (d: SaveData, i: StitchInput): HoardCells | undefined => (isSharedType(i.ref.type) ? d.sharedHoard : i.characterId ? d.characters[i.characterId]?.hoard : undefined);

function stitchCheckOn(d: SaveData, a: StitchInput, b: StitchInput): StitchCheck {
  const plan: StitchPlan = stitchPlan(a, b);
  if (!plan.ok) return plan;
  const { result, cost } = plan;
  if (countIn(cellsFor(d, a), a.ref) < 1 || countIn(cellsFor(d, b), b.ref) < 1) return { ok: false, reason: 'missing', result, cost };
  const out = plan.owner === null ? d.sharedHoard : d.characters[plan.owner]?.hoard;
  if (countIn(out, result) >= HOARD_STACK_MAX) return { ok: false, reason: 'full', result, cost };
  if (d.fluff < cost) return { ok: false, reason: 'poor', result, cost };
  return plan;
}

export class MetaProgress {
  readonly store: SaveStore;
  /** The device's own record of `creditedRuns` (./creditedRuns.ts): repairs a save another build rewrote without it. */
  private readonly mirror: CreditedRunsMirrorStore;
  /** Keys `creditedRuns` keeps beyond its cap: those a claim is still out for (`pinCreditedRuns`). */
  private pins: () => readonly string[] = () => [];

  /** `events`: where other tabs' `storage` events arrive (see SaveStore). */
  constructor(storage: KeyValueStorage | null, events: StorageEventSource | null = null) {
    this.mirror = new CreditedRunsMirrorStore(storage);
    this.store = new SaveStore(storage, undefined, events, (d, read) => this.repairCreditedRuns(d, read));
  }

  /**
   * Names the Run keys whose claim is still waiting for the server's answer (the claim queue
   * registers this, src/meta/runCredits.ts). A Run credited on the device before its claim went
   * out (`local`) holds its Fluff under its key; were the key to age out of `creditedRuns` while the
   * claim is pending, the answer would credit the Run again. So the cap never evicts a pinned key
   * (`trimCreditedRuns`); a key an adopt replaced the whole set without is still gone, so the
   * answer still restores a credit the adopted copy lacks (docs/adr/0003).
   */
  pinCreditedRuns(source: () => readonly string[]): void {
    this.pins = source;
  }

  /**
   * `creditedRuns` as a write leaves it: the newest `CREDITED_RUNS_MAX` keys, plus any older key
   * still pinned. Over the cap only while claims are out for the older keys; the cloud save waits
   * for them to land before uploading (the server accepts at most `CREDITED_RUNS_MAX`).
   */
  trimCreditedRuns(keys: readonly string[]): string[] {
    if (keys.length <= CREDITED_RUNS_MAX) return [...keys];
    const pinned = new Set(this.pins());
    const older = keys.slice(0, keys.length - CREDITED_RUNS_MAX).filter((k) => pinned.has(k));
    return [...older, ...keys.slice(-CREDITED_RUNS_MAX)];
  }

  /**
   * A save read from storage that lacks keys the mirror says this copy's set held (a tab from before
   * the ledger rewrote it) gets them back, oldest first. Its Fluff is left as it is: a key without
   * its Fluff can only under-credit, never double credit. A save with no `creditedRuns` field at all
   * on a device that has used the ledger (its mirror exists) may also have lost keys the mirror
   * never knew (another device's, adopted from the cloud): the set is marked unknown until a cloud
   * adopt restores one (`creditedRunsKnown`).
   */
  private repairCreditedRuns(d: SaveData, read: { lostCreditedRuns: boolean }): void {
    const mirror = this.mirror.read();
    if (read.lostCreditedRuns && !mirror.unknown && this.mirror.exists()) this.mirror.write({ ...mirror, unknown: true });
    const missing = mirror.keys.filter((k) => !d.creditedRuns.includes(k));
    // Not cut back to the cap here: which older keys are pinned isn't known until the claim queue
    // registers them (after this runs at load). A set over the cap only holds credits; the next write trims it.
    if (missing.length) d.creditedRuns = [...missing, ...d.creditedRuns];
  }

  /**
   * Whether `creditedRuns` is known to be the whole set this copy's Fluff accounts for. False after a
   * build from before the ledger rewrote the save (above): the sweep holds off, uploads omit the
   * field (the server keeps its stored set) and a claim's answer for a row that already existed is
   * not applied, since losing the field must never create Fluff (docs/adr/0003).
   */
  creditedRunsKnown(): boolean {
    return !this.mirror.read().unknown;
  }

  get data() {
    return this.store.data;
  }

  /**
   * Whether progress made in this page is saved: `newer` while the device save is a newer build's
   * (read, never written: nothing here is saved until the page reloads on that build, docs/adr/0001);
   * `unavailable` when storage refused the last write.
   */
  get saveStatus(): StoreStatus {
    return this.store.writeStatus;
  }

  get fluff(): number {
    return this.store.data.fluff;
  }

  level(upgradeId: string): number {
    return levelOf(this.store.data.upgrades, upgradeId);
  }

  /** Cost of the next level, or null when maxed/unknown. */
  nextCost(upgradeId: string): number | null {
    const u = getUpgrade(upgradeId);
    return u ? upgradeCost(u, this.level(upgradeId)) : null;
  }

  buy(upgradeId: string): BuyResult {
    const u = getUpgrade(upgradeId);
    if (!u) return { ok: false, reason: 'unknown' };
    let result: BuyResult = { ok: false, reason: 'poor' };
    this.store.updateIf((d) => {
      const owned = levelOf(d.upgrades, upgradeId);
      const cost = upgradeCost(u, owned);
      if (cost === null) result = { ok: false, reason: 'maxed' };
      else if (d.fluff >= cost) {
        d.fluff -= cost;
        d.upgrades[upgradeId] = owned + 1;
        result = { ok: true, level: owned + 1, cost };
      }
      return result.ok;
    });
    return result;
  }

  /** Stat modifiers from owned Upgrades, for game.nextRunConfig.modifiers. */
  runModifiers(): StatModifier[] {
    return upgradeModifiers(this.store.data.upgrades);
  }

  /** Unlocks bought (known ids only), for game.nextRunConfig.unlocks. */
  get unlocks(): string[] {
    return this.store.data.unlocks.filter((id) => getUnlock(id));
  }

  unlocked(unlockId: string): boolean {
    return this.store.data.unlocks.includes(unlockId);
  }

  /** Buys an unlock once (src/data/unlocks.ts): `maxed` if already owned, `poor` without the Fluff. */
  buyUnlock(unlockId: string): BuyResult {
    const u = getUnlock(unlockId);
    if (!u) return { ok: false, reason: 'unknown' };
    let result: BuyResult = { ok: false, reason: 'poor' };
    this.store.updateIf((d) => {
      if (d.unlocks.includes(unlockId)) result = { ok: false, reason: 'maxed' };
      else if (d.fluff >= u.cost) {
        d.fluff -= u.cost;
        d.unlocks.push(unlockId);
        result = { ok: true, level: 1, cost: u.cost };
      }
      return result.ok;
    });
    return result;
  }

  /** Universe victories so far (the title shows "Universe N" with N = universes + 1). */
  get universes(): number {
    return this.store.data.universes;
  }

  /**
   * Credits Fluff and records stats for a finished Run, and counts a Universe victory in
   * `universes`. Once per Run key: null when `creditedRuns` already lists it. The check and the
   * write share one update, so two tabs applying the same credit can't both add it, and the key
   * is remembered in the same write as the Fluff (docs/adr/0003).
   */
  awardRun(e: RunCreditInput, opts: AwardOptions = {}): RunAward | null {
    const fluff = fluffForRun(e.reason, e.stats);
    let newBestRadius = false;
    const added = this.store.updateIf((d) => {
      const mirror = this.mirror.read();
      if (d.creditedRuns.includes(e.runKey) || mirror.local.includes(e.runKey)) return false;
      newBestRadius = e.stats.maxRadius > d.stats.bestRadius;
      d.fluff += fluff;
      d.stats.runs++;
      if (e.reason === 'victory') d.stats.wins++;
      d.stats.bestRadius = Math.max(d.stats.bestRadius, e.stats.maxRadius);
      d.stats.bestTier = Math.max(d.stats.bestTier, e.stats.tierReached);
      d.stats.totalFluffEarned += fluff;
      if ((opts.countUniverse ?? true) && endsUniverse(e)) d.universes++;
      if (opts.ledger ?? true) {
        d.creditedRuns = this.trimCreditedRuns([...d.creditedRuns, e.runKey]);
        this.mirror.write({ ...mirror, keys: [...d.creditedRuns] });
      } else this.mirror.write({ ...mirror, local: [...mirror.local, e.runKey] });
      return true;
    });
    if (!added) return null;
    return { fluff, total: this.store.data.fluff, newBestRadius, universes: this.store.data.universes };
  }

  /** Whether this copy holds the credit for the Run (in the synced set, or credited on this device without an Account). */
  credited(runKey: string): boolean {
    return this.store.data.creditedRuns.includes(runKey) || this.mirror.read().local.includes(runKey);
  }

  /**
   * Inside the cloud save's adopt (`d` is the save being written): the adopted copy's set replaces
   * this one's, in the same write as its Fluff. Unknown on a row from before the ledger: this
   * copy's set stays (missing means unknown), or starts empty when another Account's save is being
   * loaded (`replace`). The device's mirror follows, so the keys the adopted copy lacks are what
   * the sweep may bring back; an adopted set (or another Account's fresh start) is known again.
   */
  adoptCreditedRuns(d: SaveData, keys: readonly string[] | undefined, replace: boolean): void {
    if (keys) d.creditedRuns = [...keys];
    else if (replace) d.creditedRuns = [];
    const mirror = this.mirror.read();
    this.mirror.write({ ...mirror, keys: [...d.creditedRuns], unknown: keys || replace ? false : mirror.unknown });
  }

  /** The Universes count once `e` is credited: as it is now, plus one for a Universe victory still to land. */
  universesAfter(e: RunCreditInput): number {
    return this.store.data.universes + (endsUniverse(e) && !this.credited(e.runKey) ? 1 : 0);
  }

  // --- Keepsakes ---

  /** A Character's Hoard and bosses beaten (an empty one if it has none yet). Read-only view. */
  hoardOf(characterId: string): Readonly<CharacterHoard> {
    return this.store.data.characters[characterId] ?? emptyCharacterHoard();
  }

  keepsakeCount(characterId: string, ref: KeepsakeRef): number {
    return countOf(this.store.data.characters[characterId], ref);
  }

  /** True once this Character has absorbed the boss. */
  hasBeaten(characterId: string, bossId: string): boolean {
    return this.hoardOf(characterId).bossesBeaten.includes(bossId);
  }

  /** Highest rarity this Character can felt (0 before its first boss). */
  feltCeiling(characterId: string): number {
    return feltCeiling(this.hoardOf(characterId).bossesBeaten);
  }

  /**
   * Credits boss-kill Keepsakes to a Character (each cell capped at 99) and, with `bossId`, records
   * the boss as beaten. Counts toward `stats.keepsakesEarned`. Returns how many were added.
   */
  creditKeepsakes(characterId: string, refs: readonly KeepsakeRef[], bossId?: string): number {
    if (!hasKeepsakes(characterId)) return 0;
    const own = refs.filter((r) => getKeepsakeType(r.type)?.characterId === characterId && r.rarity >= 1 && r.rarity <= MAX_RARITY);
    let added = 0;
    this.store.update((d) => {
      const h = (d.characters[characterId] ??= emptyCharacterHoard());
      for (const r of own) added += addToHoard(h, r, 1);
      if (bossId && !h.bossesBeaten.includes(bossId)) h.bossesBeaten.push(bossId);
      d.stats.keepsakesEarned += added;
    });
    return added;
  }

  /** Replaces one `from` with one `to` (the first-kill choice). False if `from` isn't in the Hoard or `to`'s cell is full. */
  swapKeepsake(characterId: string, from: KeepsakeRef, to: KeepsakeRef): boolean {
    if (getKeepsakeType(to.type)?.characterId !== characterId) return false;
    const same = from.type === to.type && from.rarity === to.rarity;
    let ok = false;
    this.store.updateIf((d) => {
      const h = d.characters[characterId];
      // A full destination cell would swallow the source Keepsake.
      ok = countOf(h, from) >= 1 && (same || countOf(h, to) < HOARD_STACK_MAX);
      if (!ok || same) return false;
      addToHoard(h!, from, -1);
      addToHoard(h!, to, 1);
      repairStoredLoadout(d, characterId);
      return true;
    });
    return ok;
  }

  /** Whether three of `ref` can be felted (`characterId` null: a shared Keepsake, felted up to Mythic). */
  feltCheck(characterId: string | null, ref: KeepsakeRef): FeltCheck {
    return feltCheckOn(this.store.data, characterId, ref);
  }

  /** Felts three of `ref` into one of the next rarity for its Fluff cost (`characterId` null: a shared Keepsake). */
  felt(characterId: string | null, ref: KeepsakeRef): FeltResult {
    let out!: FeltResult;
    this.store.updateIf((d) => {
      const check = feltCheckOn(d, characterId, ref);
      if (!check.ok) {
        out = check;
        return false;
      }
      out = { ...check, first: d.stats.feltings === 0 };
      const cells = characterId === null ? d.sharedHoard : d.characters[characterId]!.hoard;
      addToCells(cells, ref, -FELT_INPUT);
      addToCells(cells, check.result, 1);
      d.fluff -= check.cost;
      d.stats.feltings++;
      if (characterId === null) repairAllLoadouts(d);
      else repairStoredLoadout(d, characterId);
      return true;
    });
    return out;
  }

  /**
   * Discards one Keepsake for `shedValue(rarity)` Fluff. Like spending, this doesn't count toward
   * `totalFluffEarned`, so shedding can't win a cloud-save comparison.
   */
  shed(characterId: string | null, ref: KeepsakeRef): ShedResult {
    const type = getKeepsakeType(ref.type);
    if (!type || type.characterId !== characterId) return { ok: false, reason: 'unknown' };
    const fluff = shedValue(ref.rarity);
    const shed = this.store.updateIf((d) => {
      const cells = characterId === null ? d.sharedHoard : d.characters[characterId]?.hoard;
      if (!cells || countIn(cells, ref) < 1) return false;
      addToCells(cells, ref, -1);
      d.fluff += fluff;
      if (characterId === null) repairAllLoadouts(d);
      else repairStoredLoadout(d, characterId);
      return true;
    });
    return shed ? { ok: true, fluff } : { ok: false, reason: 'none' };
  }

  // --- Shared Keepsakes: Fusing, Stitching and the recipe book ---

  /** The shared Keepsake Hoard ("type:rarity" → count). Read-only view. */
  get sharedHoard(): Readonly<HoardCells> {
    return this.store.data.sharedHoard;
  }

  sharedCount(ref: KeepsakeRef): number {
    return countIn(this.store.data.sharedHoard, ref);
  }

  /** Recipe book keys found so far. */
  get recipes(): readonly string[] {
    return this.store.data.recipes;
  }

  knowsRecipe(key: string): boolean {
    return this.store.data.recipes.includes(key);
  }

  /**
   * Credits a Run's fused Keepsakes (./fusing.ts `resolveFusing`) to the shared Hoard (each cell
   * capped at 99) and adds their recipes to the book. Returns how many were added.
   */
  creditFused(fused: readonly Fused[]): number {
    const refs = fused.filter((f) => isSharedType(f.ref.type) && f.ref.rarity >= 1 && f.ref.rarity <= MAX_RARITY);
    if (refs.length === 0) return 0;
    let added = 0;
    this.store.update((d) => {
      for (const f of refs) {
        added += addToCells(d.sharedHoard, copyRef(f.ref), 1);
        learn(d, f.key);
      }
    });
    return added;
  }

  stitchCheck(a: StitchInput, b: StitchInput): StitchCheck {
    return stitchCheckOn(this.store.data, a, b);
  }

  /** Stitches `a` and `b` into one (see ./fusing.ts) for its Fluff cost, and adds the recipe to the book. */
  stitch(a: StitchInput, b: StitchInput): StitchCheck & { first?: boolean } {
    let out!: StitchCheck & { first?: boolean };
    this.store.updateIf((d) => {
      const check = stitchCheckOn(d, a, b);
      out = check;
      if (!check.ok) return false;
      out = { ...check, first: !d.recipes.includes(check.key) };
      addToCells(cellsFor(d, a)!, a.ref, -1);
      addToCells(cellsFor(d, b)!, b.ref, -1);
      const target = check.owner === null ? d.sharedHoard : (d.characters[check.owner] ??= emptyCharacterHoard()).hoard;
      addToCells(target, check.result, 1);
      d.fluff -= check.cost;
      learn(d, check.key);
      repairAllLoadouts(d);
      return true;
    });
    return out;
  }

  /** The Loadout last tucked in for a Character, minus anything the Hoards no longer hold. */
  lastLoadout(characterId: string): KeepsakeRef[] {
    return repairLoadout(characterId, this.store.data.lastLoadout[characterId], this.store.data.characters[characterId], this.store.data.sharedHoard);
  }

  /** Remembers a Loadout (repaired against the Hoard) for the Character (synced by the cloud save). */
  setLastLoadout(characterId: string, loadout: Loadout): KeepsakeRef[] {
    let repaired: KeepsakeRef[] = [];
    this.store.updateIf((d) => {
      repaired = repairLoadout(characterId, loadout, d.characters[characterId], d.sharedHoard);
      if (sameLoadout(repaired, d.lastLoadout[characterId])) return false;
      if (repaired.length) d.lastLoadout[characterId] = repaired;
      else delete d.lastLoadout[characterId];
      return true;
    });
    return repaired;
  }

  setLastCharacter(id: string): void {
    this.store.updateIf((d) => {
      if (d.lastCharacterId === id) return false;
      d.lastCharacterId = id;
      return true;
    });
  }

  setLastDifficulty(id: DifficultyId): void {
    this.store.updateIf((d) => {
      if (d.lastDifficulty === id) return false;
      d.lastDifficulty = id;
      return true;
    });
  }

  get settings(): Readonly<SaveSettings> {
    return this.store.data.settings;
  }

  updateSettings(patch: SaveSettings): void {
    this.store.update((d) => {
      d.settings = { ...d.settings, ...patch };
    });
  }
}

/** Adds a recipe book key once (the book is bounded like the cloud save's). */
function learn(d: SaveData, key: string): void {
  if (!d.recipes.includes(key) && d.recipes.length < PROGRESS_BOUNDS.recipeCount) d.recipes.push(key);
}

let singleton: MetaProgress | null = null;

/** Browser singleton backed by localStorage (in-memory only if storage is unavailable), following other tabs. */
export function getMeta(): MetaProgress {
  singleton ??= new MetaProgress(browserStorage(), browserStorageEvents());
  return singleton;
}
