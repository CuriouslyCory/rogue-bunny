/**
 * Mass shedding: a Hazard knocks volume off the Bunny, and that volume lands back on the floor as
 * Tufts (`Tufts`) that give it all back if the Bunny collects every one in time. The Debris
 * helpers here also scatter a Broken Hazard's scrap, boss parts and Tumble's Shedding.
 */
import type { Rng } from '../core/rng';
import type { DebrisType } from '../data/debris';
import type { Debris } from '../entities/debris';
import { TUFTS } from '../data/massHealth';
import { TUNING } from '../data/tuning';
import type { Run } from '../game/run';
import { SYSTEM_ORDER, type System } from '../game/system';
import type { AreaId } from '../world/types';
import { isFloorFree } from '../systems/spawner';

export const SHED_PIECES = 10;

export interface ShedPlan {
  /** Volume removed from the Bunny (r³ units). */
  volume: number;
  /** Radius after shedding. */
  newRadius: number;
  pieces: number;
  /** Debris size per piece (cm). */
  pieceSize: number;
}

/**
 * Pure: how much to shed and how to split it so that re-absorbing every piece
 * (growthFactor × mass × size³ each) gives back about the shed volume.
 */
export function planShed(radius: number, fraction: number, absorbRatio: number, growthFactor = TUNING.growthFactor, pieceMass = 1, pieces = SHED_PIECES): ShedPlan {
  const volume = Math.max(0, fraction) * radius ** 3;
  const newRadius = Math.max(TUNING.minRadius, Math.cbrt(radius ** 3 - volume));
  if (volume <= 0 || pieces <= 0) return { volume: 0, newRadius: radius, pieces: 0, pieceSize: 0 };
  let size = Math.cbrt(volume / (growthFactor * pieceMass * pieces));
  // Every piece must be absorbable again at the reduced radius.
  const maxSize = newRadius * absorbRatio * 0.9;
  let n = pieces;
  if (size > maxSize) {
    size = maxSize;
    n = Math.min(40, Math.ceil(volume / (growthFactor * pieceMass * size ** 3)));
  }
  return { volume, newRadius, pieces: n, pieceSize: size };
}

/**
 * Debris type whose catalogue size is closest to `size`, preferring types valid at this Tier. Types
 * the spawner never makes (no room weights: the Ice Sheet's calved icebergs) are left out. With
 * `area`, only that Area's types count (the Galaxy and the Universe share a size ladder), unless it has none.
 */
export function pickShedType(types: readonly DebrisType[], size: number, tier: number, area?: AreaId): DebrisType | undefined {
  if (area && types.some((t) => (t.area ?? 'house') === area)) types = types.filter((t) => (t.area ?? 'house') === area);
  let best: DebrisType | undefined;
  let bestScore = Infinity;
  for (const t of types) {
    if (!Object.values(t.rooms).some((w) => (w ?? 0) > 0)) continue;
    const tierPenalty = tier >= t.tiers[0] - 1 && tier <= t.tiers[1] + 1 ? 0 : 2;
    const score = Math.abs(Math.log(t.size / size)) + tierPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

/** Scatters `count` Debris of about `size` in a ring [inner, outer] around (x, z). Returns how many landed. */
export function scatterDebris(run: Run, rng: Rng, x: number, z: number, count: number, size: number, inner: number, outer: number, type = pickShedType(run.debris.types, size, run.tier, run.area)): number {
  return scatterDebrisPieces(run, rng, x, z, count, size, inner, outer, type).length;
}

/** scatterDebris, returning the Debris that landed (Recharge Snack tags Discharge scrap); `anySize`: absorbable at any size (a Broken Hazard's scrap). */
export function scatterDebrisPieces(
  run: Run,
  rng: Rng,
  x: number,
  z: number,
  count: number,
  size: number,
  inner: number,
  outer: number,
  type = pickShedType(run.debris.types, size, run.tier, run.area),
  anySize = false,
): Debris[] {
  const placed: Debris[] = [];
  if (!type || count <= 0 || size <= 0) return placed;
  const index = run.debris.types.indexOf(type);
  for (let tries = 0; placed.length < count && tries < count * 8; tries++) {
    const a = rng.range(0, Math.PI * 2);
    const d = rng.range(inner, outer);
    const px = x + Math.cos(a) * d;
    const pz = z + Math.sin(a) * d;
    const s = size * rng.range(0.85, 1.1);
    if (!isFloorFree(run.house, px, pz, s)) continue;
    const piece = run.debris.spawn(index, px, pz, rng, { size: s, anySize });
    if (piece) placed.push(piece);
  }
  return placed;
}

/**
 * Drops `volume` (r³, world units) of the Bunny's own mass as `count` pieces in a ring [inner,
 * outer] round (x, z) that give back exactly that volume when absorbed, at any size, and never
 * expire (Lint's Decoy remains). They use the Tuft mechanism (`Debris.tuft`, no growth factor or
 * multiplier) but the Tufts System does not time them out. `type` defaults to the shed type closest
 * in size. One piece at (x, z) if none found free floor. Returns the pieces placed.
 */
export function dropVolume(run: Run, rng: Rng, volume: number, x: number, z: number, count: number, inner: number, outer: number, type?: DebrisType): Debris[] {
  const placed: Debris[] = [];
  if (volume <= 0 || count <= 0) return placed;
  const size = Math.cbrt(volume / count);
  const t = type ?? pickShedType(run.debris.types, size, run.tier, run.area);
  if (!t) return placed;
  const index = run.debris.types.indexOf(t);
  for (let tries = 0; placed.length < count && tries < count * 8; tries++) {
    const a = rng.range(0, Math.PI * 2);
    const d = rng.range(inner, outer);
    const px = x + Math.cos(a) * d;
    const pz = z + Math.sin(a) * d;
    if (!isFloorFree(run.house, px, pz, size)) continue;
    const piece = run.debris.spawn(index, px, pz, rng, { size, tuft: { volume: 0, expires: Infinity } });
    if (piece) placed.push(piece);
  }
  if (placed.length === 0) {
    const piece = run.debris.spawn(index, x, z, rng, { size: Math.cbrt(volume), tuft: { volume: 0, expires: Infinity } });
    if (piece) placed.push(piece);
  }
  for (const p of placed) p.tuft!.volume = volume / placed.length;
  return placed;
}

export const TUFTS_SYSTEM_ID = 'tufts';

/**
 * Tufts (docs/design.md, "Mass is health"): the mass a hit sheds lands round the Bunny as Tufts,
 * Debris the Bunny can absorb at any size (`anySize`, so during the i-frames after the hit too) for
 * TUFTS.seconds. Absorbing one gives back exactly its share of the shed volume (`Run.absorbDebris`
 * adds `tuft.volume`, with no growth factor or growth multiplier), so collecting every Tuft puts the
 * Bunny back where it was. This System removes them when their time is up.
 */
export class Tufts implements System {
  readonly id = TUFTS_SYSTEM_ID;
  readonly order = SYSTEM_ORDER.tufts;
  /** Tufts on the floor (pruned as they are absorbed, expire, or a Room or Area change clears the Debris). */
  readonly live: Debris[] = [];

  /**
   * Scatters `volume` (r³, world units) the Bunny has already lost as Tufts round (x, z), in a ring
   * of TUFTS.ringInner–ringOuter Bunny radii, and emits bunnyShed. The volume is split evenly over
   * the pieces that found free floor (one piece at (x, z) if none did). Returns how many landed.
   */
  scatter(run: Run, rng: Rng, volume: number, x: number, z: number, source: string): number {
    const b = run.bunny;
    if (volume <= 0 || b.radius <= 0) return 0;
    const count = TUFTS.pieces;
    const size = Math.cbrt(volume / count);
    const type = pickShedType(run.debris.types, size, run.tier, run.area);
    if (!type) return 0;
    const expires = run.time + TUFTS.seconds;
    const index = run.debris.types.indexOf(type);
    const placed: Debris[] = [];
    for (let tries = 0; placed.length < count && tries < count * 8; tries++) {
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(b.radius * TUFTS.ringInner, b.radius * TUFTS.ringOuter);
      const px = x + Math.cos(a) * d;
      const pz = z + Math.sin(a) * d;
      if (!isFloorFree(run.house, px, pz, size)) continue;
      // A Tuft spawns even in a full field (`DebrisField.spawn`), so the shed mass is never lost.
      const piece = run.debris.spawn(index, px, pz, rng, { size, tuft: { volume: 0, expires } });
      if (piece) placed.push(piece);
    }
    if (placed.length === 0) {
      const piece = run.debris.spawn(index, x, z, rng, { size: Math.cbrt(volume), tuft: { volume: 0, expires } });
      if (piece) placed.push(piece);
    }
    for (const p of placed) {
      p.tuft!.volume = volume / placed.length;
      this.live.push(p);
    }
    run.events.emit('bunnyShed', { volume, pieces: placed.length, source, radius: b.radius });
    return placed.length;
  }

  update(_dt: number, run: Run): void {
    const live = this.live;
    let n = 0;
    for (const d of live) {
      if (!d.alive) continue;
      if (run.time >= d.tuft!.expires) run.debris.remove(d);
      else live[n++] = d;
    }
    live.length = n;
  }
}

/**
 * Sheds `fraction` of the Bunny's volume as Tufts round it (`run.tufts.scatter`) without a hit (no
 * i-frames, filters or Core: the Mop's burning trail). `volume` is what it actually lost.
 */
export function shedMass(run: Run, rng: Rng, fraction: number, source: string): ShedPlan {
  const b = run.bunny;
  const plan = planShed(b.radius, fraction, b.stats.get('absorbRatio'));
  if (plan.volume <= 0) return plan;
  const before = b.radius ** 3;
  b.addVolume(-plan.volume);
  const volume = before - b.radius ** 3;
  const pieces = run.tufts.scatter(run, rng, volume, b.x, b.z, source);
  return { volume, newRadius: b.radius, pieces, pieceSize: pieces > 0 ? Math.cbrt(volume / pieces) : 0 };
}
