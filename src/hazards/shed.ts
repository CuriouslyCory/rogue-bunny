/**
 * Mass shedding: a Hazard knocks volume off the Bunny, and that volume lands back on the
 * floor as absorbable Debris that can be re-absorbed (roughly all of it, if you collect
 * every piece). Also used to scatter boss parts when a boss takes a hit.
 */
import type { Rng } from '../core/rng';
import type { DebrisType } from '../data/debris';
import type { Debris } from '../entities/debris';
import { TUNING } from '../data/tuning';
import type { Run } from '../game/run';
import type { AreaId } from '../world/types';
import { isFloorFree } from '../systems/spawner';
import { growthFactorAt } from '../systems/absorb';
import { AREAS } from '../data/areas';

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
 * Scatters `volume` (r³ units) the Bunny already lost (a hit, `bunnyDamaged`) as Debris round
 * (x, z), sized so that re-absorbing every piece gives about that volume back, and emits bunnyShed.
 * The exception is a growth multiplier (Glue Dab, Feast, Glutton): the pieces are ordinary Debris,
 * so re-absorbing them while one is active returns that much more (slice 5's Tufts replace this).
 * Returns how many pieces landed.
 */
export function scatterShedVolume(run: Run, rng: Rng, volume: number, x: number, z: number, source: string): number {
  const b = run.bunny;
  if (volume <= 0 || b.radius <= 0) return 0;
  const before = Math.cbrt(b.radius ** 3 + volume);
  const fraction = volume / before ** 3;
  const ratio = b.stats.get('absorbRatio');
  const approx = planShed(before, fraction, ratio);
  const type = pickShedType(run.debris.types, approx.pieceSize, run.tier, run.area);
  const plan = planShed(before, fraction, ratio, growthFactorAt(b.realRadius) * AREAS[run.area].growth, type?.mass ?? 1);
  const pieces = scatterDebris(run, rng, x, z, plan.pieces, plan.pieceSize, b.radius * 2.5, b.radius * 6, type);
  run.events.emit('bunnyShed', { volume, pieces, source, radius: b.radius });
  return pieces;
}

/** Sheds `fraction` of the Bunny's volume onto the floor around it and emits bunnyShed. */
export function shedMass(run: Run, rng: Rng, fraction: number, source: string): ShedPlan {
  const b = run.bunny;
  const ratio = b.stats.get('absorbRatio');
  const approx = planShed(b.radius, fraction, ratio);
  if (approx.volume <= 0) return approx;
  const type = pickShedType(run.debris.types, approx.pieceSize, run.tier, run.area);
  const plan = planShed(b.radius, fraction, ratio, growthFactorAt(b.realRadius), type?.mass ?? 1);
  const x = b.x;
  const z = b.z;
  b.addVolume(-plan.volume);
  const pieces = scatterDebris(run, rng, x, z, plan.pieces, plan.pieceSize, b.radius * 2.5, b.radius * 6, type);
  run.events.emit('bunnyShed', { volume: plan.volume, pieces, source, radius: b.radius });
  return plan;
}
