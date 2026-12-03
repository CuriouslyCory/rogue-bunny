import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountClient, AccountState } from '../net/account';
import { compareProgress, validateProgress, type Progress } from '../shared/progress';
import { CREDITED_RUNS_MAX } from '../shared/runCredit';
import { CLOUD_DIRTY_KEY, CLOUD_USER_KEY, createCloudSave, progressOf } from './cloudSave';
import { MetaProgress } from './meta';
import { type KeyValueStorage, parseSave, SAVE_KEY, type SaveStorageEvent } from './save';

const memStorage = (init: Record<string, string> = {}): KeyValueStorage & { map: Map<string, string> } => {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
};

const prog = (fluff: number, totalFluffEarned: number, runs: number, upgrades: Record<string, number> = {}, universes = 0, creditedRuns: string[] = []): Progress => ({
  fluff,
  upgrades,
  unlocks: [],
  characters: {},
  sharedHoard: {},
  recipes: [],
  loadouts: {},
  universes,
  stats: { runs, wins: 0, bestRadius: 5, bestTier: 2, totalFluffEarned, keepsakesEarned: 0 },
  creditedRuns,
});

/** In-memory /api/progress with the same accept rule as the real one (per signed-in user). */
function fakeServer() {
  const rows = new Map<string, Progress>();
  let user: string | null = null;
  let down = false;
  /** While set, PUTs wait for it (simulates a slow request). */
  let gate: Promise<void> | null = null;
  const puts: Progress[] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    if (init?.method === 'PUT' && gate) await gate;
    if (down) return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
    if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 });
    const stored = rows.get(user) ?? null;
    if (!init?.method || init.method === 'GET') return Response.json({ progress: stored });
    const v = validateProgress(JSON.parse(String(init.body)));
    if (!v.ok) return Response.json({ error: 'invalid' }, { status: 400 });
    puts.push(v.value);
    // Universes only go up, whether or not the upload is stored.
    const universes = Math.max(v.value.universes, stored?.universes ?? 0);
    if (stored && compareProgress(v.value, stored) < 0) {
      rows.set(user, { ...stored, universes });
      return Response.json({ accepted: false, progress: rows.get(user) });
    }
    // A body without Loadouts, creditedRuns or shared Keepsakes (an older bundle) keeps the stored ones.
    rows.set(user, {
      ...v.value,
      loadouts: v.value.loadouts ?? stored?.loadouts,
      creditedRuns: v.value.creditedRuns ?? stored?.creditedRuns,
      sharedHoard: v.value.sharedHoard ?? stored?.sharedHoard ?? {},
      recipes: v.value.recipes ?? stored?.recipes ?? [],
      universes,
    });
    return Response.json({ accepted: true, progress: rows.get(user) });
  });
  return {
    rows,
    puts,
    fetch: fetch as unknown as typeof globalThis.fetch,
    signIn: (id: string) => (user = id),
    signOut: () => (user = null),
    setDown: (d: boolean) => (down = d),
    /** Holds PUTs until the returned function is called. */
    hold: () => {
      let release!: () => void;
      gate = new Promise((r) => (release = r));
      return () => {
        gate = null;
        release();
      };
    },
  };
}

/** Minimal AccountClient: only `subscribe` matters to the cloud save. */
function fakeAccount() {
  const listeners = new Set<(s: AccountState) => void>();
  let state: AccountState = { status: 'signedOut', user: null, providers: ['google', 'discord'], pending: false, error: null };
  const set = (s: Partial<AccountState>) => {
    state = { ...state, ...s };
    for (const l of listeners) l(state);
  };
  const refresh = vi.fn(async () => state);
  const client = {
    refresh,
    get state() {
      return state;
    },
    subscribe(fn: (s: AccountState) => void) {
      listeners.add(fn);
      fn(state);
      return () => listeners.delete(fn);
    },
  } as unknown as AccountClient;
  return {
    client,
    refresh,
    signIn: (id: string) => set({ status: 'signedIn', user: { id, name: id, image: null } }),
    signOut: () => set({ status: 'signedOut', user: null }),
  };
}

function setup(local: Progress | null, storageInit: Record<string, string> = {}) {
  const metaStorage = memStorage();
  const meta = new MetaProgress(metaStorage);
  if (local) meta.store.update((d) => Object.assign(d, { fluff: local.fluff, upgrades: local.upgrades, stats: local.stats, universes: local.universes }));
  const server = fakeServer();
  const acct = fakeAccount();
  const storage = memStorage(storageInit);
  const cloud = createCloudSave(meta, acct.client, { fetch: server.fetch, storage, debounceMs: 100, retryMs: 1000 });
  const signIn = async (id: string) => {
    server.signIn(id);
    acct.signIn(id);
    await vi.runAllTimersAsync();
  };
  return { meta, metaStorage, server, acct, storage, cloud, signIn };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('cloud save', () => {
  it('uploads guest progress on first sign-in', async () => {
    const s = setup(prog(70, 100, 4, { fast_feet: 1 }));
    await s.signIn('u1');
    expect(s.server.rows.get('u1')).toEqual(prog(70, 100, 4, { fast_feet: 1 }));
    expect(s.storage.map.get(CLOUD_USER_KEY)).toBe('u1');
    expect(s.cloud.status).toBe('synced');
  });

  it('neither uploads nor adopts while the device save is a newer build’s (docs/adr/0001)', async () => {
    const newer = JSON.stringify({ version: 99, fluff: 70, upgrades: { fast_feet: 1 }, stats: { runs: 4, totalFluffEarned: 100 }, somethingNew: true });
    const metaStorage = memStorage({ [SAVE_KEY]: newer });
    const meta = new MetaProgress(metaStorage);
    const server = fakeServer();
    const acct = fakeAccount();
    const storage = memStorage();
    createCloudSave(meta, acct.client, { fetch: server.fetch, storage, debounceMs: 100, retryMs: 1000 });
    server.rows.set('u2', prog(300, 500, 12, { magnetism: 2 }));
    for (const id of ['u1', 'u2']) {
      server.signIn(id);
      acct.signIn(id);
      await vi.runAllTimersAsync();
    }
    expect(server.puts).toEqual([]);
    expect(metaStorage.map.get(SAVE_KEY)).toBe(newer);
    expect(meta.fluff).toBe(70);
    expect(storage.map.has(CLOUD_USER_KEY)).toBe(false);
  });

  it('does not upload a fresh save, and adopts the account copy when it has more', async () => {
    const s = setup(null);
    s.server.rows.set('u1', prog(300, 500, 12, { magnetism: 2 }));
    await s.signIn('u1');
    expect(s.server.puts).toEqual([]);
    expect(progressOf(s.meta.data)).toEqual(prog(300, 500, 12, { magnetism: 2 }));
  });

  it('keeps local progress when it is ahead of the account', async () => {
    const s = setup(prog(10, 800, 20), { [CLOUD_USER_KEY]: 'u1' });
    s.server.rows.set('u1', prog(300, 500, 12));
    await s.signIn('u1');
    expect(s.server.rows.get('u1')).toEqual(prog(10, 800, 20));
    expect(s.meta.fluff).toBe(10);
  });

  it("loads the account's own progress when the device last synced another account", async () => {
    const s = setup(prog(900, 900, 30, { extra_heart: 2 }), { [CLOUD_USER_KEY]: 'other' });
    await s.signIn('u2');
    expect(progressOf(s.meta.data)).toEqual(progressOf({ ...s.meta.data, fluff: 0, upgrades: {}, stats: { runs: 0, wins: 0, bestRadius: 0, bestTier: 0, totalFluffEarned: 0, keepsakesEarned: 0, feltings: 0 }, characters: {}, universes: 0 }));
    expect(s.server.puts).toEqual([]);
    expect(s.storage.map.get(CLOUD_USER_KEY)).toBe('u2');
  });

  it('never lowers universes: adopting keeps the larger count and the server keeps it too', async () => {
    const s = setup(prog(10, 100, 4, {}, 2), { [CLOUD_USER_KEY]: 'u1' });
    s.server.rows.set('u1', prog(300, 500, 12, {}, 1));
    await s.signIn('u1');
    expect(s.meta.fluff).toBe(300);
    expect(s.meta.universes).toBe(2);
    expect(s.server.rows.get('u1')!.universes).toBe(2);

    // Local is ahead but the server has more Universes (another device): both end at the max.
    const t = setup(prog(10, 800, 20, {}, 1), { [CLOUD_USER_KEY]: 'u1' });
    t.server.rows.set('u1', prog(300, 500, 12, {}, 4));
    await t.signIn('u1');
    expect(t.server.rows.get('u1')).toEqual(prog(10, 800, 20, {}, 4));
    expect(t.meta.universes).toBe(4);
    expect(t.cloud.status).toBe('synced');
  });

  it("replaces universes when loading another account's save", async () => {
    const s = setup(prog(900, 900, 30, {}, 3), { [CLOUD_USER_KEY]: 'other' });
    s.server.rows.set('u2', prog(5, 50, 2, {}, 1));
    await s.signIn('u2');
    expect(s.meta.universes).toBe(1);
  });

  it('uploads changes after a short delay, including spending Fluff', async () => {
    const s = setup(prog(200, 200, 5));
    await s.signIn('u1');
    s.server.puts.length = 0;
    s.meta.buyUnlock('paper_clip');
    s.meta.buyUnlock('duct_tape');
    expect(s.server.puts).toEqual([]); // debounced
    await vi.advanceTimersByTimeAsync(150);
    expect(s.server.puts).toHaveLength(1);
    expect(s.server.rows.get('u1')?.unlocks).toEqual(['paper_clip', 'duct_tape']);
  });

  it("uploads another tab's changes merged with this tab's, not a stale copy", async () => {
    const shared = memStorage();
    const listeners = new Set<(e: SaveStorageEvent) => void>();
    const events = { addEventListener: (_t: 'storage', l: (e: SaveStorageEvent) => void) => void listeners.add(l), removeEventListener: () => undefined };
    const tabA = new MetaProgress(shared, events);
    tabA.store.update((d) => Object.assign(d, { fluff: 300, stats: prog(300, 300, 5).stats }));
    const tabB = new MetaProgress(shared);
    const server = fakeServer();
    const acct = fakeAccount();
    createCloudSave(tabA, acct.client, { fetch: server.fetch, storage: memStorage(), debounceMs: 100, retryMs: 1000 });
    server.signIn('u1');
    acct.signIn('u1');
    await vi.runAllTimersAsync();
    // Tab B (no cloud save of its own here) buys; tab A hears of it and uploads it.
    tabB.buy('wide_choice');
    for (const l of listeners) l({ key: SAVE_KEY, storageArea: shared });
    await vi.advanceTimersByTimeAsync(150);
    expect(server.rows.get('u1')).toMatchObject({ fluff: 80, upgrades: { wide_choice: 1 } });
    // Tab A's own change builds on it.
    tabA.buyUnlock('paper_clip');
    await vi.advanceTimersByTimeAsync(150);
    expect(server.rows.get('u1')).toMatchObject({ fluff: 40, upgrades: { wide_choice: 1 }, unlocks: ['paper_clip'] });
  });

  it("doesn't adopt a refused upload's copy over progress another tab saved meanwhile", async () => {
    const shared = memStorage();
    const tabA = new MetaProgress(shared);
    tabA.store.update((d) => Object.assign(d, { fluff: 100, stats: prog(100, 100, 2).stats }));
    const server = fakeServer();
    const acct = fakeAccount();
    createCloudSave(tabA, acct.client, { fetch: server.fetch, storage: memStorage(), debounceMs: 100, retryMs: 1000 });
    server.signIn('u1');
    acct.signIn('u1');
    await vi.runAllTimersAsync();
    server.rows.set('u1', prog(500, 500, 10)); // another device got further
    const release = server.hold();
    tabA.buyUnlock('paper_clip');
    await vi.advanceTimersByTimeAsync(150); // the upload is in flight
    // Tab B ends a big Run before tab A has heard of it (its storage event not delivered yet).
    new MetaProgress(shared).store.update((d) => Object.assign(d, { fluff: 900, stats: prog(900, 900, 20).stats }));
    release();
    await vi.runAllTimersAsync();
    expect(parseSave(shared.map.get(SAVE_KEY)).data.stats.totalFluffEarned).toBe(900);
    expect(server.rows.get('u1')).toMatchObject({ fluff: 900, stats: { totalFluffEarned: 900, runs: 20 } });
  });

  it("keeps another tab's purchase made while connecting, even on a tie with the account copy", async () => {
    const shared = memStorage();
    const tabA = new MetaProgress(shared);
    tabA.store.update((d) => Object.assign(d, { fluff: 200, stats: prog(200, 200, 5).stats }));
    const server = fakeServer();
    server.rows.set('u1', { ...prog(150, 200, 5), unlocks: ['duct_tape'] }); // another device spent: same counters
    let releaseGet!: () => void;
    const getGate = new Promise<void>((r) => (releaseGet = r));
    const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (!init?.method) await getGate;
      return server.fetch(url, init);
    }) as typeof globalThis.fetch;
    const acct = fakeAccount();
    createCloudSave(tabA, acct.client, { fetch, storage: memStorage({ [CLOUD_USER_KEY]: 'u1' }), debounceMs: 100, retryMs: 1000 });
    server.signIn('u1');
    acct.signIn('u1');
    await vi.advanceTimersByTimeAsync(0); // the download is in flight
    // Tab B buys before tab A has heard of it: a change neither counter shows.
    expect(new MetaProgress(shared).buyUnlock('paper_clip').ok).toBe(true);
    releaseGet();
    await vi.runAllTimersAsync();
    expect(parseSave(shared.map.get(SAVE_KEY)).data.unlocks).toEqual(['paper_clip']);
    expect(server.rows.get('u1')).toMatchObject({ fluff: 160, unlocks: ['paper_clip'] });
  });

  it('syncs Keepsake Hoards, and Felting / shedding upload like spending (marked dirty, no counter change)', async () => {
    const s = setup(prog(1000, 1000, 5));
    await s.signIn('u1');
    s.server.puts.length = 0;
    const k = { type: 'reclaim', rarity: 1 } as const;
    s.meta.creditKeepsakes('lint', [k, k, k, k], 'robovac_9000');
    await vi.advanceTimersByTimeAsync(150);
    expect(s.server.rows.get('u1')?.characters).toEqual({ lint: { hoard: { 'reclaim:common': 4 }, bossesBeaten: ['robovac_9000'] } });
    s.server.setDown(true);
    expect(s.meta.felt('lint', k).ok).toBe(true);
    expect(s.meta.shed('lint', k).ok).toBe(true);
    expect(s.storage.map.get(CLOUD_DIRTY_KEY)).toBe('u1');
    s.server.setDown(false);
    await vi.advanceTimersByTimeAsync(31_000);
    const row = s.server.rows.get('u1')!;
    expect(row.characters.lint!.hoard).toEqual({ 'reclaim:rare': 1 });
    expect(row.fluff).toBe(1000 - 120 + 40);
    expect(row.stats.totalFluffEarned).toBe(1000);
  });

  it('syncs shared Keepsakes, stitched ones, the recipe book and a Loadout naming them, so another device adopts them', async () => {
    const pin = { type: 'pin_cushion', rarity: 2 } as const;
    const charged = { type: 'long_strand', rarity: 3, tag: 'charged' } as const;
    const pc = setup(prog(500, 500, 3));
    await pc.signIn('u1');
    pc.meta.store.update((d) => void (d.characters.lint = { hoard: { 'long_strand+charged:epic': 1 }, bossesBeaten: [] }));
    pc.meta.creditFused([{ ref: pin, key: 'sharp+magnetic', from: ['thumbtack', 'fridge_magnet'] }]);
    pc.meta.setLastLoadout('lint', [pin, charged]);
    pc.meta.store.update((d) => {
      d.stats.runs += 1;
      d.stats.totalFluffEarned += 20;
    });
    await vi.advanceTimersByTimeAsync(150);
    const row = pc.server.rows.get('u1')!;
    expect(row.sharedHoard).toEqual({ 'pin_cushion:rare': 1 });
    expect(row.recipes).toEqual(['sharp+magnetic']);
    expect(row.characters.lint!.hoard).toEqual({ 'long_strand+charged:epic': 1 });
    expect(row.loadouts).toEqual({ lint: [pin, charged] });

    const phone = setup(prog(100, 100, 1), { [CLOUD_USER_KEY]: 'u1' });
    phone.server.rows.set('u1', row);
    await phone.signIn('u1');
    expect(phone.meta.sharedHoard).toEqual({ 'pin_cushion:rare': 1 });
    expect(phone.meta.recipes).toEqual(['sharp+magnetic']);
    expect(phone.meta.lastLoadout('lint')).toEqual([pin, charged]);

    // A server copy from before shared Keepsakes keeps the device's.
    const old = setup(prog(100, 100, 1), { [CLOUD_USER_KEY]: 'u1' });
    old.meta.creditFused([{ ref: pin, key: 'sharp+magnetic', from: ['thumbtack', 'fridge_magnet'] }]);
    const { sharedHoard: _s, recipes: _r, ...before } = prog(900, 900, 9);
    old.server.rows.set('u1', before);
    await old.signIn('u1');
    expect(old.meta.fluff).toBe(900);
    expect(old.meta.sharedHoard).toEqual({ 'pin_cushion:rare': 1 });
  });

  it("syncs the remembered Loadouts, so another device's next Run starts with the same Keepsakes tucked in", async () => {
    const k = { type: 'reclaim', rarity: 2 } as const;
    const thick = { type: 'thick_clog', rarity: 1 } as const;
    const hoard = (d: { characters: Record<string, { hoard: Record<string, number>; bossesBeaten: string[] }> }) =>
      void (d.characters.lint = { hoard: { 'reclaim:rare': 2, 'thick_clog:common': 1 }, bossesBeaten: ['robovac_9000'] });

    // Computer: tucks in a Loadout (a tie: uploads like spending), then finishes a Run.
    const pc = setup(prog(100, 100, 3));
    pc.meta.store.update(hoard);
    await pc.signIn('u1');
    pc.meta.setLastLoadout('lint', [k, k]);
    await vi.advanceTimersByTimeAsync(150);
    expect(pc.server.rows.get('u1')?.loadouts).toEqual({ lint: [k, k] });
    pc.meta.store.update((d) => {
      d.stats.runs += 1;
      d.stats.totalFluffEarned += 20;
    });
    await vi.advanceTimersByTimeAsync(150);

    // Phone (synced before, with another Loadout): signing in adopts the computer's.
    const phone = setup(prog(100, 100, 3), { [CLOUD_USER_KEY]: 'u1' });
    phone.meta.store.update(hoard);
    phone.meta.setLastLoadout('lint', [thick]);
    phone.server.rows.set('u1', pc.server.rows.get('u1')!);
    await phone.signIn('u1');
    expect(phone.meta.lastLoadout('lint')).toEqual([k, k]);
    expect(phone.server.puts).toEqual([]);

    // Emptying a Loadout syncs too.
    phone.meta.setLastLoadout('lint', []);
    await vi.advanceTimersByTimeAsync(150);
    expect(phone.server.rows.get('u1')?.loadouts).toEqual({});
  });

  it('repairs an adopted Loadout against the adopted Hoard', async () => {
    const s = setup(null);
    const remote = prog(10, 500, 12);
    remote.characters = { lint: { hoard: { 'reclaim:rare': 1 }, bossesBeaten: [] } };
    remote.loadouts = { lint: [{ type: 'reclaim', rarity: 2 }, { type: 'reclaim', rarity: 2 }] };
    s.server.rows.set('u1', remote);
    await s.signIn('u1');
    expect(s.meta.data.lastLoadout).toEqual({ lint: [{ type: 'reclaim', rarity: 2 }] });
  });

  it('keeps the device Loadouts when the server copy predates synced Loadouts, then uploads them', async () => {
    const s = setup(prog(100, 100, 3), { [CLOUD_USER_KEY]: 'u1' });
    s.meta.store.update((d) => void (d.characters.lint = { hoard: { 'reclaim:rare': 1 }, bossesBeaten: [] }));
    s.meta.setLastLoadout('lint', [{ type: 'reclaim', rarity: 2 }]);
    const { loadouts: _l, ...older } = progressOf(s.meta.data);
    s.server.rows.set('u1', older);
    await s.signIn('u1');
    expect(s.meta.lastLoadout('lint')).toEqual([{ type: 'reclaim', rarity: 2 }]);
    expect(s.server.rows.get('u1')?.loadouts).toEqual({ lint: [{ type: 'reclaim', rarity: 2 }] });
  });

  it('waits to upload while creditedRuns holds pinned keys beyond the cap, and sends the newest cap once their claims land (docs/adr/0003)', async () => {
    const s = setup(prog(50, 100, 3));
    const stats = { maxRadius: 10, debrisAbsorbed: 10, tierReached: 1 };
    let pinned: string[] = ['k0'];
    s.meta.pinCreditedRuns(() => pinned); // as the claim queue does: k0's claim is still out
    for (let i = 0; i < CREDITED_RUNS_MAX + 1; i++) s.meta.awardRun({ runKey: `k${i}`, reason: 'died', stats });
    expect(s.meta.data.creditedRuns).toHaveLength(CREDITED_RUNS_MAX + 1);
    // Not `signIn` (it drains every timer, and a held upload keeps a retry armed): connect, then let its GET answer.
    s.server.signIn('u1');
    s.acct.signIn('u1');
    await vi.advanceTimersByTimeAsync(50);
    // Nothing sent: the server takes at most CREDITED_RUNS_MAX keys, and a copy without k0 could be adopted elsewhere with k0's Fluff.
    expect(s.server.puts).toHaveLength(0);
    expect(s.server.rows.get('u1')).toBeUndefined();
    expect(s.cloud.status).toBe('syncing');
    expect(s.storage.map.get(CLOUD_DIRTY_KEY)).toBe('u1');
    // k0's claim landed: the retry uploads the newest cap (k0's row is far older than the sweep fetches).
    pinned = [];
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.server.puts).toHaveLength(1);
    expect(s.server.rows.get('u1')?.creditedRuns).toEqual(Array.from({ length: CREDITED_RUNS_MAX }, (_, i) => `k${i + 1}`));
    expect(s.cloud.status).toBe('synced');
    expect(s.storage.map.get(CLOUD_DIRTY_KEY)).toBe('');
  });

  it('adopt carries creditedRuns with the Fluff; a server copy without it keeps the device set (docs/adr/0003)', async () => {
    const s = setup(prog(50, 100, 3));
    s.meta.awardRun({ runKey: 'local-1', reason: 'died', stats: { maxRadius: 10, debrisAbsorbed: 10, tierReached: 1 } });
    await s.signIn('u1');
    expect(s.server.rows.get('u1')?.creditedRuns).toEqual(['local-1']);
    // Another device credited two more Runs: its copy wins, keys and all, in one write.
    s.server.rows.set('u1', prog(999, 2000, 40, {}, 0, ['local-1', 'other-1', 'other-2']));
    const seen: string[][] = [];
    s.meta.store.onChange((d) => void seen.push([...d.creditedRuns]));
    s.meta.store.update((d) => {
      d.fluff += 5;
      d.stats.totalFluffEarned += 5;
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(s.meta.data).toMatchObject({ fluff: 999, creditedRuns: ['local-1', 'other-1', 'other-2'] });
    expect(seen.at(-1)).toEqual(['local-1', 'other-1', 'other-2']);
    expect(s.meta.awardRun({ runKey: 'other-2', reason: 'quit', stats: { maxRadius: 1, debrisAbsorbed: 1, tierReached: 1 } })).toBeNull();
    // A stored row from before the ledger (no creditedRuns) that wins keeps the device's set rather than wiping it.
    const { creditedRuns: _c, ...older } = prog(5000, 9000, 60);
    s.server.rows.set('u1', older);
    s.meta.store.update((d) => {
      d.fluff += 5;
      d.stats.totalFluffEarned += 5;
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(s.meta.data).toMatchObject({ fluff: 5000, creditedRuns: ['local-1', 'other-1', 'other-2'] });
  });

  it('merge loss is repairable: the losing copy’s credit is missing from the winner’s keys, so its ledger row applies once', async () => {
    const stats = { maxRadius: 10, debrisAbsorbed: 10, tierReached: 1 };
    const s = setup(prog(50, 100, 3));
    await s.signIn('u1');
    // Offline, this device credits A; meanwhile another device credited B and got further (its copy is on the server).
    s.server.setDown(true);
    s.meta.awardRun({ runKey: 'A', reason: 'died', stats });
    s.server.rows.set('u1', prog(900, 2000, 40, {}, 0, ['B']));
    s.server.setDown(false);
    await vi.advanceTimersByTimeAsync(2000);
    // The server copy won: A's Fluff is gone from this copy, and so is its key, so the ledger row for A applies again.
    expect(s.meta.data).toMatchObject({ fluff: 900, creditedRuns: ['B'] });
    const repaired = s.meta.awardRun({ runKey: 'A', reason: 'died', stats });
    expect(repaired).not.toBeNull();
    expect(s.meta.awardRun({ runKey: 'B', reason: 'died', stats })).toBeNull(); // B's Fluff is in the copy: never twice
    expect(s.meta.data.creditedRuns).toEqual(['B', 'A']);
  });

  it('adopts the server copy when another device got further', async () => {
    const s = setup(prog(50, 100, 3));
    await s.signIn('u1');
    s.server.rows.set('u1', prog(999, 2000, 40, { reroll: 1 })); // other device
    s.meta.store.update((d) => {
      d.fluff += 5;
      d.stats.totalFluffEarned += 5;
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(progressOf(s.meta.data)).toEqual(prog(999, 2000, 40, { reroll: 1 }));
    expect(s.server.puts).toHaveLength(2); // the guest upload, then the refused one; adopting doesn't re-upload
  });

  it('retries after the server was unreachable', async () => {
    const s = setup(prog(50, 100, 3));
    s.server.setDown(true);
    s.server.signIn('u1');
    s.acct.signIn('u1');
    await vi.advanceTimersByTimeAsync(10);
    expect(s.cloud.status).toBe('error');
    s.server.setDown(false);
    await vi.advanceTimersByTimeAsync(1100);
    // The retry runs the full sign-in reconcile again (download first), not a blind upload.
    expect(s.server.rows.get('u1')).toEqual(prog(50, 100, 3));
    expect(s.cloud.status).toBe('synced');
  });

  it("doesn't hand another account's save over when the first sync failed", async () => {
    const s = setup(prog(900, 900, 30), { [CLOUD_USER_KEY]: 'other' });
    s.server.setDown(true);
    s.server.signIn('u2');
    s.acct.signIn('u2');
    await vi.advanceTimersByTimeAsync(10);
    s.meta.buyUnlock('paper_clip'); // a change while disconnected must not trigger a blind upload
    s.server.setDown(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(s.server.puts).toEqual([]);
    expect(s.meta.fluff).toBe(0);
  });

  it('keeps changes made while an upload is in flight', async () => {
    const s = setup(prog(500, 500, 5));
    await s.signIn('u1');
    const release = s.server.hold();
    s.meta.buyUnlock('paper_clip');
    await vi.advanceTimersByTimeAsync(150); // upload of "A" starts and waits
    s.meta.buyUnlock('duct_tape'); // "B" while it is in flight
    release();
    await vi.runAllTimersAsync();
    expect(s.meta.unlocked('paper_clip')).toBe(true);
    expect(s.meta.unlocked('duct_tape')).toBe(true);
    expect(s.server.rows.get('u1')?.unlocks).toEqual(['paper_clip', 'duct_tape']);
    expect(s.storage.map.get(CLOUD_DIRTY_KEY)).toBe('');
  });

  it('keeps changes made while connecting', async () => {
    const s = setup(prog(500, 500, 5));
    s.server.rows.set('u1', prog(100, 100, 2));
    const release = s.server.hold();
    s.server.signIn('u1');
    s.acct.signIn('u1');
    await vi.advanceTimersByTimeAsync(10); // guest upload waiting
    s.meta.buyUnlock('paper_clip');
    release();
    await vi.runAllTimersAsync();
    expect(s.server.rows.get('u1')?.unlocks).toEqual(['paper_clip']);
  });

  it('on a tie, uploads only if this device has unsynced changes', async () => {
    // Bought offline last session: the device copy wins the tie.
    const offline = setup(prog(10, 300, 6, { reroll: 1 }), { [CLOUD_USER_KEY]: 'u1', [CLOUD_DIRTY_KEY]: 'u1' });
    offline.server.rows.set('u1', prog(150, 300, 6));
    await offline.signIn('u1');
    expect(offline.server.rows.get('u1')).toEqual(prog(10, 300, 6, { reroll: 1 }));

    // A stale device (nothing unsynced): the server copy, with another device's purchase, wins.
    const stale = setup(prog(150, 300, 6), { [CLOUD_USER_KEY]: 'u1' });
    stale.server.rows.set('u1', prog(10, 300, 6, { reroll: 1 }));
    await stale.signIn('u1');
    expect(progressOf(stale.meta.data)).toEqual(prog(10, 300, 6, { reroll: 1 }));
    expect(stale.server.puts).toEqual([]);
  });

  it('marks unsynced changes while the server is down', async () => {
    const s = setup(prog(500, 500, 5));
    await s.signIn('u1');
    s.server.setDown(true);
    s.meta.buyUnlock('paper_clip');
    await vi.advanceTimersByTimeAsync(150);
    expect(s.cloud.status).toBe('error');
    expect(s.storage.map.get(CLOUD_DIRTY_KEY)).toBe('u1');
  });

  it('re-checks the session instead of retrying on 401', async () => {
    const s = setup(prog(50, 100, 3));
    await s.signIn('u1');
    s.server.signOut(); // session revoked server-side
    s.meta.buyUnlock('paper_clip');
    await vi.advanceTimersByTimeAsync(150);
    expect(s.acct.refresh).toHaveBeenCalled();
    const calls = (s.server.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect((s.server.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(calls);
  });

  it('re-uploads when a Run ended while a refused upload was in flight', async () => {
    const s = setup(prog(50, 100, 3));
    await s.signIn('u1');
    s.server.rows.set('u1', prog(80, 200, 5)); // another device got further
    const release = s.server.hold();
    s.meta.store.update((d) => {
      d.fluff += 1; // a small change: refused against 200
      d.stats.totalFluffEarned += 1;
    });
    await vi.advanceTimersByTimeAsync(150);
    s.meta.store.update((d) => {
      d.fluff += 400; // big Run while the request is in flight: now ahead of 200
      d.stats.totalFluffEarned += 400;
      d.stats.runs += 1;
    });
    release();
    await vi.runAllTimersAsync();
    expect(s.meta.fluff).toBe(451);
    expect(s.server.rows.get('u1')?.stats.totalFluffEarned).toBe(501);
  });

  it('flush reports whether the server has everything', async () => {
    const s = setup(prog(50, 100, 3));
    await s.signIn('u1');
    s.meta.buyUnlock('paper_clip');
    expect(await s.cloud.flush()).toBe(true);
    expect(s.server.rows.get('u1')?.unlocks).toEqual(['paper_clip']);
    s.server.setDown(true);
    s.meta.store.update((d) => {
      d.fluff += 5;
      d.stats.totalFluffEarned += 5;
    });
    expect(await s.cloud.flush()).toBe(false);
  });

  it('stops syncing on sign-out', async () => {
    const s = setup(prog(50, 100, 3));
    await s.signIn('u1');
    s.acct.signOut();
    expect(s.cloud.status).toBe('off');
    const before = s.server.puts.length;
    s.meta.buyUnlock('paper_clip');
    await vi.runAllTimersAsync();
    expect(s.server.puts.length).toBe(before);
  });
});

describe('Universe credits across the merge (docs/adr/0003)', () => {
  it('a victory this device counted survives the merge by count; the sweep repairs its Fluff without counting it again', async () => {
    const stats = { maxRadius: 10, debrisAbsorbed: 10, tierReached: 1, area: 'universe' };
    const s = setup(prog(50, 100, 3));
    await s.signIn('u1');
    const win = s.meta.awardRun({ runKey: 'V', reason: 'victory', stats })!; // ended here: counted
    expect(win.universes).toBe(1);
    await vi.advanceTimersByTimeAsync(150);
    // Another device got further without V: its copy wins. The larger Universes count stays, V's key does not.
    s.server.rows.set('u1', prog(9000, 20000, 60, {}, 0, ['other']));
    s.meta.store.update((d) => {
      d.fluff += 5;
      d.stats.totalFluffEarned += 5;
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(s.meta.data).toMatchObject({ fluff: 9000, universes: 1, creditedRuns: ['other'] });
    // The sweep brings V's row back: its Fluff is missing from this copy, its Universe is not.
    const swept = s.meta.awardRun({ runKey: 'V', reason: 'victory', stats }, { countUniverse: false })!;
    expect(swept.fluff).toBe(win.fluff);
    expect(s.meta.data).toMatchObject({ fluff: 9000 + win.fluff, universes: 1, creditedRuns: ['other', 'V'] });
  });
});

describe('creditedRuns unknown on the device (an old build rewrote the save, docs/adr/0003)', () => {
  it('uploads without the field, so the server keeps its stored set; an adopt of a copy that carries one makes it known again', async () => {
    const stats = { maxRadius: 10, debrisAbsorbed: 10, tierReached: 1 };
    const s = setup(prog(50, 100, 3));
    s.meta.awardRun({ runKey: 'mine', reason: 'died', stats });
    await s.signIn('u1');
    expect(s.server.rows.get('u1')?.creditedRuns).toEqual(['mine']);
    // An old-build tab rewrites the save without the field (and with a purchase).
    const raw = JSON.parse(s.metaStorage.map.get(SAVE_KEY)!) as Record<string, unknown>;
    delete raw.creditedRuns;
    raw.fluff = (raw.fluff as number) - 10;
    s.metaStorage.setItem(SAVE_KEY, JSON.stringify(raw));
    s.meta.store.update((d) => {
      d.fluff += 30;
      d.stats.totalFluffEarned += 30;
    });
    expect(s.meta.creditedRunsKnown()).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    const sent = s.server.puts.at(-1)!;
    expect(sent.creditedRuns).toBeUndefined();
    expect(sent.fluff).toBe(s.meta.data.fluff);
    expect(s.server.rows.get('u1')?.creditedRuns).toEqual(['mine']); // kept by the server (`keepCredited`)
    expect(s.cloud.status).toBe('synced'); // the answer's set is read as the same: no upload loop
    // Another device gets further: its copy, keys and all, is adopted and the set is known again.
    s.server.rows.set('u1', prog(999, 2000, 40, {}, 0, ['mine', 'K2']));
    s.meta.store.update((d) => {
      d.fluff += 5;
      d.stats.totalFluffEarned += 5;
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(s.meta.data).toMatchObject({ fluff: 999, creditedRuns: ['mine', 'K2'] });
    expect(s.meta.creditedRunsKnown()).toBe(true);
    expect(s.meta.awardRun({ runKey: 'K2', reason: 'died', stats })).toBeNull();
  });

  it('a server copy equal to this one in everything else lends it its set', async () => {
    const stats = { maxRadius: 10, debrisAbsorbed: 10, tierReached: 1 };
    const s = setup(prog(50, 100, 3));
    s.meta.awardRun({ runKey: 'mine', reason: 'died', stats });
    await s.signIn('u1');
    const raw = JSON.parse(s.metaStorage.map.get(SAVE_KEY)!) as Record<string, unknown>;
    delete raw.creditedRuns;
    s.metaStorage.setItem(SAVE_KEY, JSON.stringify(raw));
    s.meta.store.refresh();
    expect(s.meta.creditedRunsKnown()).toBe(false);
    s.acct.signOut();
    await vi.runAllTimersAsync();
    await s.signIn('u1'); // the title's connect: the same copy on both sides
    expect(s.meta.data.creditedRuns).toEqual(['mine']);
    expect(s.meta.creditedRunsKnown()).toBe(true);
  });
});
