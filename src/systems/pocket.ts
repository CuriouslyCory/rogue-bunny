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
 * The check is a grid flood (`mainFloor`), so it runs only on those triggers, never every tick.
 */
import { TIMED_PRIORITY } from '../entities/stats';
import { TUNING } from '../data/tuning';
import type { Run } from '../game/run';
import { SYSTEM_ORDER, type System } from '../game/system';
import type { HouseLayout } from '../world/types';
import { mainFloor } from './spawner';

export const POCKET_SOURCE = 'pocket:squeeze';

type FloorTest = ReturnType<typeof mainFloor>;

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
  /** The last two grids, by layout and size (a recheck while cut off reuses them). */
  private readonly cache: Array<{ layout: HouseLayout; size: number; under: number; test: FloorTest }> = [];

  update(dt: number, run: Run): void {
    const b = run.bunny;
    if (!run.floor) {
      this.layout = null;
      this.release(run);
      return;
    }
    if (run.house !== this.layout) {
      // A new Room (the Bunny was teleported to its entry spot, which lets go of any held radius):
      // start over. A held radius already set here came with a resumed Run (`Run.restore`): keep it.
      this.layout = run.house;
      this.cache.length = 0;
      this.checkedAt = -1;
      this.connected = 0;
      const held = b.pocketRadius;
      this.release(run);
      if (held !== null && held < b.radius) this.hold(run, held);
    }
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
    const test = this.floorFor(run.house, size, radius);
    // The grid is too fine for so small a Bunny: no pocket can hold it for long.
    if (!test) return true;
    return test(run.bunny.x, run.bunny.z, size);
  }

  private floorFor(layout: HouseLayout, size: number, under: number): FloorTest {
    const hit = this.cache.find((c) => c.layout === layout && c.size === size && c.under === under);
    if (hit) return hit.test;
    const test = mainFloor(layout, size, under);
    this.cache.unshift({ layout, size, under, test });
    this.cache.length = Math.min(this.cache.length, 2);
    return test;
  }

  private hold(run: Run, radius: number): void {
    const b = run.bunny;
    b.pocketRadius = radius;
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
