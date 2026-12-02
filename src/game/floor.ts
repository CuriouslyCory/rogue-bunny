/**
 * Floor state (docs/design.md, "Run structure"): which Room of the Floor the Run is in, the Room
 * goal's progress and whether its Door is open. One value inside `Run` (`run.floor`, null for a Run
 * started past the House or moved on by the cheats), changed only through the Run's Room methods
 * (`Run.enterRoom`, `Run.passDoor`) and the `door` System.
 *
 * Slice 1 plays a fixed Floor (`TRACER_FLOOR`): Room A → Room B → Boss Room. A Feeding Room's Door
 * opens once its goal is met (absorb `goalShare` of the Debris volume the Room was populated with)
 * and the Bunny is big enough to push it (`door.min`); it then stays open. Going through sheds any
 * size above `door.max` (slice 4 turns that surplus into Lint). The Boss Room's Door is the front
 * door: it opens when the boss falls (`Run.clearArea`) and going through wins the Run.
 */
import type { FitWindow, FloorDef, FloorRoomDef } from '../data/floor';

/** What a snapshot keeps of the Floor (src/game/snapshot.ts). */
export interface FloorSnapshot {
  /** Index of the current Room in the Floor's `rooms`. */
  room: number;
  /** Debris volume absorbed towards the Room goal, and the volume that meets it. */
  goalProgress: number;
  goalTarget: number;
  /** The Room's Door was opened (it stays open). */
  doorOpen: boolean;
}

export class Floor {
  /** Index of the current Room. */
  roomIndex = 0;
  /** Debris volume (Σ mass × size³) absorbed in this Room towards its goal. */
  goalProgress = 0;
  /** Volume that meets the goal (set when the Room is populated; 0: no goal). */
  goalTarget = 0;
  /** The current Room's Door has opened (latched). */
  doorOpen = false;

  constructor(readonly def: FloorDef) {}

  get room(): FloorRoomDef {
    return this.def.rooms[this.roomIndex]!;
  }

  get roomCount(): number {
    return this.def.rooms.length;
  }

  get isBossRoom(): boolean {
    return this.room.kind === 'boss';
  }

  /** The current Room's Door fit window (real cm). */
  get window(): FitWindow {
    return this.room.door;
  }

  /** The Room goal is met (always, for a Room without one). */
  get goalMet(): boolean {
    return this.goalProgress >= this.goalTarget;
  }

  /** 0..1 of the Room goal. */
  get goalFraction(): number {
    return this.goalTarget > 0 ? Math.min(1, this.goalProgress / this.goalTarget) : 1;
  }

  /** Starts Room `index` (progress cleared, Door shut). */
  enter(index: number): void {
    this.roomIndex = Math.max(0, Math.min(this.def.rooms.length - 1, index));
    this.goalProgress = 0;
    this.goalTarget = 0;
    this.doorOpen = false;
  }

  toSnapshot(): FloorSnapshot {
    return { room: this.roomIndex, goalProgress: this.goalProgress, goalTarget: this.goalTarget, doorOpen: this.doorOpen };
  }
}

/** Pure: a Feeding Room's Door opens once the goal is met and the Bunny (real radius, cm) is at least the window's minimum. */
export function doorOpens(goalMet: boolean, realRadius: number, window: FitWindow): boolean {
  return goalMet && realRadius >= window.min;
}
