// @vitest-environment happy-dom
/**
 * Quit to title from pause (`Game.endRun(true)`) with a screen before the results (Fusing): the
 * screen stays up and the title follows it (`Game.continueAfterRun`). Game's own methods run on a
 * stand-in, with the `runEnded` listener's step (going to `resultsScreen`) played by `run.end`.
 */
import { describe, expect, it } from 'vitest';
import type { GameEvents } from '../core/events';
import { Game } from './game';

type RunEnded = GameEvents['runEnded'];

function stage(first: 'fusing' | 'results') {
  const log: string[] = [];
  const ended: RunEnded = { runKey: 'run-1', reason: 'quit', stats: {} as RunEnded['stats'] };
  const g = {
    titleAfterRun: null as string | null,
    screens: { current: { id: 'paused' } as { id: string } | null },
    handoff: { busy: false, takeBack: () => Promise.resolve(true) },
    run: null as unknown,
    go(id: string) {
      log.push(`go ${id}`);
      g.screens.current = { id };
    },
    disposeRun() {
      log.push('dispose');
      g.run = null;
      g.titleAfterRun = null;
    },
  };
  const run = {
    runKey: 'run-1',
    ended: false,
    end() {
      run.ended = true;
      g.go(first); // Game's runEnded listener: `go(resultsScreen(e), e)`
    },
  };
  g.run = run;
  const game = Object.setPrototypeOf(g, Game.prototype) as Game;
  return { game, log, ended };
}

describe('Quit to title from pause', () => {
  it('without Fusing: the results, then the title at once', async () => {
    const { game, log } = stage('results');
    expect(await game.endRun(true)).toBe(true);
    expect(log).toEqual(['go results', 'dispose', 'go title']);
  });

  it('with Fusing: Fusing stays up, and finishing it goes to the title instead of the results', async () => {
    const { game, log, ended } = stage('fusing');
    expect(await game.endRun(true)).toBe(true);
    expect(log).toEqual(['go fusing']);
    game.continueAfterRun(ended);
    expect(log).toEqual(['go fusing', 'dispose', 'go title']);
  });

  it('End run (not to the title): Fusing then the results', async () => {
    const { game, log, ended } = stage('fusing');
    expect(await game.endRun()).toBe(true);
    game.continueAfterRun(ended);
    expect(log).toEqual(['go fusing', 'go results']);
  });
});
