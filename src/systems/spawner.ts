/**
 * Debris spawner. At Run start it populates the house (start cluster under the couch,
 * template placements, a distance-banded scatter). During the Run it keeps the number of
 * meaningful absorbable Debris around the Bunny near a target by spawning outside the
 * camera view, and culls far-away Debris that has become too small to matter. It stops topping
 * up once the Bunny has been close to the next Area's boss size (`areaQuietFor`).
 */
import { len2 } from '../core/math';
import type { Rng } from '../core/rng';
import { roomWeight, type DebrisType } from '../data/debris';
import { tierForRadius } from '../data/tiers';
import { TUNING } from '../data/tuning';
import type { Debris, DebrisField } from '../entities/debris';
import { BASE_BUNNY_STATS } from '../entities/stats';
import type { Run } from '../game/run';
import { SYSTEM_ORDER, type System } from '../game/system';
import { AREAS, type AreaTuning } from '../data/areas';
import { areaQuietFor } from '../data/hazards';
import { roomAt } from '../world/house';
import type { HouseLayout, RoomType } from '../world/types';
import { canonicalX } from '../world/wrap';
import { floorPointVisible, spawnView, viewRadiusFor } from './camera';
import { passesUnder } from './collision';
import { debrisAbsorbRatio, growRadius, growthFactorAt } from './absorb';

/**
 * True if a Debris disc of radius `size` can sit at (x, z): inside a room, clear of walls and solid
 * furniture. Furniture taller underneath than 2 × `under` (default `size`) does not count.
 */
export function isFloorFree(house: HouseLayout, x: number, z: number, size: number, under = size): RoomType | null {
  x = canonicalX(house, x);
  const room = roomAt(house, x, z);
  if (!room) return null;
  for (const o of house.obstacles) {
    const r = o.rect;
    if (x > r.minX - size && x < r.maxX + size && z > r.minZ - size && z < r.maxZ + size) {
      // Small Debris may sit under furniture with enough clearance (dust under the couch).
      if (o.kind === 'furniture' && o.clearance > under * 2) continue;
      return null;
    }
  }
  return room.type;
}

/** Grid cells `mainFloor` checks at most (a Room or the House at Boss Room sizes is a few thousand). */
const MAIN_FLOOR_CELLS = 40_000;

/** `mainFloor`'s test when a circle of that size fits nowhere: no spot reaches a main floor. */
export const NO_MAIN_FLOOR = (_x: number, _z: number, _reach: number): boolean => false;

/**
 * The largest connected stretch of floor a circle of radius `size` fits on (`isFloorFree` on a grid
 * of size / 2 cells, 4-connected), as a test: is a cell of it within `reach` of (x, z)? Null when
 * the grid would be too fine (no answer); `NO_MAIN_FLOOR` when the circle fits nowhere. On a map
 * that wraps east–west, x is taken in the canonical strip. Furniture taller underneath than
 * 2 × `under` (default `size`) is floor.
 * Used for where a Bunny enters a Room (`entrySpot`), where the boss arrives
 * (`HazardDirector.spawnBoss`), the squeeze rule for pockets (src/systems/pocket.ts) and by
 * `pnpm sim`'s bot (Debris in pockets it could grow too big to leave).
 */
export function mainFloor(layout: HouseLayout, size: number, under = size): ((x: number, z: number, reach: number) => boolean) | null {
  const grid = floorGrid(layout, size, under);
  if (!grid) return null;
  if (grid.best < 0) return NO_MAIN_FLOOR;
  return (x, z, reach) => {
    let hit = false;
    grid.cellsNear(x, z, reach, (k) => {
      if (grid.comp[k] === grid.best) hit = true;
    });
    return hit;
  };
}

/** `mainFloor`'s grid: cell `k = j * cols + i` lies in component `comp[k]` (-1: not floor); `best` is the largest. */
export interface FloorGrid {
  /** The grid's corner (the layout's bounds) and cell size: cell (i, j) is centred on minX + (i + 0.5) × cell, minZ + (j + 0.5) × cell. */
  readonly minX: number;
  readonly minZ: number;
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  readonly comp: Int32Array;
  /** The main floor's component (-1: none) and its cell count. */
  readonly best: number;
  readonly bestSize: number;
  /** Calls `fn` with every cell within `reach` of (x, z) (a box; x taken in the canonical strip). */
  cellsNear(x: number, z: number, reach: number, fn: (k: number) => void): void;
}

/** The grid behind `mainFloor` (null when it would be too fine). */
export function floorGrid(layout: HouseLayout, size: number, under = size): FloorGrid | null {
  const b = layout.bounds;
  const cell = Math.max(size * 0.5, 2);
  const cols = Math.ceil((b.maxX - b.minX) / cell);
  const rows = Math.ceil((b.maxZ - b.minZ) / cell);
  if (cols * rows > MAIN_FLOOR_CELLS) return null;
  const free = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) free[j * cols + i] = isFloorFree(layout, b.minX + (i + 0.5) * cell, b.minZ + (j + 0.5) * cell, size, under) ? 1 : 0;
  const comp = new Int32Array(cols * rows).fill(-1);
  let best = -1;
  let bestSize = 0;
  const queue: number[] = [];
  for (let s = 0; s < free.length; s++) {
    if (!free[s] || comp[s]! >= 0) continue;
    comp[s] = s;
    queue.push(s);
    let n = 0;
    while (queue.length) {
      const c = queue.pop()!;
      n++;
      const i = c % cols;
      const j = (c - i) / cols;
      for (const [ni, nj] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const k = nj * cols + ni;
        if (free[k] && comp[k]! < 0) {
          comp[k] = s;
          queue.push(k);
        }
      }
    }
    if (n > bestSize) [best, bestSize] = [s, n];
  }
  return {
    minX: b.minX,
    minZ: b.minZ,
    cell,
    cols,
    rows,
    comp,
    best,
    bestSize,
    cellsNear(x, z, reach, fn) {
      x = canonicalX(layout, x);
      const i0 = Math.max(0, Math.floor((x - reach - b.minX) / cell));
      const i1 = Math.min(cols - 1, Math.floor((x + reach - b.minX) / cell));
      const j0 = Math.max(0, Math.floor((z - reach - b.minZ) / cell));
      const j1 = Math.min(rows - 1, Math.floor((z + reach - b.minZ) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * cols + i);
    },
  };
}

/**
 * True if a Bunny of `radius` can touch a Debris disc of `size` at (x, z): the Debris is not
 * tucked under furniture the Bunny is too big to roll under (e.g. lint under the bed once the
 * Bunny outgrew the gap). Debris poking out past the furniture edge stays reachable.
 */
export function reachableBy(house: HouseLayout, x: number, z: number, size: number, radius: number): boolean {
  x = canonicalX(house, x);
  for (const o of house.obstacles) {
    if (o.kind !== 'furniture' || passesUnder(radius, o)) continue;
    const r = o.rect;
    if (x > r.minX + size && x < r.maxX - size && z > r.minZ + size && z < r.maxZ - size) return false;
  }
  return true;
}

/**
 * Minimum centre distance between two Debris so that any Bunny too small to absorb the smaller
 * one or shove the bigger one (see TUNING.push) still fits between them. Keeps big clutter
 * from boxing the Bunny in.
 */
export function clutterSpacing(a: number, b: number, absorbRatio = BASE_BUNNY_STATS.absorbRatio): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return 0.85 * (a + b) + 2 * Math.min(lo / absorbRatio, hi / TUNING.push.ratio);
}

const clutterScratch: Debris[] = [];

/** True if a Debris of `size` at (x, z) keeps clutterSpacing from every other non-tiny Debris. */
export function clutterFree(field: DebrisField, x: number, z: number, size: number): boolean {
  const s = size * (1 + TUNING.debris.sizeJitter);
  if (s < TUNING.debris.clutterMinSize) return true;
  clutterScratch.length = 0;
  field.query(x, z, clutterSpacing(s, Math.max(s, field.maxSize)), clutterScratch);
  for (const d of clutterScratch) {
    if (d.size < TUNING.debris.clutterMinSize) continue;
    if (len2(d.x - x, d.z - z) < clutterSpacing(s, d.size)) return false;
  }
  return true;
}

/** A spawn attempt landing in `zone` is kept (`AreaTuning.zoneDensity`; draws from `rng` only for a thinned zone, so other Areas' seeds are unchanged). */
function keepIn(area: AreaTuning, zone: RoomType, rng: Rng): boolean {
  const d = area.zoneDensity?.[zone];
  return d === undefined || rng.next() < d;
}

/**
 * Largest real radius (cm) a Bunny entering at `from` (real cm) reaches from the Debris now in the
 * Run, absorbing smallest first whatever its size, Tier and reach (`reachableBy`) allow, growing as `Run.absorbMass` does
 * (the Bunny's absorb ratio and growth multiplier, the Area's growth). Debris topped up later and
 * Hazard scrap are extra. A Floor Room is stocked to a target of this (`RoomDebris.reach`).
 */
export function roomReach(run: Run, from: number): number {
  const b = run.bunny;
  const unit = b.unit;
  const ratio = debrisAbsorbRatio(b);
  const mult = b.stats.get('growthMultiplier') * b.stats.get('debrisGrowth');
  const areaGrowth = AREAS[run.area].growth;
  const list: Debris[] = [];
  run.debris.forEach((d) => {
    if (!d.anySize) list.push(d);
  });
  list.sort((p, q) => p.size - q.size);
  let r = from / unit;
  for (const d of list) {
    if (d.size > r * ratio) break;
    const lock = d.type.lockedUntilTier;
    if (lock !== undefined && tierForRadius(r * unit).index < lock) continue;
    // Tucked under furniture the Bunny is now too big to roll under (it only gets bigger).
    if (!reachableBy(run.house, d.x, d.z, d.size, r)) continue;
    r = growRadius(r, d.size, d.type.mass, mult, growthFactorAt(r * unit) * areaGrowth);
  }
  return r * unit;
}

export class DebrisSpawner implements System {
  readonly id = 'spawner';
  readonly order = SYSTEM_ORDER.spawner;
  private timer = 0;
  private readonly scratch: Debris[] = [];
  /** Placement index of each fixed placement populated by the last populate. */
  private placed = new Map<Debris, number>();
  /** Indexes of fixed placements absorbed this Run or skipped by the last populate (absorbed before a save). */
  private absorbed = new Set<number>();

  constructor(private readonly rng: Rng) {}

  /** Indexes of the Area's fixed placements that have been absorbed (culled or destroyed ones are not gone). */
  placementsGone(): number[] {
    return [...this.absorbed].sort((a, b) => a - b);
  }

  /** Records `d` as absorbed if it is one of the Area's fixed placements (Run.absorbDebris). */
  noteAbsorbed(d: Debris): void {
    const i = this.placed.get(d);
    if (i !== undefined) this.absorbed.add(i);
  }

  private typeIndex(run: Run, type: DebrisType): number {
    return run.debris.types.indexOf(type);
  }

  /** Initial population. Called once by the Run before the first update. */
  populate(run: Run, skipPlacements?: ReadonlySet<number>): void {
    const { house, debris } = run;
    const types = debris.types;
    const rng = this.rng;

    // Fixed placements (`house.debrisPlacements`), by index; a resumed Run skips the ones already absorbed.
    this.absorbed = new Set(skipPlacements);
    this.placed = new Map();
    house.debrisPlacements.forEach((p, n) => {
      const i = types.findIndex((t) => t.id === p.typeId);
      const d = i >= 0 && !skipPlacements?.has(n) ? debris.spawn(i, p.x, p.z, rng, { rotY: p.rotY }) : null;
      if (d) this.placed.set(d, n);
    });

    // Start cluster: dense small Debris around the spawn (under the couch in the house).
    // A Floor Room swaps in its own Tier band and densities (`run.debrisProfile`).
    const r0 = run.bunny.radius;
    const area = AREAS[run.area];
    const profile = run.debrisProfile;
    const [tierLo, tierHi] = profile.tiers;
    const minStart = run.area === 'house' && !run.floor?.roomIndex ? 0 : r0 * TUNING.spawner.meaningfulRatio;
    const startTypes = types.filter((t) => t.tiers[0] <= tierLo && t.size <= r0 * 1.6 && t.size >= minStart);
    for (let n = 0, tries = 0; n < profile.startCluster && tries < profile.startCluster * 6; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const d = Math.sqrt(rng.next()) * profile.startClusterRadius + r0 * 1.5;
      const x = house.spawn.x + Math.cos(a) * d;
      const z = house.spawn.z + Math.sin(a) * d;
      const room = roomAt(house, x, z);
      if (!room || !keepIn(area, room.type, rng)) continue;
      const t = rng.weighted(startTypes, (tt) => roomWeight(tt, room.type) * (tt.size <= r0 * 0.7 ? 1 : 0.2));
      if (!t || !isFloorFree(house, x, z, t.size) || (t.size >= TUNING.debris.clutterMinSize && !clutterFree(debris, x, z, t.size))) continue;
      debris.spawn(this.typeIndex(run, t), x, z, rng);
      n++;
    }

    // Scatter: Tier band grows with distance from the spawn point.
    const maxDist = len2(house.bounds.maxX - house.bounds.minX, house.bounds.maxZ - house.bounds.minZ);
    for (let n = 0, tries = 0; n < profile.initialScatter && tries < profile.initialScatter * 4; tries++) {
      const x = rng.range(house.bounds.minX, house.bounds.maxX);
      const z = rng.range(house.bounds.minZ, house.bounds.maxZ);
      const room = roomAt(house, x, z);
      if (!room || !keepIn(area, room.type, rng)) continue;
      const dn = len2(x - house.spawn.x, z - house.spawn.z) / maxDist;
      const tier = Math.min(tierHi, Math.max(tierLo, Math.round(tierLo + dn * (tierHi - tierLo + 1) + rng.range(-1, 1))));
      const t = rng.weighted(types, (tt) => (tier >= tt.tiers[0] && tier <= tt.tiers[1] ? roomWeight(tt, room.type) : 0));
      if (!t || !isFloorFree(house, x, z, t.size) || !clutterFree(debris, x, z, t.size)) continue;
      debris.spawn(this.typeIndex(run, t), x, z, rng);
      n++;
    }
  }

  /**
   * A Floor Room's Debris budget (`RoomDebris.reach`), after `populate` and once the Bunny's own
   * spot is cleared: adds Debris until a Bunny entering at `reach.from` (or the Bunny's own size, or
   * with `reach.fromCore` the Room's Core, if smaller) can grow to `reach.to` from the Room's Debris
   * alone (`roomReach`), each time the largest Debris the climb has stalled under, at a free spot in
   * the Room clear of the Bunny.
   */
  stockRoom(run: Run): void {
    const reach = run.debrisProfile.reach;
    if (!reach) return;
    const { house, debris, bunny } = run;
    const rng = this.rng;
    const from = Math.min(reach.from, bunny.realRadius, reach.fromCore ? bunny.coreRealRadius : Infinity);
    const ratio = bunny.stats.get('absorbRatio');
    const j = TUNING.debris.sizeJitter;
    for (let n = 0, tries = 0; n < 400 && tries < 4000; tries++) {
      const r = roomReach(run, from);
      if (r >= reach.to) return;
      // Small enough for a Bunny of `r` even at the top of the size jitter, and not much smaller.
      const cap = (r * ratio) / bunny.unit / (1 + j);
      const x = rng.range(house.bounds.minX, house.bounds.maxX);
      const z = rng.range(house.bounds.minZ, house.bounds.maxZ);
      const room = roomAt(house, x, z);
      if (!room) continue;
      const tier = tierForRadius(r).index;
      const t = rng.weighted(debris.types, (tt) => (tt.size <= cap && tt.size >= cap * 0.4 && !(tt.lockedUntilTier !== undefined && tier < tt.lockedUntilTier) ? roomWeight(tt, room.type) * tt.size ** 3 : 0));
      if (!t || len2(x - bunny.x, z - bunny.z) < bunny.radius + t.size * 2) continue;
      if (!isFloorFree(house, x, z, t.size) || !reachableBy(house, x, z, t.size, r / bunny.unit) || (tries < 2000 && !clutterFree(debris, x, z, t.size))) continue;
      if (debris.spawn(this.typeIndex(run, t), x, z, rng)) n++;
    }
  }

  update(dt: number, run: Run): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = TUNING.spawner.interval;
    this.cull(run);
    // Close to the next Area's boss size: no more Debris here (src/data/hazards.ts, QUIET_SHARE).
    if (areaQuietFor(run.area, run.bunny)) return;
    this.topUp(run);
  }

  /** Weight of spawning `t` for a Bunny of radius r. 0 = never. */
  static spawnWeight(t: DebrisType, r: number, absorbRatio: number, tier: number, room: RoomType): number {
    const s = TUNING.spawner;
    if (tier < t.tiers[0] - 1 || tier > t.tiers[1]) return 0;
    if (t.size < r * s.meaningfulRatio) return 0;
    const rw = roomWeight(t, room);
    if (t.size <= r * absorbRatio) return rw;
    if (t.size <= r * 1.5 && tier >= t.tiers[0]) return rw * s.obstacleShare;
    return 0;
  }

  private topUp(run: Run): void {
    const { bunny, debris, house } = run;
    const s = TUNING.spawner;
    const r = bunny.radius;
    const ratio = bunny.stats.get('absorbRatio');
    const [lo, hi] = run.debrisProfile.tiers;
    const tier = Math.min(hi, Math.max(lo, tierForRadius(bunny.realRadius).index));
    const viewR = viewRadiusFor(r, run.tier);
    const outer = viewR * s.spawnOuter;
    const inner = viewR * s.spawnInner;
    const view = spawnView(run);

    this.scratch.length = 0;
    debris.query(bunny.x, bunny.z, outer, this.scratch);
    let meaningful = 0;
    // Only count Debris the Bunny can actually get to (not stranded under the bed it outgrew).
    for (const d of this.scratch) if (d.size >= r * s.meaningfulRatio && d.size <= r * ratio && reachableBy(house, d.x, d.z, d.size, r)) meaningful++;
    let want = Math.min(s.maxPerPass, s.targetCount - meaningful);
    if (want <= 0) return;

    // Sample the part of the house within `outer` that is off screen. Late in the Run the view
    // covers most of the house, so sample the clipped box rather than a ring (which would mostly
    // land outside the walls) and keep whatever slivers are hidden (usually behind the camera).
    // A map that wraps east–west has no east or west edge.
    const bd = house.bounds;
    const x0 = house.wrapX ? bunny.x - outer : Math.max(bd.minX, bunny.x - outer);
    const x1 = house.wrapX ? bunny.x + outer : Math.min(bd.maxX, bunny.x + outer);
    const z0 = Math.max(bd.minZ, bunny.z - outer);
    const z1 = Math.min(bd.maxZ, bunny.z + outer);
    const types = debris.types;
    for (let tries = 0; want > 0 && tries < s.maxPerPass * s.triesPerSpawn && !debris.full; tries++) {
      const x = this.rng.range(x0, x1);
      const z = this.rng.range(z0, z1);
      const dist = len2(x - bunny.x, z - bunny.z);
      if (dist > outer || dist < inner) continue;
      const room = roomAt(house, x, z);
      if (!room || !keepIn(AREAS[run.area], room.type, this.rng)) continue;
      const t = this.rng.weighted(types, (tt) => DebrisSpawner.spawnWeight(tt, r, ratio, tier, room.type));
      if (!t || floorPointVisible(x - bunny.x, z - bunny.z, view, t.size * 1.2) || !isFloorFree(house, x, z, t.size) || !reachableBy(house, x, z, t.size, r) || !clutterFree(debris, x, z, t.size)) continue;
      debris.spawn(this.typeIndex(run, t), x, z, this.rng);
      want--;
    }
  }

  private cull(run: Run): void {
    const { bunny, debris } = run;
    const s = TUNING.spawner;
    const r = bunny.radius;
    const viewR = viewRadiusFor(r, run.tier);
    const minSize = r * (debris.full ? s.meaningfulRatio : s.cullRatio);
    const victims: Debris[] = [];
    debris.forEach((d) => {
      if (victims.length >= s.maxCullPerPass) return;
      if (!d.tuft && d.size < minSize && len2(d.x - bunny.x, d.z - bunny.z) > viewR) victims.push(d); // Tufts expire on their own
    });
    for (const d of victims) debris.remove(d);
  }
}
