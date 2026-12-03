/** The seeded Floor graph (src/world/floorGraph.ts): pure data, no Run. */
import { describe, expect, it } from 'vitest';
import { HOUSE_FLOOR } from '../data/floor';
import { floorPaths, generateFloorGraph, rowShapes, validPathPrefix } from './floorGraph';

const SEEDS = Array.from({ length: 40 }, (_, i) => `g${i}`);

describe('the Floor graph', () => {
  it('is the same for the same seed and differs between seeds', () => {
    expect(generateFloorGraph('alpha')).toEqual(generateFloorGraph('alpha'));
    const shapes = new Set(SEEDS.map((s) => JSON.stringify(generateFloorGraph(s).nodes.map((n) => [n.row, n.room.template, n.doors.map((d) => d.to)]))));
    expect(shapes.size).toBeGreaterThan(SEEDS.length / 2);
  });

  it('has 7–9 Rooms in rows: one start Room, 2–3 rows of 2–3 Rooms, then the Boss Room', () => {
    expect(rowShapes(HOUSE_FLOOR).length).toBeGreaterThan(1);
    for (const seed of SEEDS) {
      const g = generateFloorGraph(seed);
      expect(g.nodes.length).toBeGreaterThanOrEqual(7);
      expect(g.nodes.length).toBeLessThanOrEqual(9);
      expect(g.rows[0]).toEqual([0]);
      expect(g.rows[g.rows.length - 1]).toEqual([g.nodes.length - 1]);
      const middle = g.rows.slice(1, -1);
      expect(middle.length).toBeGreaterThanOrEqual(2);
      expect(middle.length).toBeLessThanOrEqual(3);
      for (const row of middle) expect([2, 3]).toContain(row.length);
      const boss = g.nodes[g.nodes.length - 1]!;
      expect(boss.room.kind).toBe('boss');
      expect(boss.doors).toEqual([]);
      expect(g.nodes[0]!.room.kind).toBe('feeding');
    }
  });

  it('mixes Room types by the plan\'s rules: Feeding start, Ambush from row 2, a Lint Trader and a Stash on every Floor, never two Traders in neighbouring rows', () => {
    const seen = new Set<string>();
    for (const seed of SEEDS) {
      const g = generateFloorGraph(seed);
      const kinds = g.rows.map((row) => row.map((i) => g.nodes[i]!.room.kind));
      kinds.flat().forEach((k) => seen.add(k));
      const count = (k: string) => kinds.flat().filter((x) => x === k).length;
      expect(count('trader'), seed).toBeGreaterThanOrEqual(1);
      expect(count('stash'), seed).toBeGreaterThanOrEqual(1);
      expect(count('boss')).toBe(1);
      kinds.forEach((row, r) => {
        if (r > 0 && r < kinds.length - 1) expect(row).not.toContain('boss');
        if (r < (HOUSE_FLOOR.kinds.ambush.minRow ?? 1)) expect(row).not.toContain('ambush');
        expect(row.filter((k) => k === 'trader').length).toBeLessThanOrEqual(1);
        expect(row.filter((k) => k === 'stash').length).toBeLessThanOrEqual(1);
        if (row.includes('trader')) expect(kinds[r + 1]).not.toContain('trader');
      });
      for (const n of g.nodes) {
        // A Door shows the type and reward of the Room it leads to; every Room's reward is its type's.
        if (n.room.kind !== 'boss') expect(n.room.reward).toBe(HOUSE_FLOOR.kinds[n.room.kind].reward);
        // Every Room but the Boss Room is a room template stocked for the next row.
        if (n.room.kind !== 'boss') expect(n.room.debris?.reach?.to).toBeGreaterThan(g.windows[n.row + 1]!.min);
        expect(!!n.room.goalShare).toBe(n.room.kind === 'feeding');
        expect(n.room.waves?.length ?? 0).toBe(n.room.kind === 'ambush' ? 3 : 0);
        if (n.room.kind === 'ambush' || n.room.kind === 'trader') expect(n.room.hazards).toBe(HOUSE_FLOOR.quietHazards);
      }
    }
    expect([...seen].sort()).toEqual(['ambush', 'boss', 'feeding', 'stash', 'trader']);
  });

  it('offers 2–3 Doors per step (one into the Boss Room), and every Room past the start has a Door in', () => {
    for (const seed of SEEDS) {
      const g = generateFloorGraph(seed);
      const into = new Map<number, number>();
      for (const n of g.nodes) {
        const next = g.rows[n.row + 1];
        if (!next) continue;
        const want = next.length === 1 ? [1] : n.row === 0 ? [next.length] : [2, 3].filter((k) => k <= next.length);
        expect(want).toContain(n.doors.length);
        for (const d of n.doors) {
          expect(next).toContain(d.to);
          into.set(d.to, (into.get(d.to) ?? 0) + 1);
        }
        // No Door twice to the same Room.
        expect(new Set(n.doors.map((d) => d.to)).size).toBe(n.doors.length);
      }
      for (const n of g.nodes.slice(1)) expect(into.get(n.index) ?? 0).toBeGreaterThan(0);
    }
  });

  it('steps Door windows up row by row along the growth curve; the Boss Room\'s Doors have no maximum', () => {
    for (const seed of SEEDS) {
      const g = generateFloorGraph(seed);
      const bossRow = g.rows.length - 1;
      expect(g.windows[1]!.min).toBe(HOUSE_FLOOR.growth.firstMin);
      expect(g.windows[bossRow]!.min).toBe(HOUSE_FLOOR.growth.bossMin);
      expect(g.windows[bossRow]!.max).toBe(Infinity);
      for (let r = 1; r < bossRow; r++) {
        const w = g.windows[r]!;
        expect(w.max).toBeCloseTo(w.min * HOUSE_FLOOR.windowWidth, 1);
        expect(g.windows[r + 1]!.min).toBeGreaterThan(w.min);
      }
      for (const n of g.nodes) for (const d of n.doors) expect(d.window).toEqual(g.windows[n.row + 1]);
    }
  });

  it('draws its Rooms from several room templates, none twice in a row', () => {
    const used = new Set<string>();
    for (const seed of SEEDS) {
      const g = generateFloorGraph(seed);
      for (const row of g.rows.slice(0, -1)) {
        const t = row.map((i) => g.nodes[i]!.room.template);
        expect(new Set(t).size).toBe(t.length);
        t.forEach((x) => used.add(x!));
      }
    }
    expect(used.size).toBe(HOUSE_FLOOR.templates.length);
  });

  it('always starts in the Living room, where the Bunny wakes up under the couch', () => {
    for (const seed of SEEDS) expect(generateFloorGraph(seed).nodes[0]!.room.template).toBe(HOUSE_FLOOR.startTemplate.template);
  });

  it('lists every start-to-Boss path and keeps the valid start of a saved path', () => {
    const g = generateFloorGraph('alpha');
    const paths = floorPaths(g);
    expect(paths.length).toBeGreaterThan(1);
    for (const p of paths) {
      expect(p[0]).toBe(0);
      expect(p[p.length - 1]).toBe(g.nodes.length - 1);
      expect(p.length).toBe(g.rows.length);
      expect(validPathPrefix(g, p)).toEqual(p);
    }
    const p = paths[0]!;
    expect(validPathPrefix(g, [...p.slice(0, 2), 0])).toEqual(p.slice(0, 2));
    expect(validPathPrefix(g, [5, 6])).toEqual([0]);
    expect(validPathPrefix(g, [])).toEqual([0]);
  });
});
