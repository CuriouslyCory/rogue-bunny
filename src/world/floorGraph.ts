/**
 * Seeded Floor graph (docs/design.md, "Run structure" and "Fit windows"). Pure data (no three.js):
 * the same seed and plan give the same graph, so a saved Run keeps only the path it took.
 *
 * A Floor is rows of Rooms: one start Room, 2–3 middle rows of 2–3 Rooms, then the Boss Room,
 * 7–9 Rooms in all (`FloorPlan`). Every Room offers 2–3 Doors into the next row (all of it when the
 * row is smaller; one Door into the Boss Room), and every Room past the start has a Door leading
 * in. A Door belongs to the Room it leads into: its window is that row's (the growth curve steps up
 * row by row; the Boss Room's Doors have no maximum), and the map shows that Room's type and reward
 * on it. Nodes are numbered row by row, so the start Room is node 0 and the Boss Room the last.
 * The start Room is Feeding; middle-row Rooms are Feeding, Ambush, Lint Trader or Stash
 * (`drawRoomKinds`), all built from the room templates and stocked alike.
 */
import { Rng } from '../core/rng';
import { tierForRadius } from '../data/tiers';
import { HOUSE_FLOOR, type FitWindow, type FloorPlan, type FloorRoomDef, type RoomKind } from '../data/floor';
import type { WallSide } from './rooms';

/** A Door out of a Room: the node it leads into and its fit window. */
export interface FloorDoor {
  readonly to: number;
  readonly window: FitWindow;
}

/** One Room of the graph. */
export interface FloorNode {
  /** Index in `FloorGraph.nodes`. */
  readonly index: number;
  readonly row: number;
  /** Position in its row, left to right on the map. */
  readonly col: number;
  readonly room: FloorRoomDef;
  /** Doors into the next row, left to right (none from the Boss Room: its way out is the front door). */
  readonly doors: readonly FloorDoor[];
}

export interface FloorGraph {
  readonly plan: FloorPlan;
  readonly seed: string;
  readonly nodes: readonly FloorNode[];
  /** Node indexes per row, left to right. Row 0 is the start Room, the last row the Boss Room. */
  readonly rows: readonly (readonly number[])[];
  /** Fit window of the Doors into each row (row 0, the start, has none: `{ min: 0, max: Infinity }`). */
  readonly windows: readonly FitWindow[];
}

const SIDES: readonly WallSide[] = ['n', 's', 'e', 'w'];
const OPEN: FitWindow = { min: 0, max: Infinity };

/** The top of a fit window: its maximum, or for one with none (the Boss Room's) its minimum × the plan's window width. */
export function windowTop(plan: FloorPlan, w: FitWindow): number {
  return Number.isFinite(w.max) ? w.max : w.min * plan.windowWidth;
}

/** Every row-size vector the plan allows: 2–3 middle rows of 2–3 Rooms, 7–9 Rooms in all. */
export function rowShapes(plan: FloorPlan): number[][] {
  const out: number[][] = [];
  const [lo, hi] = plan.roomsPerRow;
  const grow = (prefix: number[], rows: number) => {
    if (prefix.length === rows) {
      const total = 2 + prefix.reduce((a, b) => a + b, 0);
      if (total >= plan.rooms[0] && total <= plan.rooms[1]) out.push(prefix);
      return;
    }
    for (let n = lo; n <= hi; n++) grow([...prefix, n], rows);
  };
  for (let m = plan.middleRows[0]; m <= plan.middleRows[1]; m++) grow([], m);
  return out;
}

/** Door windows per row for a Floor whose Boss Room is row `bossRow`: geometric from `firstMin` (row 1) to `bossMin` (the Boss Room). */
export function rowWindows(plan: FloorPlan, bossRow: number): FitWindow[] {
  const { firstMin, bossMin } = plan.growth;
  const out: FitWindow[] = [OPEN];
  for (let r = 1; r <= bossRow; r++) {
    const t = bossRow > 1 ? (r - 1) / (bossRow - 1) : 1;
    const min = Math.round(firstMin * (bossMin / firstMin) ** t * 10) / 10;
    out.push({ min, max: r === bossRow ? Infinity : Math.round(min * plan.windowWidth * 10) / 10 });
  }
  return out;
}

/**
 * Which nodes of the next row (size `next`) each node of this row (size `here`) has Doors to:
 * a contiguous run of 2–3 around its place in the row, the first starting at the left end and the
 * last ending at the right end, so every node of the next row (at most 3) has a Door leading in.
 */
function doorRuns(rng: Rng, plan: FloorPlan, here: number, next: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < here; i++) {
    // A lone Room (the start) opens onto the whole next row.
    const k = here === 1 ? next : Math.min(next, rng.int(plan.doorsPerRoom[0], plan.doorsPerRoom[1]));
    const centre = here > 1 ? (i / (here - 1)) * (next - 1) : (next - 1) / 2;
    let lo = Math.round(centre - (k - 1) / 2 + (rng.next() - 0.5) * 0.5);
    if (i === 0) lo = 0;
    if (i === here - 1) lo = next - k;
    lo = Math.max(0, Math.min(next - k, lo));
    out.push([lo, lo + k - 1]);
  }
  return out;
}

/** The stage for a row `t` of the way from the start Room (0) to the row before the Boss Room (1). */
function stageAt<T>(stages: readonly T[], t: number): T {
  return stages[Math.min(stages.length - 1, Math.floor(t * stages.length))]!;
}

type MiddleKind = Exclude<RoomKind, 'boss'>;

/**
 * Each Room's type, row by row (`plan.kinds`): the start Room is Feeding and the last row the Boss
 * Room; every middle-row Room is a weighted draw among the types its row allows (`minRow`,
 * `maxPerRow`, `apartRows`), then Feeding Rooms are turned into any type the Floor has fewer of
 * than its `atLeast`. Its own seeded stream, so the Floor's shape and Doors don't depend on it.
 */
export function drawRoomKinds(seed: string | number, plan: FloorPlan, shape: readonly number[]): RoomKind[][] {
  const rng = new Rng(`${seed}:floor:${plan.id}:kinds`);
  const bossRow = shape.length - 1;
  const kinds: RoomKind[][] = shape.map((_, row) => (row === 0 ? ['feeding'] : row === bossRow ? ['boss'] : []));
  const ids = Object.keys(plan.kinds) as MiddleKind[];
  const allows = (k: MiddleKind, row: number): boolean => {
    const r = plan.kinds[k];
    if (row < (r.minRow ?? 1)) return false;
    if (r.maxPerRow !== undefined && kinds[row]!.filter((x) => x === k).length >= r.maxPerRow) return false;
    return !r.apartRows || !(kinds[row - 1]!.includes(k) || kinds[row + 1]!.includes(k));
  };
  for (let row = 1; row < bossRow; row++) {
    for (let col = 0; col < shape[row]!; col++) {
      kinds[row]!.push(rng.weighted(ids.filter((k) => allows(k, row)), (k) => plan.kinds[k].weight) ?? 'feeding');
    }
  }
  for (const k of ids) {
    const want = plan.kinds[k].atLeast ?? 0;
    while (kinds.flat().filter((x) => x === k).length < want) {
      const spots: Array<[number, number]> = [];
      for (let row = 1; row < bossRow; row++) {
        if (!allows(k, row)) continue;
        kinds[row]!.forEach((x, col) => x === 'feeding' && spots.push([row, col]));
      }
      if (spots.length === 0) break;
      const [row, col] = rng.pick(spots);
      kinds[row]![col] = k;
    }
  }
  return kinds;
}

export function generateFloorGraph(seed: string | number, plan: FloorPlan = HOUSE_FLOOR): FloorGraph {
  const rng = new Rng(`${seed}:floor:${plan.id}`);
  const shape = [1, ...rng.pick(rowShapes(plan)), 1];
  const bossRow = shape.length - 1;
  const windows = rowWindows(plan, bossRow);

  const rows: number[][] = [];
  let next = 0;
  for (const n of shape) rows.push(Array.from({ length: n }, () => next++));

  // Templates: shuffled per row so a row never repeats one while there are enough.
  const rooms: FloorRoomDef[] = [];
  const f = plan.feeding;
  const kinds = drawRoomKinds(seed, plan, shape);
  shape.forEach((n, row) => {
    if (row === bossRow) {
      const b = plan.boss;
      rooms.push({ id: 'boss', name: b.name, kind: 'boss', reward: 'floorCleared', debris: b.debris, hazards: b.hazards, graceSeconds: b.graceSeconds });
      return;
    }
    const pool = rng.shuffle([...plan.templates]);
    // The Room is stocked so a Bunny entering at its row's minimum (the start Room at a speck's
    // size) can grow to the top of the next row's window: the next minimum with room to spare.
    const entry = row === 0 ? 1 : windows[row]!.min;
    const tiers: [number, number] = [tierForRadius(entry).index, tierForRadius(windows[row + 1]!.min).index];
    const along = row / (bossRow - 1);
    const stage = stageAt(f.stages, along);
    for (let col = 0; col < n; col++) {
      const first = row === 0;
      // The start Room is always the Living room: the Bunny wakes up under its couch (the intro's stage).
      const t = first ? plan.startTemplate : pool[col % pool.length]!;
      const kind = kinds[row]![col] as MiddleKind;
      rooms.push({
        id: `r${row}_${col}`,
        name: t.name,
        kind,
        reward: plan.kinds[kind].reward,
        template: t.template,
        width: t.width,
        depth: t.depth,
        doorSide: rng.pick(SIDES),
        ...(kind === 'feeding' ? { goalShare: f.goalShare } : {}),
        ...(kind === 'ambush' ? { waves: stageAt(plan.ambush.stages, along).waves } : {}),
        debris: {
          tiers,
          initialScatter: Math.round((stage.scatterPerM2 * t.width * t.depth) / 1e4),
          startCluster: first ? f.startCluster.first : f.startCluster.later,
          startClusterRadius: first ? f.startClusterRadius.first : f.startClusterRadius.later,
          // The Lint Trader's Room is stocked from the Core: a Bunny that paid with mass down to it can grow back.
          reach: { from: entry, to: windowTop(plan, windows[row + 1]!), ...(kind === 'trader' ? { fromCore: true } : {}) },
        },
        hazards: kind === 'ambush' || kind === 'trader' ? plan.quietHazards : first ? (f.startHazards ?? stage.hazards) : stage.hazards,
        graceSeconds: stage.graceSeconds,
      });
    }
  });

  const nodes: FloorNode[] = [];
  rows.forEach((ids, row) => {
    const nextRow = rows[row + 1];
    const runs = nextRow ? doorRuns(rng, plan, ids.length, nextRow.length) : [];
    ids.forEach((index, col) => {
      const run = runs[col];
      const doors: FloorDoor[] = [];
      if (nextRow && run) for (let j = run[0]; j <= run[1]; j++) doors.push({ to: nextRow[j]!, window: windows[row + 1]! });
      nodes.push({ index, row, col, room: rooms[index]!, doors });
    });
  });
  return { plan, seed: String(seed), nodes, rows, windows };
}

/** Every path from the start Room to the Boss Room (node indexes), Doors taken left to right. */
export function floorPaths(graph: FloorGraph): number[][] {
  const out: number[][] = [];
  const walk = (path: number[]) => {
    const node = graph.nodes[path[path.length - 1]!]!;
    if (node.doors.length === 0) out.push(path);
    for (const d of node.doors) walk([...path, d.to]);
  };
  walk([0]);
  return out;
}

/** The longest start of `path` that is a walk through the graph from the start Room (at least `[0]`). */
export function validPathPrefix(graph: FloorGraph, path: readonly number[]): number[] {
  const out = [0];
  if (path[0] !== 0) return out;
  for (let i = 1; i < path.length; i++) {
    const from = graph.nodes[out[out.length - 1]!]!;
    if (!from.doors.some((d) => d.to === path[i])) break;
    out.push(path[i]!);
  }
  return out;
}
