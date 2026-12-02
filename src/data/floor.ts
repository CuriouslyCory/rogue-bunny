/**
 * The House Floor (docs/design.md, "Run structure", "Fit windows" and "Rooms (the House)"): the plan
 * a seeded Floor graph is drawn from (src/world/floorGraph.ts). Every number is a starting value to
 * tune with `pnpm sim`.
 */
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
   */
  readonly reach?: { readonly from: number; readonly to: number };
}

/** A Room's type (docs/design.md, "Rooms (the House)"). Slice 3 adds Ambush, Lint Trader and Stash. */
export type RoomKind = 'feeding' | 'boss';

/** What a Room gives for meeting its goal, as the map shows it. */
export type RewardId = 'mass' | 'floorCleared';

export interface RoomKindDef {
  readonly name: string;
  readonly icon: string;
  /** What opens its Doors, for the map. */
  readonly goal: string;
}

export const ROOM_KINDS: Record<RoomKind, RoomKindDef> = {
  feeding: { name: 'Feeding', icon: '🍪', goal: 'Absorb a share of its Debris' },
  boss: { name: 'Boss', icon: '☠', goal: 'Break or outgrow HOMEBASE' },
};

export interface RewardDef {
  readonly name: string;
  readonly icon: string;
}

export const ROOM_REWARDS: Record<RewardId, RewardDef> = {
  // A Feeding Room pays in the Debris it holds (Perks still come from Tier-ups until slice 3).
  mass: { name: 'Mass', icon: '◍' },
  floorCleared: { name: 'Floor cleared', icon: '★' },
};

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
  /** Debris profile while in this Room (the spawner's Tier band and densities). */
  readonly debris?: RoomDebris;
  /** Hazard director table while in this Room (replaces `DIRECTOR.tiers`), and its grace period (s). */
  readonly hazards: TierSpawnTable;
  readonly graceSeconds: number;
}

/** A room template a Feeding Room can be built from, with its name and size (cm). */
export interface FloorTemplate {
  readonly template: IndoorRoomType;
  readonly name: string;
  readonly width: number;
  readonly depth: number;
}

/** A Feeding Room's Debris density, Hazards and grace period, by how far along the Floor it is. */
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
  /** Feeding Rooms are drawn from these (no template twice in a row while there are enough). */
  readonly templates: readonly FloorTemplate[];
  readonly feeding: {
    readonly goalShare: number;
    /** Small Debris around the entry spot: the start Room's (a Bunny the size of a speck), then every later Room's. */
    readonly startCluster: { readonly first: number; readonly later: number };
    readonly startClusterRadius: { readonly first: number; readonly later: number };
    /** By how far along the Floor the Room's row is (the first at the start Room, the last at the row before the Boss Room). */
    readonly stages: readonly FeedingStage[];
  };
  readonly boss: {
    readonly name: string;
    readonly debris: RoomDebris;
    readonly hazards: TierSpawnTable;
    readonly graceSeconds: number;
  };
}

/** The House: 7–9 Rooms in 4–5 rows, Feeding Rooms from the House's room templates, the whole House as the Boss Room. */
export const HOUSE_FLOOR: FloorPlan = {
  id: 'house',
  rooms: [7, 9],
  middleRows: [2, 3],
  roomsPerRow: [2, 3],
  doorsPerRoom: [2, 3],
  // The Boss Room's Doors open from 22 cm and have no maximum; the Room before it is stocked to about 35 cm (1.6×), big enough to hurt the boss (from about 80 % of its size).
  growth: { firstMin: 3, bossMin: 22 },
  windowWidth: 1.6,
  templates: [
    { template: 'living', name: 'Living room', width: 680, depth: 420 },
    { template: 'kitchen', name: 'Kitchen', width: 660, depth: 440 },
    { template: 'bedroom', name: 'Bedroom', width: 600, depth: 460 },
    { template: 'bathroom', name: 'Bathroom', width: 520, depth: 420 },
    { template: 'hallway', name: 'Hallway', width: 860, depth: 340 },
  ],
  feeding: {
    goalShare: 0.25,
    startCluster: { first: 260, later: 80 },
    startClusterRadius: { first: 45, later: 60 },
    stages: [
      // Roombas roam the first Rooms: too big to break yet, so they are to be avoided.
      { scatterPerM2: 16, hazards: { budget: [1, 1], interval: [14, 12], types: { roomba: { weight: 1, max: 1 } } }, graceSeconds: 12 },
      // Later the Bunny can break them (from about 55 % of a Roomba's size).
      { scatterPerM2: 16, hazards: { budget: [1, 2], interval: [10, 8], types: { roomba: { weight: 1, max: 2 } } }, graceSeconds: 8 },
    ],
  },
  boss: {
    name: 'The House',
    // The whole House, stocked for a Bunny that arrives from 22 cm.
    debris: { tiers: [3, 5], initialScatter: 1400, startCluster: 150, startClusterRadius: 250 },
    hazards: { budget: [1, 1], interval: [14, 12], types: { roomba: { weight: 1, max: 1 } } },
    graceSeconds: 8,
  },
};
