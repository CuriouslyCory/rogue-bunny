/**
 * The Room goal System (docs/design.md, "Rooms (the House)"): on a Floor, runs the current Room's
 * goal and hands out its reward once the goal is met (`Run.rewardRoom`). Before the `door` System,
 * which opens the doorway once the goal is met and the Bunny fits.
 *
 * - Feeding: absorbing Debris counts towards it (`Run.absorbDebris`); nothing to run here.
 * - Ambush: timed waves (`FloorRoomDef.waves`, timings in `HOUSE_FLOOR.ambush`). A wait, then a
 *   wave: `ambushWave` starts it and the Hazard director spawns its Hazards
 *   (src/hazards/director.ts); it ends when its time runs out (survived) or once every Hazard it
 *   brought is gone (broken), `ambushWaveEnded`; a survived wave's Hazards withdraw. The goal is
 *   met when the last wave ends.
 * - Lint Trader and Stash: no goal (target 0), so the reward comes on entry.
 */
import type { Floor } from '../game/floor';
import type { Run } from '../game/run';
import { SYSTEM_ORDER, type System } from '../game/system';

/** Advances an Ambush's wave clock by `dt`. */
function stepAmbush(dt: number, run: Run, f: Floor): void {
  const a = f.ambush!;
  const waves = f.room.waves ?? [];
  if (a.wave >= waves.length) return;
  a.timer -= dt;
  const base = { room: f.roomIndex, roomId: f.room.id, wave: a.wave, waves: waves.length };
  if (a.phase === 'wait') {
    if (a.timer > 0) return;
    const w = waves[a.wave]!;
    a.phase = 'wave';
    a.timer = w.seconds;
    a.spawned = false;
    a.hazardIds = [];
    run.events.emit('ambushWave', { ...base, seconds: w.seconds });
    return;
  }
  const live = new Set(run.hazards.hazards.filter((h) => !h.dead).map((h) => h.id));
  const broken = a.spawned && a.hazardIds.length > 0 && a.hazardIds.every((id) => !live.has(id));
  if (a.timer > 0 && !broken) return;
  // Survived: the wave's Hazards still about withdraw (removed with the Hazard manager's next update).
  for (const h of run.hazards.hazards) if (a.hazardIds.includes(h.id)) h.dead = true;
  a.wave++;
  f.goalProgress = a.wave;
  a.phase = 'wait';
  a.timer = f.graph.plan.ambush.gapSeconds;
  a.spawned = false;
  a.hazardIds = [];
  run.events.emit('ambushWaveEnded', { ...base, broken });
}

export const roomGoalSystem: System = {
  id: 'roomGoal',
  order: SYSTEM_ORDER.growth + 30,
  update(dt, run) {
    const f = run.floor;
    if (!f || f.isBossRoom || run.ended) return;
    if (f.ambush) stepAmbush(dt, run, f);
    if (f.goalMet && !f.rewarded) run.rewardRoom();
  },
};
