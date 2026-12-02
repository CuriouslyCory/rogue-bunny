// @vitest-environment happy-dom
/**
 * Keyboard use of the Fusing screen and Under the Couch's Stitching: focus survives the re-renders
 * a pick or a select change causes, a focused select keeps its arrow keys, and Fusing hands back to
 * `Game.continueAfterRun` (the results, or the title after Quit to title).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameEvents } from '../../core/events';
import { KeyboardInput } from '../../core/input';
import type { Game } from '../../game/game';
import { fusingSession } from '../../meta/fusing';
import { getMeta } from '../../meta/meta';
import { handleMenuKeys } from '../components';
import { screenRegistry, type Screen } from '../screens';
import { registerFusingScreen } from './fusing';
import { registerUnderTheCouchScreen } from './underTheCouch';

type RunEnded = GameEvents['runEnded'];

const key = (code: string): KeyboardEvent => new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true });

beforeAll(() => {
  registerFusingScreen();
  registerUnderTheCouchScreen();
});

let screen: Screen;
const go = vi.fn();
const continueAfterRun = vi.fn();
const game = { go, continueAfterRun, nextRunConfig: {}, run: null } as unknown as Game;

beforeEach(() => {
  go.mockClear();
  continueAfterRun.mockClear();
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    fn(0);
    return 0;
  });
});
afterEach(() => {
  screen?.exit?.();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('Fusing screen', () => {
  const ended: RunEnded = {
    runKey: 'fusing-focus',
    reason: 'died',
    stats: { trinkets: ['thumbtack', 'fridge_magnet', 'aa_battery'], floor: { row: 0, rows: 4 }, areas: [] } as unknown as RunEnded['stats'],
  };
  const trinketButtons = () => [...screen.el.querySelectorAll<HTMLButtonElement>('.fuse-trinket')];

  beforeEach(() => {
    fusingSession().ranked = true;
    screen = screenRegistry.require('fusing').create(game);
    document.body.append(screen.el);
    screen.enter?.(ended);
  });

  it('keeps the focus on the Trinket the player picked (Space / click rebuilds the buttons)', () => {
    trinketButtons()[1]!.focus();
    trinketButtons()[1]!.click();
    expect(document.activeElement).toBe(trinketButtons()[1]);
    expect(trinketButtons()[1]!.getAttribute('aria-pressed')).toBe('true');
    trinketButtons()[1]!.click(); // and again to unpick it
    expect(document.activeElement).toBe(trinketButtons()[1]);
  });

  it('continues through Game.continueAfterRun once fused', () => {
    trinketButtons()[0]!.click();
    trinketButtons()[1]!.click();
    screen.onKey?.(key('Enter')); // Fuse
    screen.onKey?.(key('Enter')); // Continue
    expect(continueAfterRun).toHaveBeenCalledWith(ended);
    expect(go).not.toHaveBeenCalledWith('results', expect.anything());
  });
});

describe('Under the Couch: Stitching selects', () => {
  const SHARED_TAB = '4';
  const selects = () => [...screen.el.querySelectorAll<HTMLSelectElement>('.utc-stitch select')];

  beforeEach(() => {
    const meta = getMeta();
    meta.creditFused([
      { ref: { type: 'whetstone', rarity: 1 }, key: 'sharp', from: ['cactus_spine'] },
      { ref: { type: 'magnetism', rarity: 1 }, key: 'magnetic', from: ['fridge_magnet'] },
    ]);
    screen = screenRegistry.require('underTheCouch').create(game);
    document.body.append(screen.el);
    screen.enter?.({ back: 'title' });
    screen.onKey?.(key(`Digit${SHARED_TAB}`));
  });

  it('a focused select keeps its arrow keys (the screen, the menu keys and the Bunny input leave them alone)', () => {
    const input = new KeyboardInput(window, () => 0);
    const s = selects()[0]!;
    s.focus();
    for (const code of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
      expect(screen.onKey?.(key(code))).toBe(false);
      expect(handleMenuKeys(key(code), screen.el)).toBe(false);
      const e = key(code);
      s.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(s);
    }
    input.dispose();
  });

  it('keeps the focus on a select after its choice re-renders the section', () => {
    const s = selects()[1]!;
    s.focus();
    s.value = s.options[1]!.value;
    s.dispatchEvent(new Event('change'));
    const now = selects()[1]!;
    expect(now).not.toBe(s); // rebuilt
    expect(now.value).toBe(s.options[1]!.value);
    expect(document.activeElement).toBe(now);
  });
});
