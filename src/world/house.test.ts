import { describe, expect, it } from 'vitest';
import { rectContains } from '../core/math';
import { passesUnder } from '../systems/collision';
import { generateHouse, HOUSE, roomAt } from './house';
import type { HouseLayout } from './types';

/**
 * Share of a layout's open floor (cells a Bunny of `radius` cm fits on) reachable from its spawn.
 * A Bunny squeezes through a gap of about 1.4 × its radius (gapRadiusAt), so obstacles are
 * padded by 0.7 × radius; furniture it rolls under is skipped.
 */
function reachableShare(h: HouseLayout, radius: number): number {
  const cell = 5;
  const b = h.bounds;
  const cols = Math.ceil((b.maxX - b.minX) / cell);
  const rows = Math.ceil((b.maxZ - b.minZ) / cell);
  const pad = radius * 0.7;
  const solid = h.obstacles.filter((o) => !passesUnder(radius, o));
  const blocked = new Uint8Array(cols * rows);
  let free = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = b.minX + (i + 0.5) * cell;
      const z = b.minZ + (j + 0.5) * cell;
      const rim = x < b.minX + radius || z < b.minZ + radius || x > b.maxX - radius || z > b.maxZ - radius;
      const hit = rim || solid.some((o) => Math.hypot(Math.max(o.rect.minX - x, 0, x - o.rect.maxX), Math.max(o.rect.minZ - z, 0, z - o.rect.maxZ)) < pad);
      blocked[j * cols + i] = hit ? 1 : 0;
      if (!hit) free++;
    }
  }
  // Start from the free cell nearest the spawn (a big Bunny no longer fits under the couch).
  let start = -1;
  let best = Infinity;
  for (let k = 0; k < blocked.length; k++) {
    if (blocked[k]) continue;
    const d = Math.hypot(b.minX + ((k % cols) + 0.5) * cell - h.spawn.x, b.minZ + (Math.floor(k / cols) + 0.5) * cell - h.spawn.z);
    if (d < best) [best, start] = [d, k];
  }
  const seen = new Uint8Array(cols * rows);
  const queue = [start];
  seen[start] = 1;
  let reached = 0;
  while (queue.length) {
    const k = queue.pop()!;
    reached++;
    const i = k % cols;
    const j = Math.floor(k / cols);
    for (const [ni, nj] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
      if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
      const n = nj * cols + ni;
      if (!blocked[n] && !seen[n]) {
        seen[n] = 1;
        queue.push(n);
      }
    }
  }
  return reached / free;
}

describe('house generation', () => {
  it('reproduces the same layout for the same seed', () => {
    expect(generateHouse('abc')).toEqual(generateHouse('abc'));
    expect(generateHouse('abc')).not.toEqual(generateHouse('xyz'));
  });

  it('builds all room types inside the floor bounds with doorways', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const h = generateHouse(seed);
      expect(h.bounds).toEqual({ minX: 0, minZ: 0, maxX: HOUSE.width, maxZ: HOUSE.depth });
      expect(new Set(h.rooms.map((r) => r.type))).toEqual(new Set(['living', 'kitchen', 'hallway', 'bedroom', 'bathroom']));
      expect(h.doorways.length).toBe(h.rooms.length + 1); // one per non-hallway room + living/kitchen + front door
      expect(h.exit?.open).toBe(false);
      expect(h.obstacles.some((o) => o.id === h.exit!.obstacleId)).toBe(true);
      expect(h.furniture.some((f) => f.defId === 'couch')).toBe(true);
      for (const f of h.furniture) {
        const room = h.rooms.find((r) => r.id === f.roomId)!;
        expect(f.rect.minX).toBeGreaterThanOrEqual(room.rect.minX);
        expect(f.rect.maxX).toBeLessThanOrEqual(room.rect.maxX);
        expect(f.rect.minZ).toBeGreaterThanOrEqual(room.rect.minZ);
        expect(f.rect.maxZ).toBeLessThanOrEqual(room.rect.maxZ);
      }
    }
  });

  it('spawns the Bunny under the couch in the living room', () => {
    for (const seed of ['a', 'b', 'c', 'd']) {
      const h = generateHouse(seed);
      expect(roomAt(h, h.spawn.x, h.spawn.z)?.type).toBe('living');
      const couch = h.furniture.find((f) => f.defId === 'couch')!;
      expect(rectContains(couch.rect, h.spawn.x, h.spawn.z)).toBe(true);
    }
  });

  describe('opened up (the Boss Room of a Floor)', () => {
    const seeds = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 's12'];

    it('keeps only the outer walls and front door, with the walled rooms and furniture', () => {
      for (const seed of seeds) {
        const walled = generateHouse(seed);
        const open = generateHouse(seed, { open: true });
        const T = HOUSE.wallThickness;
        const onRim = (r: { minX: number; minZ: number; maxX: number; maxZ: number }) =>
          r.maxX <= T / 2 + 0.01 || r.minX >= HOUSE.width - T / 2 - 0.01 || r.maxZ <= T / 2 + 0.01 || r.minZ >= HOUSE.depth - T / 2 - 0.01;
        expect(open.walls.length).toBeGreaterThan(0);
        expect(open.walls.every((w) => onRim(w.rect))).toBe(true);
        expect(walled.walls.some((w) => !onRim(w.rect))).toBe(true);
        expect(open.doorways).toEqual([{ rect: open.exit!.rect, rooms: ['hallway', 'outside'] }]);
        expect(open.exit).toEqual(walled.exit);
        expect(open.obstacles.some((o) => o.id === open.exit!.obstacleId)).toBe(true);
        expect(open.rooms).toEqual(walled.rooms);
        expect(open.furniture).toEqual(walled.furniture);
        expect(open.debrisPlacements).toEqual(walled.debrisPlacements);
        expect(open.spawn).toEqual(walled.spawn);
      }
    });

    it('lets a big Bunny reach nearly all of the open floor from the entry', () => {
      for (const seed of seeds) {
        const h = generateHouse(seed, { open: true });
        // The boss fight's sizes (it is absorbable from about 47 cm) and well past them.
        for (const radius of [45, 60, 90]) expect(reachableShare(h, radius), `${seed} at ${radius} cm`).toBeGreaterThan(0.95);
      }
    });
  });
});
