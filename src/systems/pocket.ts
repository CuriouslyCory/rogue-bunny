/**
 * The squeeze rule for pockets (a game rule, on a Floor only). A Bunny that grows inside a pocket
 * of furniture, or is thrown into one, can end up too big for the gap it came in by. So the Bunny
 * collides with walls and furniture at `bunny.staticRadius` (see collision.ts), normally its real
 * radius:
 *   - Each time the real radius has changed by TUNING.pocket.stepCm, and when a knock or throw
 *     ends (a Dash, or a knockback impulse above `flungSpeed` radii per second), it checks whether
 *     the Bunny at its real radius reaches the Room's main floor: the largest connected stretch of
 *     floor it can pass (`mainFloor` for a disc of r × `passShare`, the gap squeeze's reach; furniture
 *     it fits under at r is floor).
 *   - If growth cut that connection, `bunny.pocketRadius` holds the last radius that was connected
 *     (a throw at the current size tries 90 %, 81 % … of it, down to `minShare`), and it stops
 *     growing while cut off. The Bunny moves at `speed` × its speed meanwhile (the `pocket:squeeze`
 *     modifier) and BunnyView draws it squashed.
 *   - While cut off it checks again every `recheck` s, and restores the real radius as soon as the
 *     full-size Bunny reaches the main floor. A size that fits on no floor at all never reaches it.
 *   - The held radius is saved with the Run (`RunSnapshot.bunny.pocketRadius`) and held again on resume.
 * Mass, absorbing, Hazard contact, Debris, the Doors and their fit windows keep the real radius.
 *
 * Debris can close a pocket too (a waste bin across the corner between two counters), and growth
 * does not get a Bunny out of that: Debris it can neither absorb nor push stays put. So while the
 * Bunny presses into such Debris (the collision System sets `bunny.debrisBlocked`), at most every
 * `recheck` s, it checks the same grid again with that Debris as an obstacle: Debris above the
 * push ratio (`debrisTooBigToPush`) blocks the cells a Bunny's centre cannot reach past it. If the
 * Bunny then reaches no more than half the main floor's open cells, it is cut off:
 * `bunny.shoveDebris` lets it shove any Debris it presses into, whatever its size (`pushDebris`,
 * still never into furniture), until a recheck every `recheck` s finds it connected again.
 * A Bunny held in a furniture pocket (above) does not shove. Shoving rather than absorbing keeps
 * the Bunny's growth unchanged: it gets out, it does not gain a big meal for being stuck.
 *
 * The checks are grid floods (`floorGrid`), so they run only on those triggers, never every tick.
 */
import { TIMED_PRIORITY } from '../entities/stats';
import { TUNING } from '../data/tuning';
import type { Run } from '../game/run';
import { SYSTEM_ORDER, type System } from '../game/system';
import type { HouseLayout } from '../world/types';
import { canonicalX } from '../world/wrap';
import { canAbsorbDebris } from './absorb';
import { debrisTooBigToPush } from './collision';
import { floorGrid, type FloorGrid } from './spawner';

export const POCKET_SOURCE = 'pocket:squeeze';

export class PocketSystem implements System {
  readonly id = 'pocket';
  readonly order = SYSTEM_ORDER.pocket;
  private layout: HouseLayout | null = null;
  /** Real radius (world units) at the last check; -1 forces one. */
  private checkedAt = -1;
  /** The last radius that reached the main floor. */
  private connected = 0;
  private recheckIn = 0;
  private flung = false;
  private slowed = false;
  /** Seconds until the Debris check may run again. */
  private debrisCheckIn = 0;
  /** The last two grids, by layout and size (a recheck while cut off reuses them). */
  private readonly cache: Array<{ layout: HouseLayout; size: number; under: number; grid: FloorGrid | null }> = [];
  /** Per-cell marks for the Debris check (1: blocked by Debris, 2: reached). */
  private marks = new Uint8Array(0);
  private readonly queue: number[] = [];

  update(dt: number, run: Run): void {
    const b = run.bunny;
    if (!run.floor) {
      this.layout = null;
      this.release(run);
      b.shoveDebris = b.debrisBlocked = false;
      return;
    }
    if (run.house !== this.layout) {
      // A new Room (the Bunny was teleported to its entry spot, which lets go of any held radius):
      // start over. A held radius already set here came with a resumed Run (`Run.restore`): keep it.
      this.layout = run.house;
      this.cache.length = 0;
      this.checkedAt = -1;
      this.connected = 0;
      this.debrisCheckIn = 0;
      b.shoveDebris = false;
      const held = b.pocketRadius;
      this.release(run);
      if (held !== null && held < b.radius) this.hold(run, held);
    }
    this.debrisTrap(dt, run);
    const r = b.radius;
    const p = TUNING.pocket;
    // Shrunk back to (or below) the held radius: nothing is held any more.
    if (b.pocketRadius !== null && r <= b.pocketRadius) this.release(run);
    const flung = b.dashTime > 0 || Math.hypot(b.impulseX, b.impulseZ) > r * p.flungSpeed;
    const landed = this.flung && !flung;
    this.flung = flung;
    if (b.pocketRadius === null) {
      const step = p.stepCm / b.unit;
      if (this.checkedAt >= 0 && Math.abs(r - this.checkedAt) < step && !landed) return;
      this.checkedAt = r;
      if (this.reaches(run, r)) {
        this.connected = r;
        return;
      }
      // Growth cut it off: hold the last radius that was connected.
      if (!landed && this.connected > 0 && this.connected < r) {
        this.hold(run, this.connected);
        return;
      }
      // A throw (or a resumed Run) left it cut off at this size: the largest smaller radius that is connected.
      for (let rc = r * 0.9; rc >= r * p.minShare; rc *= 0.9) {
        if (this.reaches(run, rc)) {
          this.hold(run, rc);
          return;
        }
      }
      return;
    }
    this.recheckIn -= dt;
    if (this.recheckIn > 0) return;
    this.recheckIn = p.recheck;
    if (this.reaches(run, r)) {
      this.release(run);
      this.checkedAt = this.connected = r;
    }
  }

  /** A Bunny of radius `radius` at its position reaches the main floor (true when there is no grid to check). */
  private reaches(run: Run, radius: number): boolean {
    const size = radius * TUNING.pocket.passShare;
    const grid = this.gridFor(run.house, size, radius);
    // The grid is too fine for so small a Bunny: no pocket can hold it for long.
    if (!grid) return true;
    let hit = false;
    if (grid.best >= 0) {
      grid.cellsNear(run.bunny.x, run.bunny.z, size, (k) => {
        if (grid.comp[k] === grid.best) hit = true;
      });
    }
    return hit;
  }

  /**
   * The Debris side of the rule: while the Bunny presses into Debris it cannot absorb or push (at
   * most every `recheck` s), and every `recheck` s while it may shove, sets `bunny.shoveDebris` to
   * whether such Debris cuts it off from the main floor.
   */
  private debrisTrap(dt: number, run: Run): void {
    const b = run.bunny;
    const pressed = b.debrisBlocked;
    b.debrisBlocked = false;
    // A held radius (furniture cut it off) takes over at once: no shoving alongside it.
    if (b.pocketRadius !== null) b.shoveDebris = false;
    this.debrisCheckIn -= dt;
    if (this.debrisCheckIn > 0 || !(pressed || b.shoveDebris)) return;
    this.debrisCheckIn = TUNING.pocket.recheck;
    b.shoveDebris = b.pocketRadius === null && !this.reachesPastDebris(run, b.radius);
  }

  /**
   * A Bunny of radius `radius` at its position reaches more than half the main floor's cells that
   * Debris too big to absorb or push leaves open (true when the furniture alone cut it off, or there is no grid).
   */
  private reachesPastDebris(run: Run, radius: number): boolean {
    const b = run.bunny;
    const size = radius * TUNING.pocket.passShare;
    const grid = this.gridFor(run.house, size, radius);
    if (!grid || grid.best < 0) return true;
    const { comp, best, cols, rows, cell, minX, minZ } = grid;
    const n = cols * rows;
    if (this.marks.length < n) this.marks = new Uint8Array(n);
    const marks = this.marks;
    marks.fill(0, 0, n);
    // Main-floor cells the Bunny's centre cannot reach past blocking Debris (its full radius against the Debris' collision disc).
    let blocked = 0;
    run.debris.forEach((d) => {
      if (canAbsorbDebris(b, d) || !debrisTooBigToPush(b, d)) return;
      const reach = d.size * 0.85 + radius;
      const dx = canonicalX(run.house, d.x);
      grid.cellsNear(dx, d.z, reach, (k) => {
        if (comp[k] !== best || marks[k]) return;
        const i = k % cols;
        const cx = minX + (i + 0.5) * cell - dx;
        const cz = minZ + ((k - i) / cols + 0.5) * cell - d.z;
        if (cx * cx + cz * cz < reach * reach) {
          marks[k] = 1;
          blocked++;
        }
      });
    });
    if (!blocked) return true;
    // Flood from the cells the Bunny stands on; reaching over half the open main floor is connected.
    // A Bunny pressed into Debris stands inside that Debris' blocked disc, so its own main-floor cells
    // seed the flood even when marked: none on the main floor at all means furniture cut it off (the held radius's case).
    const queue = this.queue;
    queue.length = 0;
    grid.cellsNear(b.x, b.z, size, (k) => {
      if (comp[k] === best && marks[k] !== 2) {
        if (marks[k] === 1) blocked--;
        marks[k] = 2;
        queue.push(k);
      }
    });
    if (!queue.length) return true;
    const half = (grid.bestSize - blocked) / 2;
    let reached = 0;
    while (queue.length) {
      const c = queue.pop()!;
      if (++reached > half) return true;
      const i = c % cols;
      const j = (c - i) / cols;
      if (i + 1 < cols) this.visit(grid, c + 1);
      if (i > 0) this.visit(grid, c - 1);
      if (j + 1 < rows) this.visit(grid, c + cols);
      if (j > 0) this.visit(grid, c - cols);
    }
    return false;
  }

  private visit(grid: FloorGrid, k: number): void {
    if (grid.comp[k] !== grid.best || this.marks[k]) return;
    this.marks[k] = 2;
    this.queue.push(k);
  }

  private gridFor(layout: HouseLayout, size: number, under: number): FloorGrid | null {
    const hit = this.cache.find((c) => c.layout === layout && c.size === size && c.under === under);
    if (hit) return hit.grid;
    const grid = floorGrid(layout, size, under);
    this.cache.unshift({ layout, size, under, grid });
    this.cache.length = Math.min(this.cache.length, 2);
    return grid;
  }

  private hold(run: Run, radius: number): void {
    const b = run.bunny;
    b.pocketRadius = radius;
    b.shoveDebris = false;
    this.recheckIn = TUNING.pocket.recheck;
    if (!this.slowed) {
      b.stats.add({ stat: 'speed', op: 'mul', value: TUNING.pocket.speed, source: POCKET_SOURCE, priority: TIMED_PRIORITY });
      this.slowed = true;
    }
  }

  private release(run: Run): void {
    run.bunny.pocketRadius = null;
    if (this.slowed) {
      run.bunny.stats.removeSource(POCKET_SOURCE);
      this.slowed = false;
    }
  }
}
