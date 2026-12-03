// @vitest-environment happy-dom
/** Keepsake picker keys with shared and stitched Keepsakes: the number keys and focus across a re-sort. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCharacter } from '../data/characters';
import type { KeepsakeRef, KeepsakeTypeId } from '../data/keepsakes';
import { createKeepsakePicker, type KeepsakePicker } from './keepsakePicker';

const key = (code: string): KeyboardEvent => new KeyboardEvent('keydown', { code, cancelable: true });
const e = (type: string, rarity: number, count: number, tag?: string) => ({ type: type as KeepsakeTypeId, rarity, count, ...(tag ? { tag } : {}) }) as KeepsakeRef & { count: number };

describe('Keepsake picker keys', () => {
  let picker: KeepsakePicker;
  const open = (entries: Array<KeepsakeRef & { count: number }>) =>
    picker.open({
      host: document.body,
      behind: document.createElement('div'),
      character: getCharacter('zap'),
      art: document.createElement('div'),
      slots: [null, null],
      slot: 0,
      entries,
      feltCeiling: 5,
      bossesBeaten: [],
      onPick: () => {},
      onCancel: () => {},
    });
  const pressed = (type: string) => document.querySelector(`[data-k="type:${type}"]`)?.getAttribute('aria-pressed');

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      fn(0);
      return 0;
    });
    picker = createKeepsakePicker();
  });
  afterEach(() => {
    picker.close();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('a number key picks a shared type listed after the Ability types', () => {
    open([e('arc', 3, 1), e('magnetism', 2, 1)]);
    picker.onKey(key('Digit6')); // live_wire … grounding, then Magnetism
    expect(pressed('magnetism')).toBe('true');
    picker.onKey(key('Digit6'));
    expect(pressed('magnetism')).toBe('false');
  });

  it('switching the sort keeps the focus on the stitched (tagged) row, not the plain one of the same rarity', () => {
    open([e('arc', 3, 1), e('arc', 3, 1, 'charged')]);
    const tagged = () => [...document.querySelectorAll<HTMLButtonElement>('.ks-pk-row')].find((b) => b.getAttribute('aria-label')?.includes('Charged'));
    tagged()!.focus();
    picker.onKey(key('KeyT'));
    expect(document.activeElement).toBe(tagged());
  });
});
