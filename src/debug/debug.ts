/**
 * Debug hooks, enabled with the `?debug` URL param:
 *   - window.__game (the Game) and window.__game.debugTools (helpers below)
 *   - FPS / Debris / draw-call readout in the HUD
 *   - G: grow ×1.25 radius · Shift+G: shrink · T: jump to next Tier · ]/[: sim speed ×2 / ÷2
 *   - N: clear the current area (open its exit) and roll on to the next one
 *   - R: skip to the next Room of the Floor
 * E2E builds of the apps (src/e2e/index.ts) expose the same tools without `?debug`
 * (`exposeDebugTools`), so their Runs stay ranked.
 */
import type { BunnyForm } from '../entities/bunny';
import type { RunEndReason } from '../game/runStats';
import { getTier, MAX_TIER } from '../data/tiers';
import type { Game } from '../game/game';
import { areaStartRadius } from '../game/run';
import { nextArea, type AreaId } from '../world/types';
import { h } from '../ui/screens';
import type { EndingParams } from '../story/endingScreen';

export interface DebugTools {
  grow(factor?: number): void;
  setRadius(r: number): void;
  nextTier(): void;
  setTimeScale(s: number): void;
  /** Simulates `seconds` immediately (no rendering). */
  advance(seconds: number): void;
  /** Opens the current area's exit (as if its boss was absorbed). */
  openExit(): void;
  /**
   * Moves the Run to a later Area (`'city'`, `'universe'`, …), clearing the current one and growing
   * the Bunny to the size it would have after the previous Area's boss (then any arrival leap).
   */
  enterArea(area: AreaId): void;
  /** Switches the Bunny's look (`black_hole`: as after Sagittarius A*), without ending the Run. */
  setBunnyForm(form: BunnyForm): void;
  /** Clears the current area and rolls on to the next one. */
  nextArea(): void;
  /**
   * On a Floor: skips to the next Room (the Bunny grown to the Doors' minimum if smaller, the goal
   * met, then through the first Door that takes it, shedding any size above its maximum, without
   * the Floor map). No-op in the Boss Room.
   */
  nextRoom(): void;
  /**
   * Ends the Run as a victory without the Game's routing (no runEnded: nothing is saved) and plays
   * the ending, from shot `from` (0-based, default the first), then the results.
   */
  playEnding(from?: number): void;
  /**
   * Ends the Run now through the Game's normal routing (`runEnded`: credited, posted when ranked,
   * then the results), unlike `playEnding`. Default reason `quit`.
   */
  endRun(reason?: RunEndReason): void;
}

declare global {
  interface Window {
    __game?: Game & { debugTools: DebugTools };
  }
}

/** `window.__game` with `debugTools`; doesn't touch `game.debug`, so Runs keep their ranking. */
export function exposeDebugTools(game: Game): DebugTools {
  const goTo = (area: AreaId) => {
    const run = game.run;
    if (!run) return;
    // areaStartRadius is real cm; setRadius takes the current Area's world units.
    if (run.bunny.realRadius < areaStartRadius(area)) run.bunny.setRadius(areaStartRadius(area) / run.bunny.unit);
    run.openExit();
    run.enterArea(area);
  };
  const tools: DebugTools = {
    grow(factor = 1.25) {
      const b = game.run?.bunny;
      if (b) b.setRadius(b.radius * factor);
    },
    setRadius(r) {
      game.run?.bunny.setRadius(r);
    },
    nextTier() {
      const run = game.run;
      if (!run || run.tier >= MAX_TIER) return;
      run.bunny.setRadius((getTier(run.tier + 1).minRadius * 1.02) / run.bunny.unit);
    },
    setTimeScale(s) {
      game.loop.timeScale = Math.max(0.05, Math.min(16, s));
    },
    openExit() {
      game.run?.openExit();
    },
    enterArea(area) {
      goTo(area);
    },
    setBunnyForm(form) {
      if (game.run) game.run.bunny.form = form;
    },
    nextArea() {
      const next = game.run && nextArea(game.run.area);
      if (next) goTo(next);
    },
    nextRoom() {
      const run = game.run;
      const f = run?.floor;
      if (!run || !f || f.isBossRoom || run.ended) return;
      if (run.bunny.realRadius < f.window.min) run.bunny.setRadius((f.window.min * 1.02) / run.bunny.unit);
      f.goalProgress = Math.max(f.goalProgress, f.goalTarget);
      run.openDoor();
      // Through the first Door that takes the Bunny (no Floor map).
      run.passDoor();
    },
    playEnding(from = 0) {
      const run = game.run;
      if (!run) return;
      run.bunny.form = 'black_hole';
      run.ended = true;
      run.endReason = 'victory';
      const params: EndingParams = { result: { runKey: run.runKey, reason: 'victory', stats: run.getStats() }, from };
      game.go('ending', params);
    },
    endRun(reason = 'quit') {
      game.run?.end(reason);
    },
    advance(seconds) {
      const run = game.run;
      if (!run) return;
      const steps = Math.round(seconds / game.loop.step);
      for (let i = 0; i < steps && !run.ended; i++) run.update(game.loop.step);
    },
  };
  window.__game = Object.assign(game, { debugTools: tools });
  return tools;
}

export function installDebug(game: Game): DebugTools {
  const tools = exposeDebugTools(game);
  window.addEventListener('keydown', (e) => {
    if (!game.simulating || e.repeat) return;
    if (e.code === 'KeyG') tools.grow(e.shiftKey ? 0.8 : 1.25);
    else if (e.code === 'KeyT') tools.nextTier();
    else if (e.code === 'KeyN') tools.nextArea();
    else if (e.code === 'KeyR') tools.nextRoom();
    else if (e.code === 'BracketRight') tools.setTimeScale(game.loop.timeScale * 2);
    else if (e.code === 'BracketLeft') tools.setTimeScale(game.loop.timeScale / 2);
  });

  const el = h('div', { className: 'debug-readout' });
  game.hud.addWidget({
    id: 'debug',
    slot: 'bottom-left',
    el,
    update(g) {
      const info = g.renderer.info.render;
      const run = g.run;
      el.textContent = [
        `${g.loop.fps.toFixed(0)} fps`,
        `${info.calls} calls`,
        run ? `${run.debris.count} debris` : '',
        run ? `r ${run.bunny.radius.toFixed(2)}` : '',
        g.loop.timeScale !== 1 ? `×${g.loop.timeScale}` : '',
        'G grow · T tier · R next room · N next area · [ ] speed',
      ]
        .filter(Boolean)
        .join(' · ');
    },
  });
  return tools;
}
