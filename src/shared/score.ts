/**
 * Leaderboard score formula, shared by the client (local leaderboard, preview) and the
 * server (`api/leaderboard.ts`), which recomputes it and rejects mismatches.
 *
 * Shared modules are imported by the Vercel function, which runs as native Node ESM:
 * keep them free of runtime imports from the rest of `src/`, and use `.js` extensions on
 * relative imports.
 */
import { DEFAULT_DIFFICULTY, DIFFICULTY_SCORE_MULTIPLIER, type DifficultyId } from './difficulty.js';

/** Tier start radii (real cm), mirrored from `src/data/tiers.ts` (a test keeps them in sync). */
export const SCORE_TIER_MIN_RADII: readonly number[] = [1, 3, 8, 20, 45, 75, 160, 320, 600, 1000, 3000, 1e6, 3e6, 1e8, 3e8, 1.496e11, 4.488e11, 9.461e19, 2.8383e20, 9.461e24, 2.8383e25];
export const SCORE_MAX_TIER = SCORE_TIER_MIN_RADII.length;

/**
 * Arrival radius (in the Area's unit) of the Areas the Bunny leaps into on entry, mirrored from
 * `AREAS[area].arrivalRadius` (test-synced): the Continent's 0.85 units (8.5 km), the Globe's
 * 0.85 units (850 km), the Solar System's 0.85 units (0.0085 AU), the Galaxy's 0.85 units (85 ly)
 * and the Universe's 0.85 units (8.5 Mly).
 */
export const SCORE_ARRIVAL_RADIUS = { continent: 0.85, globe: 0.85, solar_system: 0.85, galaxy: 0.85, universe: 0.85 } as const;

/** The Continent's arrival radius in real cm (8.5 km): where the Run board's Continent band starts. */
const CONTINENT_ARRIVAL_CM = SCORE_ARRIVAL_RADIUS.continent * 1e6;
/** The Globe's arrival radius in real cm (850 km): where the Run board's Globe band starts. */
const GLOBE_ARRIVAL_CM = SCORE_ARRIVAL_RADIUS.globe * 1e8;
/** Centimetres per Solar System unit (0.01 AU). */
const SOLAR_UNIT_CM = 1.496e11;
/** The Solar System's arrival radius in real cm (0.0085 AU): where the Run board's Solar System band starts. */
const SOLAR_ARRIVAL_CM = SCORE_ARRIVAL_RADIUS.solar_system * SOLAR_UNIT_CM;
/** Centimetres per Galaxy unit (100 ly). */
const GALAXY_UNIT_CM = 9.461e19;
/** The Galaxy's arrival radius in real cm (85 ly): where the Run board's Galaxy band starts. */
const GALAXY_ARRIVAL_CM = SCORE_ARRIVAL_RADIUS.galaxy * GALAXY_UNIT_CM;
/** Centimetres per Universe unit (10 Mly). */
const UNIVERSE_UNIT_CM = 9.461e24;
/** The Universe's arrival radius in real cm (8.5 Mly): where the Run board's Universe band starts. */
const UNIVERSE_ARRIVAL_CM = SCORE_ARRIVAL_RADIUS.universe * UNIVERSE_UNIT_CM;

/**
 * The Run board's radius scale: each Act counts its growth in its own unit. Up to the City
 * (1 cm units) a centimetre is a centimetre; from `fromCm` on, a cm counts `perCm`, so one Region
 * unit (10 m) is worth 100 "cm", and so are one Continent unit (10 km), one Globe unit (1,000 km),
 * one Solar System unit (0.01 AU), one Galaxy unit (100 ly) and one Universe unit (10 Mly). Each Act
 * adds a band, keeping scores in plain float range.
 *
 * The size leap into the Continent (≈40 m → 8.5 km, docs/legacy/design.md) is not growth: the band from
 * 50 m (about the most a Region Bunny reaches; the Incinerator falls at ≈30–45 m) to the arrival
 * radius counts nothing, so arriving scores like a 50 m Region Bunny and only Continent growth
 * from 8.5 km adds. The leap into the Globe (≈45 km → 850 km) works the same way: nothing from 60 km
 * (about the most a Continent Bunny reaches; the Ice Sheet falls at ≈30–45 km) to 850 km, and so
 * does the leap into the Solar System (≈4,500 km → 0.0085 AU): nothing from 6,000 km (about the
 * most a Globe Bunny reaches) to 0.0085 AU, and the leap into the Galaxy (≈0.045 AU → 85 ly):
 * nothing from 0.06 AU (about the most a Solar System Bunny reaches) to 85 ly, and the leap into
 * the Universe (≈400 ly → 8.5 Mly): nothing from 600 ly (about the most a Galaxy Bunny reaches) to 8.5 Mly.
 * Past Tier 21 (30 Mly) a Universe unit counts a tenth: the Expansion fight feeds the Bunny whole
 * filaments (wins end at 80–150 Mly), and that growth shouldn't outweigh the rest of the Run.
 */
export const SCORE_RADIUS_BANDS: ReadonlyArray<{ fromCm: number; perCm: number }> = [
  { fromCm: 0, perCm: 1 },
  { fromCm: 1000, perCm: 0.1 },
  { fromCm: 5000, perCm: 0 },
  { fromCm: CONTINENT_ARRIVAL_CM, perCm: 1e-4 },
  { fromCm: 6e6, perCm: 0 },
  { fromCm: GLOBE_ARRIVAL_CM, perCm: 1e-6 },
  { fromCm: 6e8, perCm: 0 },
  { fromCm: SOLAR_ARRIVAL_CM, perCm: 100 / SOLAR_UNIT_CM },
  { fromCm: 6 * SOLAR_UNIT_CM, perCm: 0 },
  { fromCm: GALAXY_ARRIVAL_CM, perCm: 100 / GALAXY_UNIT_CM },
  { fromCm: 6 * GALAXY_UNIT_CM, perCm: 0 },
  { fromCm: UNIVERSE_ARRIVAL_CM, perCm: 100 / UNIVERSE_UNIT_CM },
  { fromCm: 3 * UNIVERSE_UNIT_CM, perCm: 10 / UNIVERSE_UNIT_CM },
];

/** A real radius (cm) on the Run board's progress scale (see SCORE_RADIUS_BANDS). */
export function progressRadius(cm: number): number {
  let out = 0;
  for (let i = 0; i < SCORE_RADIUS_BANDS.length; i++) {
    const band = SCORE_RADIUS_BANDS[i]!;
    const end = SCORE_RADIUS_BANDS[i + 1]?.fromCm ?? Infinity;
    if (cm <= band.fromCm) break;
    out += (Math.min(cm, end) - band.fromCm) * band.perCm;
  }
  return out;
}

export const SCORE = {
  /** Points per cm of max radius on the progress scale (progressRadius). */
  perRadiusCm: 100,
  perDebris: 2,
  /** Points per Tier above Tier 1. */
  perTier: 1000,
  victoryBonus: 5000,
  /** Victory only: points per second under `victoryParSec`. */
  victoryPerSecUnderPar: 10,
  victoryParSec: 2400,
} as const;

export interface ScoreInput {
  maxRadius: number;
  debrisAbsorbed: number;
  tierReached: number;
  durationMs: number;
  victory: boolean;
  /** Missing counts as casual (multiplier 1). */
  difficulty?: DifficultyId;
}

/**
 * base  = round(progressRadius(maxRadius) × 100) + debrisAbsorbed × 2 + (tierReached − 1) × 1000
 *         + victory ? 5000 + round(max(0, 2400 − seconds) × 10) : 0
 * score = round(base × DIFFICULTY_SCORE_MULTIPLIER[difficulty])   (casual 1, arcade 1.25, hardcore 1.6)
 */
export function computeScore(s: ScoreInput): number {
  const radius = Math.max(0, s.maxRadius);
  const debris = Math.max(0, Math.floor(s.debrisAbsorbed));
  const tier = Math.min(Math.max(Math.floor(s.tierReached), 1), SCORE_MAX_TIER);
  let score = Math.round(progressRadius(radius) * SCORE.perRadiusCm) + debris * SCORE.perDebris + (tier - 1) * SCORE.perTier;
  if (s.victory) {
    const sec = Math.max(0, s.durationMs) / 1000;
    score += SCORE.victoryBonus + Math.round(Math.max(0, SCORE.victoryParSec - sec) * SCORE.victoryPerSecUnderPar);
  }
  const mult = DIFFICULTY_SCORE_MULTIPLIER[s.difficulty ?? DEFAULT_DIFFICULTY] ?? 1;
  return Math.round(score * mult);
}

/** Tier index (1-based) for a radius; below the first threshold counts as Tier 1. */
export function scoreTierForRadius(radius: number): number {
  let t = 1;
  SCORE_TIER_MIN_RADII.forEach((min, i) => {
    if (radius >= min) t = i + 1;
  });
  return t;
}

// ---------------------------------------------------------------------------------------
// Area boards: one entry per Area a Run clears (see docs/architecture.md, Leaderboard).

/** Area ids, in Run order, mirrored from `AREA_ORDER` in `src/world/types.ts` (test-synced). */
export const SCORE_AREAS = ['house', 'neighborhood', 'city', 'region', 'continent', 'globe', 'solar_system', 'galaxy', 'universe'] as const;
export type ScoreArea = (typeof SCORE_AREAS)[number];

export function isScoreArea(v: unknown): v is ScoreArea {
  return typeof v === 'string' && (SCORE_AREAS as readonly string[]).includes(v);
}

/**
 * Smallest radius (the Area's unit) at which each Area's boss can arrive, so the least a clear
 * needs: `AreaBoss.lead` × its size ÷ the highest absorb ratio (0.95), rounded down, or the
 * Expansion's Tier 21 (3 units). Mirrored from `AREA_BOSSES` (test-synced).
 */
export const AREA_CLEAR_RADIUS: Readonly<Record<ScoreArea, number>> = { house: 26.1, neighborhood: 137.3, city: 518.7, region: 1.62, continent: 1.47, globe: 1.709, solar_system: 1.679, galaxy: 1.679, universe: 3 };

/**
 * Smallest radius (the Area's unit) right after beating each Area's boss: its smallest arrival
 * size (`AREA_CLEAR_RADIUS`) grown by absorbing the full-size boss (`growRadius` with the boss's
 * mass, the Area's growth and a growth multiplier of 1, the lowest any Run has), rounded down. The
 * Expansion is never absorbed: its clear radius. Mirrored from the game data (test-synced).
 */
export const AREA_EXIT_RADIUS: Readonly<Record<ScoreArea, number>> = { house: 39.7, neighborhood: 149.9, city: 540.7, region: 1.893, continent: 1.931, globe: 2.096, solar_system: 2.076, galaxy: 2.092, universe: 3 };

/**
 * Centimetres per world unit in each Area, mirrored from `AREAS[area].unit` (test-synced). Area
 * board radii are in the Area's own unit.
 */
export const SCORE_AREA_UNIT: Readonly<Record<ScoreArea, number>> = { house: 1, neighborhood: 1, city: 1, region: 1000, continent: 1e6, globe: 1e8, solar_system: SOLAR_UNIT_CM, galaxy: GALAXY_UNIT_CM, universe: UNIVERSE_UNIT_CM };

export const AREA_SCORE = {
  /** Points per unit (the Area's own unit) the Bunny grew in the Area: 100 per cm up to the City. */
  perRadiusUnit: { house: 100, neighborhood: 100, city: 100, region: 10_000, continent: 10_000, globe: 10_000, solar_system: 10_000, galaxy: 10_000, universe: 10_000 } as Readonly<Record<ScoreArea, number>>,
  perDebris: 2,
  clearBonus: 3000,
  /** Points per second under the Area's par. */
  perSecUnderPar: 10,
  parSec: { house: 720, neighborhood: 600, city: 900, region: 360, continent: 360, globe: 360, solar_system: 360, galaxy: 360, universe: 360 } as Readonly<Record<ScoreArea, number>>,
} as const;

export interface AreaScoreInput {
  area: ScoreArea;
  /** Radius on entering the Area, in the Area's unit (SCORE_AREA_UNIT), after any arrival leap. */
  radiusIn: number;
  /** Largest radius reached by the time the Run left the Area, in the Area's unit. */
  maxRadius: number;
  /** Debris absorbed in the Area. */
  debrisAbsorbed: number;
  /** Time spent in the Area. */
  durationMs: number;
  difficulty?: DifficultyId;
}

/**
 * base  = round((maxRadius − radiusIn) × perRadiusUnit) + debrisAbsorbed × 2 + 3000
 *         + round(max(0, par − seconds) × 10)   (par: house 720 s, neighborhood 600 s, city 900 s, region,
 *                                                continent, globe, solar system, galaxy and universe 360 s;
 *                                                perRadiusUnit 100 per cm up to the City, 10,000 per Region,
 *                                                Continent, Globe, Solar System, Galaxy or Universe unit)
 * score = round(base × DIFFICULTY_SCORE_MULTIPLIER[difficulty])
 */
export function computeAreaScore(s: AreaScoreInput): number {
  const growth = Math.max(0, s.maxRadius - Math.max(0, s.radiusIn));
  const debris = Math.max(0, Math.floor(s.debrisAbsorbed));
  const sec = Math.max(0, s.durationMs) / 1000;
  const par = AREA_SCORE.parSec[s.area] ?? 0;
  const score =
    Math.round(growth * (AREA_SCORE.perRadiusUnit[s.area] ?? 0)) + debris * AREA_SCORE.perDebris + AREA_SCORE.clearBonus + Math.round(Math.max(0, par - sec) * AREA_SCORE.perSecUnderPar);
  const mult = DIFFICULTY_SCORE_MULTIPLIER[s.difficulty ?? DEFAULT_DIFFICULTY] ?? 1;
  return Math.round(score * mult);
}
