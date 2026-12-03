/**
 * Mass as health, Hazard health and Dash damage (docs/design.md, "Size, mass and Lint" and
 * "Health and damage"). Every number here is a starting value to tune with `pnpm sim`.
 *
 * Masses are volumes in the Area's world units cubed: the Bunny's mass is radius³ and a Hazard's
 * is bulk × size³ (size: its absorb-rule radius; bulk: 1 for a round body, less for a flat one,
 * `discBulk`), so "same mass, one Dash" holds at toughness 1.
 */

/** What a Hazard's hit takes off the Bunny. */
export const HIT = {
  /**
   * Share of the Bunny's volume a hit sheds at equal size (scaled by Hazard size / Bunny radius).
   * Kept at 12 % (4–40 %) with the per-Room Core. With every House Hazard in the rows (slice 7),
   * 16 % (6–40 %) only added Boss Room deaths in `pnpm sim`: a Bunny hit in a middle row is still
   * 3–4 × its Core's radius, so the Core's margin, not the share, is what keeps those rows safe.
   */
  share: 0.12,
  /** The share never goes below / above these (before hit resistance). */
  minShare: 0.04,
  maxShare: 0.4,
  /**
   * Volume share one inherited "heart" of healing restores (arriving in a later Area off the Floor),
   * never past the largest size reached this Run.
   */
  heartShare: 0.1,
};

/**
 * The Core (docs/design.md, "Mass is health"): the size below which a hit ends the Run. Each Room
 * has one, set when the Bunny enters it and fixed until it enters the next: `share` × the minimum
 * of the Door it came in by, or × its radius on arrival (after the surplus is compacted) if that is
 * smaller; the start Room's is `share` × the starting radius. Never below the smallest radius the
 * Bunny can shrink to (TUNING.minRadius), so a hit always either sheds mass or ends the Run. The
 * Boss Room's follows the same rule (about 0.6 × 22 cm).
 */
export const CORE = {
  share: 0.6,
  /** Real cm: the Core of a Run off the Floor (an Area past the House, from `?area=` or the cheats). */
  offFloorRadius: 0.65,
};

/**
 * Tufts (docs/design.md, "Mass is health"): the mass a hit sheds scatters as Tufts the Bunny can
 * re-absorb at any size for `seconds`, i-frames included. They give back exactly the volume shed,
 * whatever growth multiplier is active.
 */
export const TUFTS = {
  /** Seconds a Tuft stays on the floor. */
  seconds: 4,
  /** Pieces one hit's shed mass splits into (fewer if they do not all find free floor). */
  pieces: 10,
  /** They land in a ring round the Bunny, between these many (post-hit) Bunny radii from its centre. */
  ringInner: 2,
  ringOuter: 5,
};

/** Hazard health: mass × toughness, broken by Dashes into the weak point. */
export const HAZARD_HEALTH = {
  /**
   * Toughness (health = mass × toughness): ordinary Hazards, Elites, bosses. The boss's was 3; slice
   * 12's parity check (`pnpm sim --parity`) moved it to 3.5 with a smaller absorb size (ROBOVAC_9000),
   * once the Boss Room was opened up.
   */
  toughness: { normal: 1, elite: 2, boss: 3.5 },
  /**
   * "Too small to hurt", by rank: a Dash that would need more than this many hits to break a fresh
   * Hazard deals nothing. Ordinary Hazards and Elites can be hurt from about a third of their size
   * ((1 / 27)^⅓, (2 / 54)^⅓), so a Bunny the Roomba's height already chips at it; the boss from
   * about 84 % ((3.5 / 6)^⅓), as the boss parity check (`pnpm sim --parity`) was tuned. Was 6 for
   * every rank (55 % of an ordinary Hazard's size), which left the start Room's Roomba out of reach
   * of every Bunny that fits its Doors.
   */
  maxHits: { normal: 27, elite: 54, boss: 6 },
  /** Hit pips drawn one by one up to this many; past it, one pip and the count (the HUD). */
  pipCap: 6,
  /** Scrap a Broken Hazard drops: this share of its mass, re-absorbable at any size. */
  scrapShare: 0.3,
  /** Scrap pieces per Broken Hazard. */
  scrapPieces: { normal: 8, elite: 12, boss: 16 },
  /** Knockback (Bunny radii) when a Dash lands on, or bounces off, a weak point. */
  dashBounceRadii: 2,
};

/**
 * Bulk of a flat, round Hazard (a puck: a Roomba): its body's volume (a disc of radius `size` and
 * `height`, π size² height) over a ball's of radius `size` (4/3 π size³), so 3 height / 4 size.
 * Its mass is `bulk` × size³ (`HealthTuning.bulk`): health follows the body the player sees, not
 * a ball as wide as it.
 */
export function discBulk(height: number, size: number): number {
  return (3 * height) / (4 * size);
}

/**
 * An arc of a Hazard's body, as angles off its facing (radians: 0 straight ahead, ±π straight
 * behind; positive the way yaw turns). The Bunny's centre within `half` of `centre` is on it.
 */
export interface WeakArc {
  readonly centre: number;
  readonly half: number;
}

const deg = (d: number): number => (d * Math.PI) / 180;

/** The rear and sides: everything more than `minDeg` degrees off the facing. */
export function rearArc(minDeg: number): WeakArc {
  return { centre: Math.PI, half: Math.PI - deg(minDeg) };
}

/** Both sides (or both ends of something that rolls front to back): `halfDeg` either side of ±90°. */
export function sideArcs(halfDeg: number): WeakArc[] {
  return [
    { centre: Math.PI / 2, half: deg(halfDeg) },
    { centre: -Math.PI / 2, half: deg(halfDeg) },
  ];
}

/** The whole body (360°): the Hazard hurts only with what it shoots. */
export const WHOLE_BODY: readonly WeakArc[] = [{ centre: 0, half: Math.PI }];

/**
 * Weak points (docs/design.md, "Weak points"): the arcs of each Hazard's body a Dash damages. The
 * working end hurts; the rest can be hit. While a Hazard is stunned its whole body is one.
 */
export const WEAK_POINTS = {
  /** Roomba (robot vacuum): the front bumper and side brushes hurt; the rear and sides can be hit. */
  roomba: [rearArc(60)],
  /** Lint Roller (robotic lint roller): the rolling surface hurts, front and back; the two ends of the roller can be hit. */
  lint_roller: sideArcs(45),
  /** Broom (robot sweeping arm): the bristle sweep in front hurts; its sides can be hit. */
  broom: sideArcs(50),
  /** Spray Bottle (automatic disinfectant sprayer): only its spray hurts; anywhere on its body can be hit. */
  spray_bottle: WHOLE_BODY,
  /** Mop (robot mop): the front and the wet pad hurt (its trail slows); the rear and sides can be hit. */
  mop: [rearArc(60)],
  /** Upright Vacuum (self-driving stick vacuum): the intake and its suction cone hurt; the rear and sides can be hit. */
  upright_vacuum: [rearArc(60)],
  /** Robo-Vac 9000 (HOMEBASE's body): only the rear dust bin (a 100° arc behind it), or anywhere while stunned. */
  robovac_9000: [rearArc(130)],
} satisfies Readonly<Record<string, readonly WeakArc[]>>;

/**
 * Size has costs (docs/design.md, "Size has costs"): suction pulls a bigger Bunny less, and a
 * bigger Bunny accelerates and turns more slowly.
 */
export const SIZE_COSTS = {
  /**
   * Suction pull × (fullMassRatio / massRatio) ^ exponent, kept between `min` and 1, where
   * massRatio is the Bunny's mass over the suction source's (radius³ / size³): full pull up to
   * fullMassRatio (the Bunny at half the source's size), then falling as the Bunny's mass grows.
   */
  suction: { fullMassRatio: 0.125, exponent: 1 / 3, min: 0.35 },
  /**
   * Acceleration (and so turning, which runs through the same velocity blend) × (fullRadius /
   * radius) ^ exponent, kept between `min` and 1: full agility up to `fullRadius` (world units:
   * cm in the House), then falling as the Bunny grows (about 0.8 at 19 cm, 0.75 at 35 cm). Kept
   * mild: at about 0.6 a Bunny steering at full input circles small Debris instead of reaching it
   * (its turning circle passes its reach), which stalled `pnpm sim` runs.
   */
  agility: { fullRadius: 3, exponent: 0.12, min: 0.7 },
};

/** Reading the fight (docs/design.md, "Reading it at a glance"): which Hazards the HUD marks, and when. */
export const READOUT = {
  /** Hit pips and the hit preview cover Hazards within this × the view radius of the Bunny (edge to edge for the preview). */
  range: 1,
  /** The weak-point arc brightens when a Dash would touch it within this many Dash lengths (`dashLinedUp`). */
  linedUpReach: 1.5,
};
