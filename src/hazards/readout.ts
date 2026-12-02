/**
 * Reading the fight (docs/design.md, "Reading it at a glance"): the headless rules behind what the
 * HUD marks, so Vitest, the sim and the browser agree on them.
 *
 *   hazardDashes(run, h)       hit pips: Dashes left to break `h` from the Bunny's mass, or null ("too small")
 *   dashLinedUp(run, h)        the Bunny's Dash, from where it is and the way it faces, would land on
 *                              `h`'s weak-point arc (anywhere while `h` is stunned): the arc brightens
 *   nearestThreat(run)         the nearest Hazard that can hit the Bunny now, within READOUT.range
 *   hitPreview(run, h?)        where a hit from it would leave the Bunny, and whether it ends the Run
 *   readoutRange(run)          how far (world units) the pips and the preview reach
 *
 * The preview uses the same share as a real hit (`bunnyHitShare`: `hitShare` × hit resistance from
 * the Bunny's `maxHealth` stat, which the Character, the Difficulty and Upgrades set) at the
 * Hazard's size and weight 1 (most attacks). It leaves out the combat damage filter
 * (src/perks/combat.ts): shields, dodge rolls, revives and Amass's guard are chances or charges a
 * hit may or may not use up, so the preview shows the hit as it lands without them.
 */
import { READOUT } from '../data/massHealth';
import { TUNING } from '../data/tuning';
import type { Bunny } from '../entities/bunny';
import type { Run } from '../game/run';
import { canAbsorb } from '../systems/absorb';
import { viewRadiusFor } from '../systems/camera';
import { maxSpeedFor } from '../systems/movement';
import { bunnyHitShare, ignoresBunny } from './common';
import { healthDashes, onWeakSide } from './health';
import type { Hazard } from './index';
import { isStunned } from './status';

/** A Hazard's body radius for contact (its circle, or the larger half-extent of its box). */
export function bodyRadius(h: Hazard): number {
  return h.shape.kind === 'circle' ? h.shape.radius : Math.max(h.shape.halfW, h.shape.halfD);
}

/** How far a Dash carries the Bunny (world units): its burst speed × its length. */
export function dashLength(b: Bunny): number {
  return maxSpeedFor(b) * b.stats.get('dashSpeed') * TUNING.dashDuration;
}

/** How far from the Bunny (world units) the hit pips and the hit preview look: READOUT.range × the view radius. */
export function readoutRange(run: Run): number {
  return viewRadiusFor(run.bunny.radius, run.tier) * READOUT.range;
}

/** Hit pips for `h`: Dashes left to break it from the Bunny's current mass, or null ("too small"; or `h` has no health). */
export function hazardDashes(run: Run, h: Hazard): number | null {
  return h.health ? healthDashes(run.bunny.radius, h.health) : null;
}

/**
 * True if a Dash from where the Bunny is, the way it is dashing (or else facing), would land on
 * `h`'s weak point within READOUT.linedUpReach Dash lengths: the Bunny's path first touches `h`'s
 * body at a point on its weak-point arc (`weakAngle`), or anywhere while `h` is stunned. Only for a
 * Hazard with health.
 */
export function dashLinedUp(run: Run, h: Hazard): boolean {
  const b = run.bunny;
  if (!h.health || h.dead || h.intangible) return false;
  const stunned = isStunned(h);
  if (!stunned && (h.weakAngle === undefined || h.yaw === undefined)) return false;
  const dx = b.dashing ? b.dashDirX : Math.sin(b.heading);
  const dz = b.dashing ? b.dashDirZ : Math.cos(b.heading);
  const fx = b.x - h.x;
  const fz = b.z - h.z;
  const reach = bodyRadius(h) + b.radius;
  // Distance along the path to the point closest to the Hazard's centre (negative: heading away).
  const along = -(fx * dx + fz * dz);
  if (along <= 0) return false;
  const c = fx * fx + fz * fz - reach * reach;
  let t = 0;
  if (c > 0) {
    const disc = along * along - c;
    if (disc < 0) return false;
    t = along - Math.sqrt(disc);
    if (t > dashLength(b) * READOUT.linedUpReach) return false;
  }
  return stunned || onWeakSide(h.x, h.z, h.yaw!, h.weakAngle!, b.x + dx * t, b.z + dz * t);
}

/**
 * True if `h` can hit the Bunny now: a body that is not ignoring it, not stunned, not one the Bunny
 * would absorb on contact, and not a melee Hazard the Bunny is behind (on its weak-point arc,
 * where contact never hurts the Bunny; a ranged attack still reaches it there).
 */
export function threatens(run: Run, h: Hazard): boolean {
  const b = run.bunny;
  if (h.dead || h.intangible || ignoresBunny(h) || isStunned(h)) return false;
  if (h.health && !h.ranged && h.inWeakPoint?.(b.x, b.z)) return false;
  return !((!h.health || h.health.opts.absorbable) && canAbsorb(b.radius, b.stats.get('absorbRatio'), h.size));
}

/** The nearest Hazard (edge to edge) that `threatens` the Bunny within `readoutRange`, or null. */
export function nearestThreat(run: Run): Hazard | null {
  const b = run.bunny;
  const range = readoutRange(run);
  let best: Hazard | null = null;
  let bestD = Infinity;
  for (const h of run.hazards.hazards) {
    if (!threatens(run, h)) continue;
    const d = Math.hypot(h.x - b.x, h.z - b.z) - bodyRadius(h) - b.radius;
    if (d < bestD && d <= range) {
      best = h;
      bestD = d;
    }
  }
  return best;
}

export interface HitPreview {
  readonly hazard: Hazard;
  /** Share of the Bunny's volume the hit sheds. */
  readonly share: number;
  /** The Bunny's real radius (cm) after the hit (below the Core when `lethal`). */
  readonly realRadius: number;
  /** The hit would take the Bunny below the Room's Core: it ends the Run. */
  readonly lethal: boolean;
}

/** Where a hit from `h` (default: `nearestThreat`) would leave the Bunny, or null with no Hazard to preview. */
export function hitPreview(run: Run, h: Hazard | null = nearestThreat(run)): HitPreview | null {
  if (!h) return null;
  const b = run.bunny;
  const share = Math.min(1, bunnyHitShare(b, h.size));
  return { hazard: h, share, realRadius: b.realRadius * Math.cbrt(1 - share), lethal: b.wouldDie(share) };
}
