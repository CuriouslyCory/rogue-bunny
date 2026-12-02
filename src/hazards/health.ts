/**
 * Hazard health and Dash damage (docs/design.md, "Health and damage"), plus what a hit takes off
 * the Bunny. The pure helpers here are what the rules, the HUD (hit pips, the "too small" mark)
 * and the sim share:
 *
 *   hazardMaxHealth(size, toughness)          health = mass × toughness (mass = size³)
 *   dashHit(radius, size, toughness, mult?)   what a Dash into the weak point deals, or `tooSmall`
 *   hitShare(hazardSize, radius, weight?)     share of the Bunny's volume a hit sheds (4–40 %)
 *   coreRadius(realRadius, unit?)             a Core of CORE.share × a radius: a hit below it ends the Run
 *   roomCore(entryMin, arrival, unit?)        a Room's Core, set on entry (`Run.enterRoom`)
 *   dashReachRadius(size, toughness)          the smallest radius whose Dash hurts a Hazard
 *
 * `HazardHealth` is a Hazard's health state (damage taken, the last Dash that landed). Hazards
 * that carry one are Broken, not outgrown: the HazardManager never absorbs them by size (bosses
 * excepted, `absorbable`), resolves a Dash into the weak point through `dashHit`, and breaks them
 * when their health runs out (`HazardManager.breakHazard`: scrap via `dropScrap`).
 */
import type { Rng } from '../core/rng';
import { clamp } from '../core/math';
import { AREAS } from '../data/areas';
import { CORE, HAZARD_HEALTH, HIT } from '../data/massHealth';
import { TUNING } from '../data/tuning';
import type { Debris } from '../entities/debris';
import type { Run } from '../game/run';
import { growthFactorAt } from '../systems/absorb';
import { pickShedType, scatterDebrisPieces } from './shed';

/** A Hazard's health at full: its mass (size³) × toughness. */
export function hazardMaxHealth(size: number, toughness: number): number {
  return size ** 3 * toughness;
}

/** What one Dash into a weak point does. */
export interface DashHit {
  /** Health it takes off (0 when too small). */
  damage: number;
  /** The Dash would need more than HAZARD_HEALTH.maxHits hits to break the Hazard at full health: it bounces off. */
  tooSmall: boolean;
}

/**
 * Pure: a Dash by a Bunny of `radius` into the weak point of a Hazard of `size` and `toughness`
 * (same units). It deals the Bunny's mass (radius³) × `multiplier`, unless it would need more than
 * HAZARD_HEALTH.maxHits hits to break the Hazard from full health (then nothing).
 */
export function dashHit(radius: number, size: number, toughness: number, multiplier = 1): DashHit {
  const damage = radius ** 3 * multiplier;
  const max = hazardMaxHealth(size, toughness);
  if (damage <= 0 || max / damage > HAZARD_HEALTH.maxHits) return { damage: 0, tooSmall: true };
  return { damage, tooSmall: false };
}

/**
 * Pure: the share of the Bunny's volume a hit from a Hazard of `hazardSize` sheds: HIT.share at
 * equal size, scaled by hazardSize / radius and the attack's `weight` (the inherited heart damage),
 * clamped to [HIT.minShare, HIT.maxShare].
 */
export function hitShare(hazardSize: number, radius: number, weight = 1): number {
  if (weight <= 0) return 0;
  const ratio = radius > 0 ? hazardSize / radius : Infinity;
  return clamp(HIT.share * ratio * weight, HIT.minShare, HIT.maxShare);
}

/**
 * Pure: the Core (real cm) for `realRadius`: CORE.share × it, but never below the smallest radius
 * the Bunny can shrink to (TUNING.minRadius world units of `unit` cm), so a hit never stops at that
 * floor without ending the Run. The start Room's Core is this of the starting radius.
 */
export function coreRadius(realRadius: number, unit = 1): number {
  return Math.max(CORE.share * realRadius, TUNING.minRadius * unit);
}

/**
 * Pure: a Room's Core (real cm), set when the Bunny enters it and fixed until it enters the next:
 * `coreRadius` of the minimum of the Door it came in by (`entryMin`), or of its radius on arrival
 * (after any surplus was compacted) if that is smaller, so entering a Room never kills.
 */
export function roomCore(entryMin: number, arrivalRealRadius: number, unit = 1): number {
  return coreRadius(Math.min(entryMin, arrivalRealRadius), unit);
}

/**
 * Pure: the smallest radius (same units as `size`) whose Dash hurts a fresh Hazard of `size` and
 * `toughness` (`dashHit` not `tooSmall`): size × (toughness / HAZARD_HEALTH.maxHits)^⅓.
 */
export function dashReachRadius(size: number, toughness: number): number {
  return size * Math.cbrt(toughness / HAZARD_HEALTH.maxHits);
}

/** Hit resistance from the inherited `maxHealth` stat (see HIT.baseHearts): multiplies the share. */
export function hitResistance(maxHealth: number): number {
  return (HIT.baseHearts / Math.max(1, maxHealth)) ** HIT.resistanceExponent;
}

export interface HazardHealthOptions {
  /** Health = size³ × toughness (HAZARD_HEALTH.toughness). */
  toughness: number;
  /** Still absorbed on contact once the Bunny reaches its absorb size (bosses: the outgrow path). */
  absorbable?: boolean;
  /** Scrap pieces when Broken (HAZARD_HEALTH.scrapPieces). */
  scrapPieces: number;
}

/** A Hazard's health: damage sticks (no healing). */
export class HazardHealth {
  /** Health at full. */
  readonly max: number;
  /** Damage taken so far. */
  damage = 0;
  /** `bunny.dashCount` of the last Dash that landed or bounced, so one Dash hits once. */
  lastDash = -1;

  constructor(
    /** Size (radius, world units) the health was set from. */
    readonly size: number,
    readonly opts: HazardHealthOptions,
  ) {
    this.max = hazardMaxHealth(size, opts.toughness);
  }

  get toughness(): number {
    return this.opts.toughness;
  }

  get left(): number {
    return Math.max(0, this.max - this.damage);
  }

  /** 0..1 of health left. */
  get fraction(): number {
    return this.max > 0 ? this.left / this.max : 0;
  }

  get broken(): boolean {
    return this.damage >= this.max;
  }
}

/**
 * Scatters a Broken Hazard's scrap round (x, z): HAZARD_HEALTH.scrapShare of its mass (size³) in
 * `pieces` Debris that can be absorbed at any size (`anySize`), sized so that absorbing all of them
 * gives the Bunny about that volume. Returns the pieces that landed.
 */
export function dropScrap(run: Run, rng: Rng, x: number, z: number, size: number, pieces: number): Debris[] {
  const volume = HAZARD_HEALTH.scrapShare * size ** 3;
  if (volume <= 0 || pieces <= 0) return [];
  const gf = growthFactorAt(run.bunny.realRadius) * AREAS[run.area].growth;
  const approx = Math.cbrt(volume / (gf * pieces));
  const type = pickShedType(run.debris.types, approx, run.tier, run.area);
  if (!type) return [];
  const pieceSize = Math.cbrt(volume / (gf * type.mass * pieces));
  return scatterDebrisPieces(run, rng, x, z, pieces, pieceSize, size * 0.6, size * 2.5, type, true);
}
