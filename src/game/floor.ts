/**
 * Floor state (docs/design.md, "Run structure"): the seeded Floor graph (src/world/floorGraph.ts),
 * the path taken through it, the current Room's goal progress and whether its doorway is open. One
 * value inside `Run` (`run.floor`, null for a Run started past the House or moved on by the
 * cheats), changed only through the Run's Room methods (`Run.enterRoom`, `Run.passDoor`,
 * `Run.reachDoor`) and the `door` System.
 *
 * A Feeding Room has one doorway. It opens once the Room goal is met (absorb `goalShare` of the
 * Debris volume the Room was populated with) and the Bunny is big enough to push one of its Doors
 * (the smallest minimum, `window.min`); it then stays open. Rolling into it (or the HUD's skip
 * button) brings up the Floor map, where the player picks one of the Room's 2–3 Doors; going
 * through sheds any size above that Door's maximum (slice 4 turns that surplus into Lint) and
 * enters the Room it leads into. The Boss Room's way out is the front door: it opens when the boss
 * falls (`Run.clearArea`) and going through wins the Run.
 */
import type { FitWindow } from '../data/floor';
import { formatLength } from '../data/units';
import { validPathPrefix, type FloorDoor, type FloorGraph, type FloorNode } from '../world/floorGraph';

/** What a snapshot keeps of the Floor (src/game/snapshot.ts); the graph is rebuilt from the seed. */
export interface FloorSnapshot {
  /** Node indexes of the Rooms entered, from the start Room (0) to the current one. */
  path: number[];
  /** Debris volume absorbed towards the Room goal, and the volume that meets it. */
  goalProgress: number;
  goalTarget: number;
  /** The Room's doorway was opened (it stays open). */
  doorOpen: boolean;
}

export class Floor {
  /** Node indexes of the Rooms entered, start Room first; the last is the current Room. */
  path: number[] = [0];
  /** Debris volume (Σ mass × size³) absorbed in this Room towards its goal. */
  goalProgress = 0;
  /** Volume that meets the goal (set when the Room is populated; 0: no goal). */
  goalTarget = 0;
  /** The current Room's doorway has opened (latched). */
  doorOpen = false;
  /** The Bunny is touching the open doorway (`Run.reachDoor` emits doorReached when this turns on). */
  atDoor = false;

  constructor(readonly graph: FloorGraph) {}

  /** Node index of the current Room. */
  get roomIndex(): number {
    return this.path[this.path.length - 1]!;
  }

  get node(): FloorNode {
    return this.graph.nodes[this.roomIndex]!;
  }

  get room(): FloorNode['room'] {
    return this.node.room;
  }

  /** Rooms on the map (the Boss Room is the last node). */
  get roomCount(): number {
    return this.graph.nodes.length;
  }

  /** The current Room's row (0: the start Room) and the number of rows (the last is the Boss Room's). */
  get row(): number {
    return this.node.row;
  }

  get rowCount(): number {
    return this.graph.rows.length;
  }

  get isBossRoom(): boolean {
    return this.room.kind === 'boss';
  }

  /** The current Room's Doors (none in the Boss Room). */
  get doors(): readonly FloorDoor[] {
    return this.node.doors;
  }

  /**
   * The span of the current Room's Doors (real cm): the smallest minimum (what opens the doorway)
   * and the largest maximum. The Boss Room's front door has no window: `{ 0, Infinity }`.
   */
  get window(): FitWindow {
    const doors = this.doors;
    if (doors.length === 0) return { min: 0, max: Infinity };
    let min = Infinity;
    let max = 0;
    for (const d of doors) {
      min = Math.min(min, d.window.min);
      max = Math.max(max, d.window.max);
    }
    return { min, max };
  }

  /**
   * Largest Debris size class the Room goal counts on (real cm of Bunny radius): the Doors' largest
   * maximum, or for Doors with none (into the Boss Room) their minimum × the plan's window width.
   */
  get goalRadius(): number {
    const w = this.window;
    return Number.isFinite(w.max) ? w.max : w.min * this.graph.plan.windowWidth;
  }

  /** The Room goal is met (always, for a Room without one). */
  get goalMet(): boolean {
    return this.goalProgress >= this.goalTarget;
  }

  /** 0..1 of the Room goal. */
  get goalFraction(): number {
    return this.goalTarget > 0 ? Math.min(1, this.goalProgress / this.goalTarget) : 1;
  }

  /**
   * Door `i` of the current Room takes a Bunny of `realRadius` (cm): it is big enough to push it, or
   * the Door's minimum is the one that opened the doorway (the doorway stays open, so a Bunny shrunk
   * by a hit can still leave through the Doors at that minimum).
   */
  canTake(i: number, realRadius: number): boolean {
    const d = this.doors[i];
    return !!d && (realRadius >= d.window.min || d.window.min <= this.window.min);
  }

  /** The first Door (left to right) that takes a Bunny of `realRadius`, or -1. */
  firstDoorFor(realRadius: number): number {
    return this.doors.findIndex((_, i) => this.canTake(i, realRadius));
  }

  /** Starts Room `index` (appended to the path; progress cleared, doorway shut). */
  enter(index: number): void {
    const i = Math.max(0, Math.min(this.graph.nodes.length - 1, index));
    if (i !== this.roomIndex) this.path.push(i);
    this.goalProgress = 0;
    this.goalTarget = 0;
    this.doorOpen = false;
    this.atDoor = false;
  }

  /** Puts back a saved path: its longest start that walks the graph from the start Room. */
  restorePath(path: readonly number[]): void {
    this.path = validPathPrefix(this.graph, path);
  }

  toSnapshot(): FloorSnapshot {
    return { path: [...this.path], goalProgress: this.goalProgress, goalTarget: this.goalTarget, doorOpen: this.doorOpen };
  }
}

/** Pure: a Feeding Room's doorway opens once the goal is met and the Bunny (real radius, cm) is at least the window's minimum. */
export function doorOpens(goalMet: boolean, realRadius: number, window: FitWindow): boolean {
  return goalMet && realRadius >= window.min;
}

/** "3 cm–4.8 cm", or "from 22 cm" for a window with no maximum. */
export function formatWindow(w: FitWindow): string {
  return Number.isFinite(w.max) ? `${formatLength(w.min)}–${formatLength(w.max)}` : `from ${formatLength(w.min)}`;
}
