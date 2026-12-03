/**
 * Hazard health and Dash damage (docs/design.md, "Health and damage"), plus what a hit takes off
 * the Bunny. The pure helpers here are what the rules, the HUD (hit pips, the "too small" mark)
 * and the sim share:
 *
 *   hazardMaxHealth(size, toughness)          health = mass × toughness (mass = size³; `size` is the
 *                                             Hazard's mass size, its size × bulk^⅓: `massSize`)
 *   massSize(size, bulk?)                     the radius of a ball with a Hazard's mass
 *   dashHit(radius, size, toughness, maxHits, mult?)
 *                                             what a Dash into the weak point deals, or `tooSmall`
 *   hitShare(hazardSize, radius, weight?)     share of the Bunny's volume a hit sheds (4–40 %)
 *   coreRadius(realRadius, unit?)             a Core of CORE.share × a radius: a hit below it ends the Run
 *   roomCore(entryMin, arrival, unit?)        a Room's Core, set on entry (`Run.enterRoom`)
 *   dashReachRadius(size, toughness, maxHits) the smallest radius whose Dash hurts a Hazard
 *   dashesToBreak(radius, size, toughness, maxHits, damageTaken?, mult?)
 *                                             Dashes left to break it (hit pips), or null ("too small")
 *   onWeakPoint(hx, hz, yaw, arcs, x, z, widen?)
 *                                             is (x, z) on a Hazard's weak point (its arcs, widened by Thumbtack)
 *   widenArcs(arcs, widen)                    the arcs `widen` radians wider at each edge (none stays none)
 *   dangerArcs(arcs)                          the rest of its body (the dangerous side)
 *
 * `HazardHealth` is a Hazard's health state (damage taken, the last Dash that landed). Hazards
 * that carry one are Broken, not outgrown: the HazardManager never absorbs them by size (bosses
 * excepted, `absorbable`), resolves a Dash into the weak point through `dashHit`, and breaks them
 * when their health runs out (`HazardManager.breakHazard`: scrap via `dropScrap`).
 */
import type { Rng } from '../core/rng';
import { clamp } from '../core/math';
import { AREAS } from '../data/areas';
import { CORE, HAZARD_HEALTH, HIT, type WeakArc } from '../data/massHealth';
import { TUNING } from '../data/tuning';
import type { Debris } from '../entities/debris';
import type { Run } from '../game/run';
import { growthFactorAt } from '../systems/absorb';
import { pickShedType, scatterDebrisPieces } from './shed';

/** A Hazard's health at full: its mass (size³, `size` its mass size: `massSize`) × toughness. */
export function hazardMaxHealth(size: number, toughness: number): number {
  return size ** 3 * toughness;
}

/**
 * Pure: the radius of a ball with the mass of a Hazard of `size` and `bulk` (HealthTuning.bulk:
 * its mass as a share of a ball of its size), size × bulk^⅓. A flat Roomba (17 cm, bulk about
 * 0.44) has the mass of a ball about 13 cm in radius.
 */
export function massSize(size: number, bulk = 1): number {
  return size * Math.cbrt(bulk);
}

/** What one Dash into a weak point does. */
export interface DashHit {
  /** Health it takes off (0 when too small). */
  damage: number;
  /** The Dash would need more than `maxHits` hits (HAZARD_HEALTH.maxHits) to break the Hazard at full health: it bounces off. */
  tooSmall: boolean;
}

/**
 * Pure: a Dash by a Bunny of `radius` into the weak point of a Hazard of mass size `size` and
 * `toughness` (same units). It deals the Bunny's mass (radius³) × `multiplier`, unless it would need
 * more than `maxHits` (HAZARD_HEALTH.maxHits for its rank) hits to break the Hazard from full health
 * (then nothing).
 */
export function dashHit(radius: number, size: number, toughness: number, maxHits: number, multiplier = 1): DashHit {
  const damage = radius ** 3 * multiplier;
  const max = hazardMaxHealth(size, toughness);
  if (damage <= 0 || max / damage > maxHits) return { damage: 0, tooSmall: true };
  return { damage, tooSmall: false };
}

/**
 * Pure: how many Dashes into the weak point a Bunny of `radius` needs to break a Hazard of `size`
 * and `toughness` that has already taken `damageTaken` (docs/design.md, "Reading it at a glance":
 * the hit pips), or null while a Dash would do nothing (`dashHit` is too small: the "too small"
 * mark). The HUD and the sim's bot both read it.
 */
export function dashesToBreak(radius: number, size: number, toughness: number, maxHits: number, damageTaken = 0, multiplier = 1): number | null {
  const hit = dashHit(radius, size, toughness, maxHits, multiplier);
  if (hit.tooSmall) return null;
  const left = Math.max(0, hazardMaxHealth(size, toughness) - damageTaken);
  if (left <= 0) return 0;
  // The epsilon keeps "same size, one Dash" at 1 when the masses are equal up to rounding; a living
  // Hazard (health left) always needs at least one more Dash.
  return Math.max(1, Math.ceil(left / hit.damage - 1e-9));
}

/** `dashesToBreak` for a Hazard's health state: its mass size, toughness, cut-off and the damage it has taken. */
export function healthDashes(radius: number, hp: HazardHealth): number | null {
  return dashesToBreak(radius, hp.size, hp.toughness, hp.maxHits, hp.damage);
}

/** `dashHit` for a Hazard's health state. */
export function healthDashHit(radius: number, hp: HazardHealth): DashHit {
  return dashHit(radius, hp.size, hp.toughness, hp.maxHits);
}

/** Wraps an angle to (-π, π]. */
function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Pure: the angle (radians, (-π, π]) of the point (x, z) off the facing `yaw` of a Hazard at (hx, hz): 0 straight ahead. */
export function angleOffFacing(hx: number, hz: number, yaw: number, x: number, z: number): number {
  return wrap(Math.atan2(x - hx, z - hz) - yaw);
}

/** Pure: true if the angle `a` off a Hazard's facing lies on one of its weak-point `arcs`. */
export function onWeakArc(arcs: readonly WeakArc[], a: number): boolean {
  return arcs.some((arc) => arc.half >= Math.PI || Math.abs(wrap(a - arc.centre)) <= arc.half);
}

/**
 * Pure: true if the point (x, z) is on the weak point (`arcs`, src/data/massHealth.ts WEAK_POINTS)
 * of a Hazard at (hx, hz) facing `yaw`.
 */
export function onWeakPoint(hx: number, hz: number, yaw: number, arcs: readonly WeakArc[], x: number, z: number, widen = 0): boolean {
  return onWeakArc(widenArcs(arcs, widen), angleOffFacing(hx, hz, yaw, x, z));
}

/**
 * Pure: `arcs` with `widen` radians added at each edge (the Thumbtack Trinket: `bunny.weakPointWiden`),
 * up to the whole body. An arc of no width stays none; `widen` ≤ 0 returns `arcs` itself.
 */
export function widenArcs(arcs: readonly WeakArc[], widen: number): readonly WeakArc[] {
  if (!(widen > 0)) return arcs;
  return arcs.map((a) => (a.half > 0 ? { centre: a.centre, half: Math.min(Math.PI, a.half + widen) } : a));
}

/**
 * Pure: the rest of the body (the dangerous side) as arcs: the complement of `arcs` round the
 * circle, merged where they overlap. Empty when the weak point covers the whole body.
 */
export function dangerArcs(arcs: readonly WeakArc[]): WeakArc[] {
  const TAU = Math.PI * 2;
  // Weak intervals on [0, 2π), split where they wrap, then merged.
  const spans: Array<[number, number]> = [];
  for (const arc of arcs) {
    if (arc.half >= Math.PI) return [];
    if (arc.half <= 0) continue;
    const lo = (((arc.centre - arc.half) % TAU) + TAU) % TAU;
    const hi = lo + arc.half * 2;
    if (hi > TAU) spans.push([lo, TAU], [0, hi - TAU]);
    else spans.push([lo, hi]);
  }
  if (spans.length === 0) return [{ centre: 0, half: Math.PI }];
  spans.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const s of spans) {
    const last = merged.at(-1);
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  // The gaps between them, the last one running round past 2π to the first.
  const out: WeakArc[] = [];
  for (let i = 0; i < merged.length; i++) {
    const from = merged[i]![1];
    const to = i + 1 < merged.length ? merged[i + 1]![0] : merged[0]![0] + TAU;
    if (to - from > 1e-9) out.push({ centre: wrap((from + to) / 2), half: (to - from) / 2 });
  }
  return out;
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
 * Pure: the smallest radius (same units as `size`) whose Dash hurts a fresh Hazard of mass size
 * `size`, `toughness` and cut-off `maxHits` (`dashHit` not `tooSmall`): size × (toughness / maxHits)^⅓.
 */
export function dashReachRadius(size: number, toughness: number, maxHits: number): number {
  return size * Math.cbrt(toughness / maxHits);
}

/**
 * Pure: what hit resistance does to the share a hit sheds: × (1 − `damageReduction`), the Bunny's
 * `damageReduction` stat (Lint 0, Tumble 0.25: 25 % less; Zap −0.25: 25 % more).
 */
export function hitResistance(damageReduction: number): number {
  return Math.max(0, 1 - damageReduction);
}

export interface HazardHealthOptions {
  /** Health = size³ × toughness (HAZARD_HEALTH.toughness). */
  toughness: number;
  /** The "too small" cut-off for its rank (HAZARD_HEALTH.maxHits). */
  maxHits: number;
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
    /**
     * Mass size (radius, world units) the health was set from: the radius of a ball with the
     * Hazard's mass (`massSize`: its size × bulk^⅓; its size for a round one).
     */
    readonly size: number,
    readonly opts: HazardHealthOptions,
  ) {
    this.max = hazardMaxHealth(size, opts.toughness);
  }

  get toughness(): number {
    return this.opts.toughness;
  }

  get maxHits(): number {
    return this.opts.maxHits;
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
