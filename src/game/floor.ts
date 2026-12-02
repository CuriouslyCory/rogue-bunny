/**
 * Floor state (docs/design.md, "Run structure"): the seeded Floor graph (src/world/floorGraph.ts),
 * the path taken through it, the current Room's goal progress and whether its doorway is open. One
 * value inside `Run` (`run.floor`, null for a Run started past the House or moved on by the
 * cheats), changed only through the Run's Room methods (`Run.enterRoom`, `Run.passDoor`,
 * `Run.reachDoor`) and the `door` System.
 *
 * A Room has one doorway. It opens once the Room goal is met (Feeding: absorb `goalShare` of the
 * Debris volume the Room was populated with; Ambush: its waves are over; the Lint Trader's Room
 * and a Stash have none) and the Bunny is big enough to push one of its Doors (the smallest
 * minimum, `window.min`); it then stays open. Meeting the goal gives the Room's reward
 * (`Run.rewardRoom`, the `roomGoal` System). Rolling into it (or the HUD's skip
 * button) brings up the Floor map, where the player picks one of the Room's 2–3 Doors; going
 * through compacts any size above that Door's maximum (the surplus) into Lint (`run.currency`,
 * src/data/currency.ts) and enters the Room it leads into. A Lint Trader's Room holds the stall
 * (`trader`, src/game/trader.ts). The Boss Room's way out is the front door: it opens when the boss
 * falls (`Run.clearArea`) and going through wins the Run.
 */
import type { FitWindow } from '../data/floor';
import { itemKey, type TraderOffer } from './trader';
import { formatLength } from '../data/units';
import { validPathPrefix, windowTop, type FloorDoor, type FloorGraph, type FloorNode } from '../world/floorGraph';

/** What a snapshot keeps of the Floor (src/game/snapshot.ts); the graph is rebuilt from the seed. */
export interface FloorSnapshot {
  /** Node indexes of the Rooms entered, from the start Room (0) to the current one. */
  path: number[];
  /** Progress towards the Room goal and what meets it (Feeding: Debris volume; Ambush: waves over). */
  goalProgress: number;
  goalTarget: number;
  /** The Room's doorway was opened (it stays open). */
  doorOpen: boolean;
  /** The Room's reward was given (its Perk drafts are in the snapshot's pending drafts). */
  rewarded: boolean;
  /** Paying the Lint Trader with mass left the Bunny below the Doors' minimum (`Floor.regrow`). */
  regrow?: boolean;
  /** The Room's Core (real cm, `bunny.coreRealRadius`): set on entry from the Bunny's size then, so not rebuilt from the seed. */
  core?: number;
  /** A Lint Trader's Room: its stall, as item keys (src/game/trader.ts `itemKey`) and whether each sold. */
  trader?: { item: string; sold: boolean }[];
}

/**
 * An Ambush's waves (`FloorRoomDef.waves`): a wait (`firstWaveSeconds`, then `gapSeconds` between
 * waves), then wave `wave` for its `seconds`, ending early once the Hazards it brought are all gone
 * (broken or outgrown). Not saved: a resumed Ambush starts again at the first wave not yet over.
 */
export interface AmbushState {
  /** The wave on, or the next one (= the waves over, `Floor.goalProgress`). */
  wave: number;
  phase: 'wait' | 'wave';
  /** Seconds left in the wait or the wave. */
  timer: number;
  /** The Hazard director has spawned this wave's Hazards (headless Runs without Hazards never do: the wave just runs its time). */
  spawned: boolean;
  /** Ids of the Hazards this wave brought. */
  hazardIds: number[];
}

export class Floor {
  /** Node indexes of the Rooms entered, start Room first; the last is the current Room. */
  path: number[] = [0];
  /** Progress towards this Room's goal: Debris volume absorbed (Σ mass × size³) in a Feeding Room, waves over in an Ambush. */
  goalProgress = 0;
  /** What meets the goal (set when the Room is populated; 0: no goal, as in the Lint Trader's Room and a Stash). */
  goalTarget = 0;
  /** The current Room's doorway has opened (latched). */
  doorOpen = false;
  /** The current Room's reward has been given (`Run.rewardRoom`, once its goal is met). */
  rewarded = false;
  /** An Ambush's waves (null in any other Room). */
  ambush: AmbushState | null = null;
  /** The Bunny is touching the open doorway (`Run.reachDoor` emits doorReached when this turns on). */
  atDoor = false;
  /**
   * Paying the Lint Trader with mass left the Bunny below the Doors' minimum: until it grows back to
   * it (the `door` System clears this), no Door takes it, even with the doorway open (`canTake`).
   */
  regrow = false;
  /** A Lint Trader's Room: the stall's offers (stocked on entry by `Run.enterRoom`); null elsewhere. */
  trader: TraderOffer[] | null = null;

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
    return windowTop(this.graph.plan, this.window);
  }

  /**
   * The minimum (real cm) of the Doors into the current Room's row, the Door the Bunny came in by
   * (every Door into a row has the same window); Infinity for the start Room. The Room's Core is
   * set from it (`roomCore`).
   */
  get entryMin(): number {
    return this.row > 0 ? this.graph.windows[this.row]!.min : Infinity;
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
   * by a hit can still leave through the Doors at that minimum). Not after paying the Lint Trader
   * with mass took it below that minimum (`regrow`): it has to grow back first.
   */
  canTake(i: number, realRadius: number): boolean {
    const d = this.doors[i];
    return !!d && (realRadius >= d.window.min || (!this.regrow && d.window.min <= this.window.min));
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
    this.rewarded = false;
    this.ambush = null;
    this.regrow = false;
    this.trader = null;
  }

  /** Starts an Ambush's waves in the current Room at wave `from` (the waves already over), after the first wait. */
  startAmbush(from = 0): void {
    const waves = this.room.waves ?? [];
    this.goalTarget = waves.length;
    this.goalProgress = Math.min(waves.length, Math.max(0, Math.round(from)));
    this.ambush = { wave: this.goalProgress, phase: 'wait', timer: this.graph.plan.ambush.firstWaveSeconds, spawned: false, hazardIds: [] };
  }

  /** Puts back a saved path: its longest start that walks the graph from the start Room. */
  restorePath(path: readonly number[]): void {
    this.path = validPathPrefix(this.graph, path);
  }

  toSnapshot(): FloorSnapshot {
    return {
      path: [...this.path],
      goalProgress: this.goalProgress,
      goalTarget: this.goalTarget,
      doorOpen: this.doorOpen,
      rewarded: this.rewarded,
      ...(this.regrow ? { regrow: true } : {}),
      ...(this.trader ? { trader: this.trader.map((o) => ({ item: itemKey(o.item), sold: o.sold })) } : {}),
    };
  }
}

/** Pure: a Room's doorway opens once the goal is met and the Bunny (real radius, cm) is at least the window's minimum. */
export function doorOpens(goalMet: boolean, realRadius: number, window: FitWindow): boolean {
  return goalMet && realRadius >= window.min;
}

/** "3 cm–4.8 cm", or "from 22 cm" for a window with no maximum. */
export function formatWindow(w: FitWindow): string {
  return Number.isFinite(w.max) ? `${formatLength(w.min)}–${formatLength(w.max)}` : `from ${formatLength(w.min)}`;
}
