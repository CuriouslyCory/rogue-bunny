/**
 * Mass as health, Hazard health and Dash damage (docs/design.md, "Size, mass and Lint" and
 * "Health and damage"). Every number here is a starting value to tune with `pnpm sim`.
 *
 * Masses are volumes in the Area's world units cubed: the Bunny's mass is radius³ and a Hazard's
 * is size³ (its absorb-rule radius), so "same size, one Dash" holds at toughness 1.
 */

/** What a Hazard's hit takes off the Bunny. */
export const HIT = {
  /**
   * Share of the Bunny's volume a hit sheds at equal size (scaled by Hazard size / Bunny radius).
   * Kept at 12 % (4–40 %) with the per-Room Core; if deaths stay rare once slice 7 lands, 16 %
   * (6–40 %) is the next value to try.
   */
  share: 0.12,
  /** The share never goes below / above these (before hit resistance). */
  minShare: 0.04,
  maxShare: 0.4,
  /**
   * Hit resistance from the inherited `maxHealth` stat (hearts): hits shed × (baseHearts /
   * maxHealth) ^ resistanceExponent, so a Character, Upgrade, Perk or Difficulty that adds a heart
   * makes hits shed less and one that removes a heart makes them shed more (about ±25 % per heart
   * from the base 3). Slices 8 and 10 replace this with real hit resistance.
   */
  baseHearts: 3,
  resistanceExponent: 0.5,
  /**
   * Volume share one inherited "heart" of healing restores (Crumb Cake, Regrowth, the cheats'
   * heal), never past the largest size reached this Run.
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
  /** Toughness (health = mass × toughness): ordinary Hazards, Elites, bosses. */
  toughness: { normal: 1, elite: 2, boss: 3 },
  /** A Dash that would need more than this many hits to break a fresh Hazard deals nothing. */
  maxHits: 6,
  /** Scrap a Broken Hazard drops: this share of its mass, re-absorbable at any size. */
  scrapShare: 0.3,
  /** Scrap pieces per Broken Hazard. */
  scrapPieces: { normal: 8, elite: 12, boss: 16 },
  /** Knockback (Bunny radii) when a Dash lands on, or bounces off, a weak point. */
  dashBounceRadii: 2,
};

/**
 * Weak points as an arc of the Hazard's body, measured from its facing (0 = straight ahead):
 * the Bunny's centre must be more than `minAngle` radians off the facing to be on the weak point.
 */
export const WEAK_POINTS = {
  /** Roomba: the front bumper and side brushes hurt; the rear and sides can be hit. */
  roomba: { minAngle: (60 * Math.PI) / 180 },
  /** Robo-Vac 9000: only the rear dust bin (a 100° arc behind it), or anywhere while stunned. */
  robovac_9000: { minAngle: (130 * Math.PI) / 180 },
};

/** Reading the fight (docs/design.md, "Reading it at a glance"): which Hazards the HUD marks, and when. */
export const READOUT = {
  /** Hit pips and the hit preview cover Hazards within this × the view radius of the Bunny (edge to edge for the preview). */
  range: 1,
  /** The weak-point arc brightens when a Dash would touch it within this many Dash lengths (`dashLinedUp`). */
  linedUpReach: 1.5,
};
