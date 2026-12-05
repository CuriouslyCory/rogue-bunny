/**
 * The House Floor (docs/design.md, "Run structure", "Fit windows" and "Rooms (the House)"): the plan
 * a seeded Floor graph is drawn from (src/world/floorGraph.ts). Every number is a starting value to
 * tune with `pnpm sim`.
 */
import type { DifficultyId } from '../shared/difficulty';
import type { TierSpawnTable } from './hazards';
import type { WallSide } from '../world/rooms';
import type { IndoorRoomType } from '../world/types';

/**
 * A Door's fit window (real cm of Bunny radius): the size that pushes it open and the most that
 * fits through (surplus above it is shed on the way through). `max: Infinity` for no maximum.
 */
export interface FitWindow {
  readonly min: number;
  readonly max: number;
}

/** Room template swaps (debris density and Tier band) used by the spawner while in a Room. */
export interface RoomDebris {
  /** Debris Tier band [lo, hi] (replaces `AREAS.house.tiers`). */
  readonly tiers: readonly [number, number];
  /** Scatter attempts at entry (the Room is small, so far fewer than the whole House's). */
  readonly initialScatter: number;
  /** Small Debris around the entry spot. */
  readonly startCluster: number;
  readonly startClusterRadius: number;
  /**
   * The Room's Debris budget (real cm of Bunny radius): after the scatter, the spawner adds Debris
   * until a Bunny entering at `from` can grow to `to` from the Room's Debris alone, smallest first
   * (docs/design.md: each row's minimum is reachable from the Debris in the Rooms before it).
   * `fromCore`: from the Room's Core instead, if smaller (the Lint Trader's Room, where paying with
   * mass can take the Bunny down to it, and the Boss Room, where hits can).
   */
  readonly reach?: { readonly from: number; readonly to: number; readonly fromCore?: boolean };
}

/**
 * A Room's type (docs/design.md, "Rooms (the House)"): Feeding (absorb a share of its Debris),
 * Ambush (survive or break timed waves of Hazards), Lint Trader and Stash (no goal: the Doors open
 * once the Bunny fits them) and the Boss Room. Elite and Odd Rooms come after phase 1.
 */
export type RoomKind = 'feeding' | 'ambush' | 'trader' | 'stash' | 'boss';

/** What a Room gives for meeting its goal (on entry for a Room without one), as the map shows it. */
export type RewardId = 'perk' | 'trinketLint' | 'trinketPick' | 'shop' | 'floorCleared';

export interface RoomKindDef {
  readonly name: string;
  readonly icon: string;
  /** What opens its Doors, for the map. */
  readonly goal: string;
}

export const ROOM_KINDS: Record<RoomKind, RoomKindDef> = {
  feeding: { name: 'Feeding', icon: '🍪', goal: 'Absorb a share of its Debris' },
  ambush: { name: 'Ambush', icon: '⚔', goal: 'Survive or break 3 waves' },
  trader: { name: 'Lint Trader', icon: '⚖', goal: 'None' },
  stash: { name: 'Stash', icon: '🎁', goal: 'None' },
  boss: { name: 'Boss', icon: '☠', goal: 'Break or outgrow HOMEBASE' },
};

/** "Ambush · Kitchen" (the Boss Room: "The House"), as the HUD names a Room. */
export function roomTitle(room: { readonly kind: RoomKind; readonly name: string }): string {
  return room.kind === 'boss' ? room.name : `${ROOM_KINDS[room.kind].name} · ${room.name}`;
}

export interface RewardDef {
  readonly name: string;
  readonly icon: string;
  /** Perk drafts it queues (`run.perkDraft`) once the Room's goal is met. */
  readonly drafts: number;
  /** Lint it pays (`run.currency`, src/data/currency.ts) once the Room's goal is met. */
  readonly currency: number;
  /** Trinkets it gives, each drawn at random from those the Run doesn't have (src/trinkets). */
  readonly trinkets: number;
  /** Trinket picks it queues (`run.trinketPick`: pick 1 of TRINKET_PICK_CHOICES). */
  readonly trinketPicks: number;
}

export const ROOM_REWARDS: Record<RewardId, RewardDef> = {
  // Feeding (besides its Debris): one Perk draft.
  perk: { name: 'Perk', icon: '✦', drafts: 1, currency: 0, trinkets: 0, trinketPicks: 0 },
  // Ambush: a Trinket (drawn at random) and Lint.
  trinketLint: { name: 'Trinket + 25 Lint', icon: '📌🧶', drafts: 0, currency: 25, trinkets: 1, trinketPicks: 0 },
  // The Stash: pick 1 of 3 Trinkets (src/ui/screens/trinketPick.ts opens on entry).
  trinketPick: { name: 'Pick a Trinket', icon: '📌', drafts: 0, currency: 0, trinkets: 0, trinketPicks: 1 },
  // The Lint Trader: its stall (src/ui/screens/trader.ts) opens on entry.
  shop: { name: 'Shop', icon: '🛒', drafts: 0, currency: 0, trinkets: 0, trinketPicks: 0 },
  floorCleared: { name: 'Floor cleared', icon: '★', drafts: 0, currency: 0, trinkets: 0, trinketPicks: 0 },
};

/** How a middle-row Room's type is drawn (the start Room is always Feeding, the last the Boss Room). */
export interface RoomKindRule {
  /** Weight in the per-Room draw. */
  readonly weight: number;
  readonly reward: RewardId;
  /** First map row it may appear in (1: the row after the start Room). */
  readonly minRow?: number;
  /** At most this many in one row. */
  readonly maxPerRow?: number;
  /** Never in two neighbouring rows (so no path meets two in a row). */
  readonly apartRows?: boolean;
  /** At least this many on every Floor (Feeding Rooms in rows that allow it are turned into them). */
  readonly atLeast?: number;
}

/** One timed wave of an Ambush: how long it lasts (s) and the Hazards it brings (Hazard id → count). */
export interface AmbushWave {
  readonly seconds: number;
  readonly hazards: Readonly<Record<string, number>>;
}

/** An Ambush Room's waves, by how far along the Floor its row is (as `FeedingStage`). */
export interface AmbushStage {
  readonly waves: readonly AmbushWave[];
}

/** One Room of a Floor, as the graph generator builds it for a node. */
export interface FloorRoomDef {
  readonly id: string;
  /** Shown in the HUD and on the map. */
  readonly name: string;
  readonly kind: RoomKind;
  /** What the Room gives (shown on the Doors leading into it). */
  readonly reward: RewardId;
  /** Room template, size (cm, wall centre lines) and the wall its doorway is in (not for the Boss Room: the whole House). */
  readonly template?: IndoorRoomType;
  readonly width?: number;
  readonly depth?: number;
  readonly doorSide?: WallSide;
  /** Feeding goal: absorb this share of the Room's edible Debris volume at entry (Debris a Bunny inside its Doors' windows could absorb). */
  readonly goalShare?: number;
  /** Ambush goal: these waves in turn, each over when its time runs out or its Hazards are all gone. */
  readonly waves?: readonly AmbushWave[];
  /** Debris profile while in this Room (the spawner's Tier band and densities). */
  readonly debris?: RoomDebris;
  /** Hazard director table while in this Room (replaces `DIRECTOR.tiers`), and its grace period (s). */
  readonly hazards: TierSpawnTable;
  readonly graceSeconds: number;
}

/** A room template a Room (any but the Boss Room) can be built from, with its name and size (cm). */
export interface FloorTemplate {
  readonly template: IndoorRoomType;
  readonly name: string;
  readonly width: number;
  readonly depth: number;
}

/** A row's Debris density, Hazards and grace period (every Room's but the Boss Room's), by how far along the Floor it is. */
export interface FeedingStage {
  /** Scatter attempts per m² of the Room's floor. */
  readonly scatterPerM2: number;
  readonly hazards: TierSpawnTable;
  readonly graceSeconds: number;
}

/** What a seeded Floor is drawn from. */
export interface FloorPlan {
  readonly id: string;
  /** Rooms on the whole map, start and Boss Room included. */
  readonly rooms: readonly [number, number];
  /** Rows between the start Room (one Room) and the Boss Room (one Room). */
  readonly middleRows: readonly [number, number];
  /** Rooms in each of those rows. */
  readonly roomsPerRow: readonly [number, number];
  /** Doors out of a Room into the next row (fewer when the next row has fewer Rooms; one into the Boss Room). */
  readonly doorsPerRoom: readonly [number, number];
  /**
   * The growth curve (real cm of Bunny radius): the minimum of the Doors into the first row after
   * the start Room and of the Doors into the Boss Room. Rows between step up geometrically.
   */
  readonly growth: { readonly firstMin: number; readonly bossMin: number };
  /** A Door's maximum as a multiple of its minimum (the Boss Room's Doors have none). */
  readonly windowWidth: number;
  /** Every Room but the start and Boss Rooms is drawn from these (no template twice in a row while there are enough). */
  readonly templates: readonly FloorTemplate[];
  /** The start Room's template: the Bunny wakes up under the couch (docs/design.md premise), where the intro is staged. */
  readonly startTemplate: FloorTemplate;
  /** How the middle rows' Room types are drawn. */
  readonly kinds: Readonly<Record<Exclude<RoomKind, 'boss'>, RoomKindRule>>;
  /**
   * Every Room but the Boss Room is stocked with Debris like a Feeding Room of its row (so each
   * row's minimum stays reachable whatever the path) and has its row's Hazards, except that an
   * Ambush brings its Hazards only in waves and the Lint Trader's Room has none (`quietHazards`).
   */
  readonly feeding: {
    readonly goalShare: number;
    /** Small Debris around the entry spot: the start Room's (a Bunny the size of a speck), then every later Room's. */
    readonly startCluster: { readonly first: number; readonly later: number };
    readonly startClusterRadius: { readonly first: number; readonly later: number };
    /** By how far along the Floor the Room's row is (the first at the start Room, the last at the row before the Boss Room). */
    readonly stages: readonly FeedingStage[];
    /** The start Room's Hazard table, in place of its stage's (it brings the teaching Hazard first). */
    readonly startHazards?: TierSpawnTable;
  };
  readonly ambush: {
    /** Seconds from entering to the first wave, and from a wave's end to the next. */
    readonly firstWaveSeconds: number;
    readonly gapSeconds: number;
    /** By how far along the Floor the Room's row is (as `feeding.stages`). */
    readonly stages: readonly AmbushStage[];
  };
  /** The spawn table of a Room whose Hazards do not trickle in (Ambush: waves only; the Lint Trader: none). */
  readonly quietHazards: TierSpawnTable;
  readonly boss: {
    readonly name: string;
    readonly debris: RoomDebris;
    readonly hazards: TierSpawnTable;
    readonly graceSeconds: number;
  };
}

/**
 * `pnpm sim`'s pass mark per Difficulty: the share of Floor Runs that must clear (deaths are part of
 * the design, so the sim fails on fewer clears than this, or on any timeout). Starting values.
 */
export const FLOOR_CLEAR_BANDS: Readonly<Record<DifficultyId, number>> = { casual: 0.8, arcade: 0.65, hardcore: 0.5 };

/**
 * `pnpm sim --parity` / `pnpm sim:parity`, the boss parity gate (docs/design.md, "Bosses": the pure
 * break and outgrow paths stay about equally hard). Per Character, a break-only and a grow-only bot
 * each fight the House boss from the Boss Room's usual arrival size, once per seed s1 … s`seeds`
 * (paired: the same start for both); a fight still going after `fightSeconds` is a loss, and a loss
 * counts as `fightSeconds` in the time statistic. The gate passes when:
 *   - time (in a pass with `time`): the geometric mean of the per-seed ratios t_break / t_grow lies
 *     in `timeRatio` (compared unrounded);
 *   - win rate (every pass): the two policies' win rates are within `winGap` (a share: 0.1 = 10
 *     points) of each other and each is at least `minWin`; a pass may set its own.
 * `passes`: the Difficulties it runs at. Hardcore's win limits are looser (25 points, 70 %): with
 * hits doubled (24 % at equal size) and Hardcore's × 1.25 on top, Lint's grow-only bot won 44/60
 * against break-only's 57/60. A smaller seed list prints "partial sample" and its verdict
 * does not fail the sim. Starting values: 60 seeds, because the fight times have long tails and
 * 20-seed means swung by more than the band between seed sets.
 */
export const BOSS_PARITY = {
  seeds: 60,
  fightSeconds: 300,
  timeRatio: [0.8, 1.25] as readonly [number, number],
  winGap: 0.1,
  minWin: 0.8,
  passes: [
    { difficulty: 'casual', time: true },
    { difficulty: 'hardcore', time: false, winGap: 0.25, minWin: 0.7 },
  ] as ReadonlyArray<{ readonly difficulty: DifficultyId; readonly time: boolean; readonly winGap?: number; readonly minWin?: number }>,
} as const;

/** The House: 7–9 Rooms in 4–5 rows from the House's room templates, the whole House as the Boss Room. */
export const HOUSE_FLOOR: FloorPlan = {
  id: 'house',
  rooms: [7, 9],
  middleRows: [2, 3],
  roomsPerRow: [2, 3],
  doorsPerRoom: [2, 3],
  // The Boss Room's Doors open from 22 cm and have no maximum; the Room before it is stocked to about 35 cm (1.6×), big enough to hurt the boss (from about 80 % of its size).
  growth: { firstMin: 3, bossMin: 22 },
  windowWidth: 1.6,
  startTemplate: { template: 'living', name: 'Living room', width: 680, depth: 420 },
  templates: [
    { template: 'living', name: 'Living room', width: 680, depth: 420 },
    { template: 'kitchen', name: 'Kitchen', width: 660, depth: 440 },
    { template: 'bedroom', name: 'Bedroom', width: 600, depth: 460 },
    { template: 'bathroom', name: 'Bathroom', width: 520, depth: 420 },
    { template: 'hallway', name: 'Hallway', width: 860, depth: 340 },
  ],
  kinds: {
    feeding: { weight: 4, reward: 'perk' },
    // From the second middle row on, when the Bunny is big enough to survive (and soon break) Roombas.
    ambush: { weight: 2, reward: 'trinketLint', minRow: 2, maxPerRow: 1 },
    trader: { weight: 1, reward: 'shop', maxPerRow: 1, apartRows: true, atLeast: 1 },
    stash: { weight: 1, reward: 'trinketPick', maxPerRow: 1, atLeast: 1 },
  },
  feeding: {
    goalShare: 0.25,
    startCluster: { first: 260, later: 80 },
    startClusterRadius: { first: 45, later: 60 },
    // Four stages: the start Room, then early, middle and late rows (a Floor with two middle rows
    // skips the early one). The House's Hazards come in by size, so each row has some the Bunny can
    // already break (the Bunny hurts a Hazard from a third of its mass size, breaks it in a few
    // Dashes from about 60 %) and some to keep away from until later: Lint Roller 7 cm and Spray
    // Bottle 8 cm, Mop 15, Roomba 17 (a flat puck: the mass of a ball about 13 cm), Broom 26,
    // Upright Vacuum 30.
    stages: [
      // The start Room (its own table below brings the teaching Hazard first): a Roomba to avoid,
      // or chip at once the Bunny nears the Doors' maximum (from about 4.3 cm, 20+ Dashes).
      { scatterPerM2: 16, hazards: { budget: [1, 1], interval: [14, 12], types: { roomba: { weight: 1, max: 1 } } }, graceSeconds: 12 },
      // Early rows (the Bunny from 3 cm): the small Hazards it soon breaks, a Roomba it still avoids.
      { scatterPerM2: 16, hazards: { budget: [1, 2], interval: [12, 10], types: { roomba: { weight: 1, max: 1 }, lint_roller: { weight: 1, max: 1 }, spray_bottle: { weight: 1, max: 1 } } }, graceSeconds: 10 },
      // Middle rows: Roombas and Mops become breakable; the Broom joins.
      { scatterPerM2: 16, hazards: { budget: [2, 2], interval: [10, 8], types: { roomba: { weight: 2, max: 1 }, mop: { weight: 1, max: 1 }, lint_roller: { weight: 1, max: 1 }, spray_bottle: { weight: 1, max: 1 }, broom: { weight: 1, max: 1 } } }, graceSeconds: 8 },
      // The row before the Boss Room (from 8 cm on a short Floor): Roombas and Mops to hunt, the
      // Broom to break once the Bunny passes about 14 cm. The Upright Vacuum (30 cm, its 170 cm
      // cone filling a Room) comes only in an Ambush wave here, and roams the Boss Room.
      { scatterPerM2: 16, hazards: { budget: [2, 3], interval: [10, 8], types: { roomba: { weight: 2, max: 1 }, mop: { weight: 1, max: 1 }, broom: { weight: 1, max: 1 }, lint_roller: { weight: 1, max: 1 }, spray_bottle: { weight: 1, max: 1 } } }, graceSeconds: 8 },
    ],
    // "Same size, one Dash" (docs/design.md, "Reading it at a glance"): a Micro Roomba the Bunny's
    // size comes first, then the Roomba to keep away from.
    startHazards: { first: ['micro_roomba'], budget: [2, 2], interval: [14, 12], types: { roomba: { weight: 1, max: 1 } } },
  },
  ambush: {
    firstWaveSeconds: 4,
    gapSeconds: 3,
    // As `feeding.stages` (Ambush Rooms come from the second middle row on, so the later ones).
    stages: [
      { waves: [{ seconds: 15, hazards: { roomba: 1 } }, { seconds: 15, hazards: { roomba: 1 } }, { seconds: 18, hazards: { roomba: 2 } }] },
      { waves: [{ seconds: 15, hazards: { roomba: 1 } }, { seconds: 15, hazards: { lint_roller: 1, spray_bottle: 1 } }, { seconds: 18, hazards: { roomba: 2 } }] },
      { waves: [{ seconds: 15, hazards: { roomba: 1, lint_roller: 1 } }, { seconds: 18, hazards: { mop: 1, spray_bottle: 1 } }, { seconds: 20, hazards: { roomba: 1, broom: 1 } }] },
      { waves: [{ seconds: 15, hazards: { roomba: 1, mop: 1 } }, { seconds: 18, hazards: { upright_vacuum: 1, spray_bottle: 1 } }, { seconds: 20, hazards: { roomba: 1, broom: 1 } }] },
    ],
  },
  quietHazards: { budget: [0, 0], interval: [10, 10], types: {} },
  boss: {
    name: 'The House',
    // The whole House, for a Bunny that arrives from 22 cm. Stocked so a Bunny shrunk to the Room's
    // Core (0.6 × 22 cm) can grow back to where its Dash hurts the Robo-Vac 9000 (from about 26 cm,
    // `dashReachRadius`), with some to spare: otherwise a small Bunny could neither hurt it nor die.
    // The scatter is the boss parity lever on the outgrow side (BOSS_PARITY): 1400 → 1200 in slice 12.
    debris: { tiers: [3, 5], initialScatter: 1200, startCluster: 150, startClusterRadius: 250, reach: { from: 22, to: 31, fromCore: true } },
    // Besides the boss and its minis: a Roomba, breakable from the Doors' 22 cm. The Upright Vacuum
    // left in slice 12: its cone landed most of the hits on a Bunny growing the boss out.
    hazards: { budget: [1, 1], interval: [14, 12], types: { roomba: { weight: 1, max: 1 } } },
    graceSeconds: 8,
  },
};
