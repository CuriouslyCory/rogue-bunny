/**
 * Cloud save: keeps a signed-in player's Fluff, Upgrades, Keepsake Hoards (per Character, with the
 * bosses it has beaten), the shared Keepsake Hoard and the recipe book, remembered Loadouts (per
 * Character) and lifetime stats on the server
 * (api/progress.ts), so they follow the account between devices. Settings, last Character and
 * Difficulty stay on the device.
 *
 * - On sign-in: download, then keep whichever copy has more progress (rule in
 *   src/shared/progress.ts). Progress made before signing in is uploaded to the account.
 * - While signed in: every save change is uploaded (debounced). If the server already holds more
 *   progress (another device), that copy replaces the local one.
 * - The device remembers which account it last synced. Signing in to a different account loads that
 *   account's progress (or a fresh save) instead of handing it the previous player's.
 * - It also remembers when it has changes the server hasn't confirmed (say, an Upgrade bought
 *   offline). Spending, Felting, shedding and tucking in a Loadout change neither lifetime
 *   counter, so on such a tie the device's copy wins; without unsynced changes a tie goes to the
 *   server, so a stale device can't undo another device's purchases (or its Loadout).
 * - `universes` only goes up: adopting a server copy keeps the larger count, and so does the server
 *   when it stores an upload (except when loading another account's save, which replaces it).
 * - An adopted Loadout is repaired against the adopted Hoards. A server copy without `loadouts`
 *   (stored before Loadouts synced) keeps the device's, which then upload; so does one without
 *   `sharedHoard` or `recipes`.
 * - `creditedRuns` (the Run credits a copy's Fluff accounts for, docs/adr/0003) travels with the
 *   Fluff: adopted in the same write, so whichever copy wins carries the right set, and the credit
 *   ledger's sweep (src/meta/runCredits.ts) can re-apply any credit the losing copy held alone.
 */
import { copyRef, type KeepsakeRef } from '../data/keepsakes';
import type { AccountClient, AccountState } from '../net/account';
import { compareProgress, isEmptyProgress, mergeUniverses, sameProgress, validateProgress, type Progress } from '../shared/progress';
import { CREDITED_RUNS_MAX } from '../shared/runCredit';
import type { MetaProgress } from './meta';
import { repairLoadout } from './hoard';
import { browserStorage, defaultSave, type KeyValueStorage, type SaveData } from './save';
import { apiUrl } from '../platform';

/** localStorage key: id of the account this device's save was last synced with. */
export const CLOUD_USER_KEY = 'dust-bunny:cloud-user';
/** localStorage key: id of the account with local changes the server hasn't confirmed yet. */
export const CLOUD_DIRTY_KEY = 'dust-bunny:cloud-dirty';

export type CloudSaveStatus = 'off' | 'syncing' | 'synced' | 'error';

export interface CloudSaveOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  storage?: KeyValueStorage | null;
  /** Delay before uploading after a change (ms). */
  debounceMs?: number;
  /** Delay before retrying a failed upload (ms). */
  retryMs?: number;
}

/**
 * The synced copy of a save. `creditedRunsKnown: false` leaves `creditedRuns` out (the device can't
 * say which credits the Fluff accounts for, docs/adr/0003): the server then keeps its stored set,
 * and `sameProgress` reads a missing set as the same.
 */
export function progressOf(d: SaveData, creditedRunsKnown = true): Progress {
  const { runs, wins, bestRadius, bestTier, totalFluffEarned, keepsakesEarned } = d.stats;
  const characters: Progress['characters'] = {};
  for (const [id, c] of Object.entries(d.characters)) characters[id] = { hoard: { ...c.hoard }, bossesBeaten: [...c.bossesBeaten] };
  const loadouts: Record<string, KeepsakeRef[]> = {};
  for (const [id, l] of Object.entries(d.lastLoadout)) if (l.length) loadouts[id] = l.map(copyRef);
  return {
    fluff: d.fluff,
    upgrades: { ...d.upgrades },
    unlocks: [...d.unlocks],
    characters,
    sharedHoard: { ...d.sharedHoard },
    recipes: [...d.recipes],
    loadouts,
    stats: { runs, wins, bestRadius, bestTier, totalFluffEarned, keepsakesEarned },
    universes: d.universes,
    ...(creditedRunsKnown ? { creditedRuns: [...d.creditedRuns] } : {}),
  };
}

const freshProgress = (): Progress => progressOf(defaultSave());

interface ProgressResponse {
  accepted?: boolean;
  progress: Progress | null;
}

class StatusError extends Error {
  constructor(readonly status: number) {
    super(`progress ${status}`);
  }
}

export function createCloudSave(meta: MetaProgress, account: AccountClient, opts: CloudSaveOptions = {}) {
  const baseUrl = opts.baseUrl ?? apiUrl('/api/progress');
  const doFetch = opts.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const storage = opts.storage === undefined ? browserStorage() : opts.storage;
  const debounceMs = opts.debounceMs ?? 1500;
  const retryMs = opts.retryMs ?? 30_000;
  /**
   * This device's copy as the server should see it (without `creditedRuns` while the set is
   * unknown). The set is trimmed as a write would leave it, so keys unpinned since the last write
   * don't hold an upload back (`upload`).
   */
  const current = (d: SaveData = meta.data): Progress => {
    const p = progressOf(d, meta.creditedRunsKnown());
    if (p.creditedRuns) p.creditedRuns = meta.trimCreditedRuns(p.creditedRuns);
    return p;
  };
  /** The upload is waiting for `creditedRuns` to fit the server's cap (see `upload`): the status stays `syncing`. */
  let waiting = false;

  let status: CloudSaveStatus = 'off';
  const listeners = new Set<(s: CloudSaveStatus) => void>();
  /** Signed-in account (null when signed out). */
  let userId: string | null = null;
  /** connect() finished for userId; until then a retry reconnects instead of uploading. */
  let connected = false;
  /** What the server holds, as far as we know. Local changes that equal it aren't uploaded. */
  let lastSynced: Progress | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();

  function setStatus(s: CloudSaveStatus): void {
    if (s === status) return;
    status = s;
    for (const l of listeners) l(s);
  }

  async function call(init?: RequestInit): Promise<{ accepted: boolean; progress: Progress | null }> {
    const res = await doFetch(baseUrl, { credentials: 'same-origin', ...init, headers: { Accept: 'application/json', ...init?.headers } });
    if (!res.ok) throw new StatusError(res.status);
    const body = (await res.json()) as ProgressResponse;
    if (body.progress === null) return { accepted: body.accepted !== false, progress: null };
    const v = validateProgress(body.progress);
    if (!v.ok) throw new Error(`bad progress: ${v.message}`);
    return { accepted: body.accepted !== false, progress: v.value };
  }

  function storageGet(key: string): string | null {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  function storageSet(key: string, value: string): void {
    try {
      storage?.setItem(key, value);
    } catch {
      /* storage blocked: the next sign-in just merges again */
    }
  }

  /** Remember (across reloads) that this account has changes the server hasn't confirmed. */
  function setDirty(dirty: boolean): void {
    if (!userId) return;
    const current = storageGet(CLOUD_DIRTY_KEY);
    if (dirty && current !== userId) storageSet(CLOUD_DIRTY_KEY, userId);
    else if (!dirty && current === userId) storageSet(CLOUD_DIRTY_KEY, '');
  }

  /**
   * Replaces the synced fields of the local save (the store's listeners see it as one change).
   * `universes` keeps the larger count unless `replace` (another account's save is being loaded).
   * Without `loadouts` in `p` the device's Loadouts stay; either way they are repaired against the
   * adopted Hoards. Returns false when another tab wrote since the caller compared (the freshly
   * read save differs from what it saw) and that save has more progress than `p`, or as much (a
   * purchase changes no counter: like a dirty device on a tie, it wins). It is kept, still
   * unsynced, for the next upload.
   */
  function adopt(p: Progress, replace = false): boolean {
    lastSynced = p;
    // What the caller compared against (it calls in the same synchronous step).
    const seen = current();
    let kept = false;
    meta.store.updateIf((d) => {
      const fresh = current(d);
      const universes = replace ? p.universes : mergeUniverses(d.universes, p.universes);
      if (sameProgress(fresh, { ...p, universes })) {
        // The same copy. If this device can't say which credits it holds, the server's set is its set.
        if (!fresh.creditedRuns && p.creditedRuns) {
          meta.adoptCreditedRuns(d, p.creditedRuns, replace);
          return true;
        }
        return false;
      }
      const order = compareProgress(fresh, p);
      if (!replace && (order > 0 || (order === 0 && !sameProgress(fresh, seen)))) {
        kept = true;
        return false;
      }
      d.universes = universes;
      d.fluff = p.fluff;
      // The credits this Fluff accounts for come with it (docs/adr/0003); unknown on an older copy: the device's set stays.
      meta.adoptCreditedRuns(d, p.creditedRuns, replace);
      d.upgrades = { ...p.upgrades };
      d.unlocks = [...p.unlocks];
      // Device-only stats (feltings) survive; the synced ones come from the server.
      d.stats = { ...d.stats, ...p.stats };
      d.characters = {};
      for (const [id, c] of Object.entries(p.characters)) d.characters[id] = { hoard: { ...c.hoard }, bossesBeaten: [...c.bossesBeaten] };
      // Unknown on a copy from before shared Keepsakes: the device's stay (another account's save starts empty).
      d.sharedHoard = p.sharedHoard ? { ...p.sharedHoard } : replace ? {} : d.sharedHoard;
      d.recipes = p.recipes ? [...p.recipes] : replace ? [] : d.recipes;
      const loadouts: Record<string, readonly unknown[]> = p.loadouts ?? (replace ? {} : d.lastLoadout);
      d.lastLoadout = {};
      for (const [id, l] of Object.entries(loadouts)) {
        const repaired = repairLoadout(id, l, d.characters[id], d.sharedHoard);
        if (repaired.length) d.lastLoadout[id] = repaired;
      }
      return true;
    });
    return !kept;
  }

  /**
   * Uploads a snapshot. Accepted: remember it as synced; changes made while the request was in
   * flight stay local and upload next. Refused (the server holds more progress): adopt its copy.
   */
  async function upload(p: Progress): Promise<void> {
    // The device save is a newer build's: this page only has its reading of it and changes nothing
    // (docs/adr/0001), so it has nothing of its own to send; the newer build syncs it.
    if (meta.saveStatus === 'newer') return;
    // More keys than the server accepts: claims of this device are still out for the older ones
    // (MetaProgress.trimCreditedRuns). Sending the copy without them would let another device
    // adopt their Fluff without their keys and credit those Runs again from the sweep (docs/adr/0003),
    // so the upload waits for the claims to land; the copy stays dirty meanwhile.
    if (p.creditedRuns && p.creditedRuns.length > CREDITED_RUNS_MAX) {
      waiting = true;
      setDirty(true);
      schedule(retryMs);
      return;
    }
    waiting = false;
    const res = await call({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
    if (!res.progress) return;
    if (res.accepted) {
      lastSynced = res.progress;
      // The server keeps the larger Universes count (another device may have ended more).
      const { universes } = res.progress;
      if (universes > meta.data.universes) meta.store.update((d) => void (d.universes = Math.max(d.universes, universes)));
      if (sameProgress(current(), res.progress)) setDirty(false);
      else schedule(debounceMs);
    } else if (compareProgress(current(), res.progress) > 0) {
      // A Run ended while the refused request was in flight: local is ahead again, so send it.
      lastSynced = res.progress;
      schedule(debounceMs);
    } else if (adopt(res.progress)) setDirty(false);
    else schedule(debounceMs);
  }

  /** Runs sync steps one at a time; a failure marks the status and schedules a retry. */
  function enqueue(step: () => Promise<void>): Promise<void> {
    chain = chain.then(async () => {
      const forUser = userId;
      if (!forUser) return;
      setStatus('syncing');
      try {
        await step();
        if (userId === forUser) setStatus(waiting ? 'syncing' : 'synced');
      } catch (err) {
        console.warn('[cloudSave]', err);
        if (userId !== forUser) return;
        setStatus('error');
        // Session gone (expired or signed out elsewhere): re-check it instead of retrying.
        if (err instanceof StatusError && err.status === 401) void account.refresh();
        else schedule(retryMs);
      }
    });
    return chain;
  }

  async function connect(id: string): Promise<void> {
    // As in `upload`: a newer build's device save is that build's to sync (and to tie to an Account).
    if (meta.saveStatus === 'newer') return;
    const remote = (await call()).progress;
    if (userId !== id) return;
    const local = current();
    const previous = storageGet(CLOUD_USER_KEY);
    if (previous && previous !== id) {
      // This device's save belongs to another account: start from this account's copy.
      adopt(remote ?? freshProgress(), true);
      setDirty(false);
    } else if (!remote) {
      if (!isEmptyProgress(local)) await upload(local);
      else lastSynced = local;
    } else {
      const order = compareProgress(local, remote);
      const unsynced = storageGet(CLOUD_DIRTY_KEY) === id && !sameProgress(local, remote);
      if (order > 0 || (order === 0 && unsynced)) await upload(local);
      else if (adopt(remote)) setDirty(false);
    }
    storageSet(CLOUD_USER_KEY, id);
    if (userId !== id) return;
    connected = true;
    // Changes made while connecting were not scheduled (see onChange): pick them up now.
    if (lastSynced && !sameProgress(current(), lastSynced)) schedule(debounceMs);
  }

  function pushIfChanged(): Promise<void> {
    return enqueue(async () => {
      const p = current();
      if (lastSynced && sameProgress(p, lastSynced)) return;
      await upload(p);
    });
  }

  function schedule(ms: number): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const id = userId;
      if (!id) return;
      void (connected ? pushIfChanged() : enqueue(() => connect(id)));
    }, ms);
  }

  function onAccount(s: AccountState): void {
    const id = s.status === 'signedIn' ? (s.user?.id ?? null) : null;
    if (id === userId) return;
    userId = id;
    connected = false;
    lastSynced = null;
    if (timer) clearTimeout(timer);
    timer = null;
    if (!id) {
      setStatus('off');
      return;
    }
    void enqueue(() => connect(id));
  }

  const offStore = meta.store.onChange(() => {
    if (!userId) return;
    if (lastSynced && sameProgress(current(), lastSynced)) return;
    setDirty(true);
    if (connected) schedule(debounceMs); // not connected yet: connect() reconciles everything
  });
  const offAccount = account.subscribe(onAccount);

  const onPageHide = () => {
    if (!userId || !connected || !lastSynced) return;
    const p = current();
    if (sameProgress(p, lastSynced) || (p.creditedRuns && p.creditedRuns.length > CREDITED_RUNS_MAX)) return; // the latter waits (see `upload`)
    // keepalive lets the upload finish after the tab closes.
    void doFetch(baseUrl, { method: 'PUT', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }).catch(() => undefined);
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('pagehide', onPageHide);

  return {
    get status(): CloudSaveStatus {
      return status;
    },
    onStatus(fn: (s: CloudSaveStatus) => void): () => void {
      listeners.add(fn);
      fn(status);
      return () => listeners.delete(fn);
    },
    /**
     * Uploads pending changes now (call before signing out). Resolves true when the server has
     * everything, false when local changes are still unsynced (offline, server error).
     */
    async flush(): Promise<boolean> {
      if (!userId) return true;
      if (timer) clearTimeout(timer);
      timer = null;
      await (connected ? pushIfChanged() : enqueue(() => connect(userId!)));
      return connected && status === 'synced' && lastSynced !== null && sameProgress(current(), lastSynced);
    },
    dispose(): void {
      offStore();
      offAccount();
      if (timer) clearTimeout(timer);
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('pagehide', onPageHide);
    },
  };
}

export type CloudSave = ReturnType<typeof createCloudSave>;

let singleton: CloudSave | null = null;

/** Starts syncing the browser save with the signed-in account (call once at boot). */
export function installCloudSave(meta: MetaProgress, account: AccountClient): CloudSave {
  singleton ??= createCloudSave(meta, account);
  return singleton;
}

export function getCloudSave(): CloudSave | null {
  return singleton;
}
