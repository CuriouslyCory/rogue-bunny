/**
 * Seeded Room generator for the Floor (docs/design.md, "Rooms (the House)"). Pure data (no
 * three.js): the same seed and Room give the same layout. A Room is one room template
 * (src/world/rooms.ts) inside four walls with one doorway (its Doors are picked on the Floor map), which is the layout's `exit` (closed: an
 * obstacle until the Run opens it). The Boss Room is the whole House with its interior walls opened up (`generateHouse(seed, { open: true })`).
 */
import { rect } from '../core/math';
import { Rng } from '../core/rng';
import { ROOM_TEMPLATES, type WallSide } from './rooms';
import { furnishRooms, HOUSE, seg, wallSegments, type DoorSpec } from './house';
import { FURNITURE, furnitureObstacles } from './furniture';
import type { ExitDoor, HouseLayout, IndoorRoomType, Obstacle, Room } from './types';

export interface RoomSpec {
  /** Room id (also seeds its furniture with the Run's seed). */
  readonly id: string;
  readonly template: IndoorRoomType;
  /** Size (cm, wall centre lines). */
  readonly width: number;
  readonly depth: number;
  /** Wall the Door is in. */
  readonly doorSide: WallSide;
}

/** Obstacle id of a Room's Door while it is shut. */
export const ROOM_DOOR_ID = 'room_door';

const OUTWARD: Record<WallSide, { x: number; z: number }> = { n: { x: 0, z: -1 }, s: { x: 0, z: 1 }, w: { x: -1, z: 0 }, e: { x: 1, z: 0 } };

export function generateRoom(seed: string | number, spec: RoomSpec): HouseLayout {
  const root = new Rng(`${seed}:${spec.id}`);
  const rng = root.fork('room');
  const { wallThickness: T, doorWidth: DW } = HOUSE;
  const W = spec.width;
  const D = spec.depth;
  const tpl = ROOM_TEMPLATES[spec.template];
  const room: Room = { id: spec.id, type: spec.template, rect: rect(0, 0, W, D), floor: rng.pick(tpl.floors) };

  // The Door: centred-ish on its wall, leading out of the Room.
  const side = spec.doorSide;
  const along = side === 'n' || side === 's' ? W : D;
  const from = Math.round(rng.range(along * 0.35, along * 0.65 - DW));
  const door: DoorSpec =
    side === 'n' || side === 's'
      ? { axis: 'h', fixed: side === 'n' ? 0 : D, from, to: from + DW, rooms: [spec.id, 'outside'] }
      : { axis: 'v', fixed: side === 'w' ? 0 : W, from, to: from + DW, rooms: [spec.id, 'outside'] };
  const doorRect = seg(door.axis, door.fixed, door.from, door.to, T);
  const gap = (axis: 'h' | 'v', fixed: number): Array<[number, number]> => (door.axis === axis && door.fixed === fixed ? [[door.from, door.to]] : []);
  const wallRects = [
    ...wallSegments('h', 0, 0, W, gap('h', 0), T),
    ...wallSegments('h', D, 0, W, gap('h', D), T),
    ...wallSegments('v', 0, 0, D, gap('v', 0), T),
    ...wallSegments('v', W, 0, D, gap('v', W), T),
  ];
  const walls: Obstacle[] = wallRects.map((r, i) => ({ id: `wall${i}`, kind: 'wall', rect: r, height: HOUSE.wallHeight, clearance: 0 }));
  const exit: ExitDoor = { rect: doorRect, dir: OUTWARD[side], obstacleId: ROOM_DOOR_ID, open: false };
  const shut: Obstacle = { id: ROOM_DOOR_ID, kind: 'wall', rect: doorRect, height: HOUSE.wallHeight, clearance: 0 };

  const { furniture, rugs, debrisPlacements, spawn } = furnishRooms(root, [room], [door]);
  // A template without a spawn of its own: the middle of the wall opposite the Door.
  const back = OUTWARD[side];
  const finalSpawn = spawn ?? { x: W / 2 - back.x * (W / 2 - 70), z: D / 2 - back.z * (D / 2 - 70), roomId: spec.id };

  return {
    area: 'house',
    seed: root.seed,
    bounds: rect(0, 0, W, D),
    rooms: [room],
    doorways: [{ rect: doorRect, rooms: door.rooms }],
    walls,
    furniture,
    obstacles: [...walls, shut, ...furniture.flatMap((f) => furnitureObstacles(f, FURNITURE[f.defId]!))],
    rugs,
    debrisPlacements,
    spawn: finalSpawn,
    exit,
  };
}
