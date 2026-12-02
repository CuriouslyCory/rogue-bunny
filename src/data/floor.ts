/**
 * The House Floor (docs/design.md, "Run structure" and "Rooms (the House)"). Slice 1's tracer is a
 * fixed sequence: Room A → Room B → Boss Room, one Door each. Every number is a starting value to
 * tune with `pnpm sim`; slice 2 replaces the fixed sequence with a seeded Floor graph.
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
}

/** One Room of the Floor. */
export interface FloorRoomDef {
  readonly id: string;
  /** Shown in the HUD. */
  readonly name: string;
  readonly kind: 'feeding' | 'boss';
  /** Room template, size (cm, wall centre lines) and the wall its Door is in (not for the Boss Room: the whole House). */
  readonly template?: IndoorRoomType;
  readonly width?: number;
  readonly depth?: number;
  readonly doorSide?: WallSide;
  /** The Room's Door (its way out). The Boss Room's Door is the front door, with no maximum. */
  readonly door: FitWindow;
  /** Feeding goal: absorb this share of the Room's edible Debris volume at entry (Debris a Bunny inside the Door's window could absorb). */
  readonly goalShare?: number;
  /** Debris profile while in this Room (the spawner's Tier band and densities). */
  readonly debris?: RoomDebris;
  /** Hazard director table while in this Room (replaces `DIRECTOR.tiers`), and its grace period (s). */
  readonly hazards: TierSpawnTable;
  readonly graceSeconds: number;
}

export interface FloorDef {
  readonly id: string;
  readonly rooms: readonly FloorRoomDef[];
}

/** The tracer Floor: two Feeding Rooms, then the Boss Room (the whole House). */
export const TRACER_FLOOR: FloorDef = {
  id: 'house_tracer',
  rooms: [
    {
      id: 'room_a',
      name: 'Living room',
      kind: 'feeding',
      template: 'living',
      width: 680,
      depth: 420,
      doorSide: 'e',
      door: { min: 3, max: 4.8 },
      goalShare: 0.25,
      debris: { tiers: [1, 2], initialScatter: 420, startCluster: 260, startClusterRadius: 45 },
      // Roombas roam the first Room: too big to break yet, so they are to be avoided.
      hazards: { budget: [1, 1], interval: [14, 12], types: { roomba: { weight: 1, max: 1 } } },
      graceSeconds: 12,
    },
    {
      id: 'room_b',
      name: 'Kitchen',
      kind: 'feeding',
      template: 'kitchen',
      width: 660,
      depth: 440,
      doorSide: 'n',
      // Its maximum lets the Bunny into the Boss Room big enough to hurt the boss (from about 80 % of its size).
      door: { min: 22, max: 35.2 },
      goalShare: 0.25,
      debris: { tiers: [2, 4], initialScatter: 520, startCluster: 80, startClusterRadius: 60 },
      // By the end of this Room the Bunny can break them (from about 55 % of a Roomba's size).
      hazards: { budget: [1, 2], interval: [10, 8], types: { roomba: { weight: 1, max: 2 } } },
      graceSeconds: 8,
    },
    {
      id: 'boss',
      name: 'The House',
      kind: 'boss',
      door: { min: 0, max: Infinity },
      // The whole House, stocked for a Bunny that arrives at 22–35 cm.
      debris: { tiers: [3, 5], initialScatter: 1400, startCluster: 150, startClusterRadius: 250 },
      hazards: { budget: [1, 1], interval: [14, 12], types: { roomba: { weight: 1, max: 1 } } },
      graceSeconds: 8,
    },
  ],
};
