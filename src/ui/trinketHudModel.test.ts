import { describe, expect, it } from 'vitest';
import { EventBus } from '../core/events';
import { SET_BONUS_COUNT } from '../data/trinkets';
import { createRun, registerGameplayContent } from '../game/assembly';
import { trinketHudModel } from './trinketHudModel';

registerGameplayContent();

const make = (trinkets: string[]) => createRun(new EventBus(), { seed: 'trinket-hud', characterId: 'lint', trinkets }, { hazards: false, pickups: false, abilities: false });

describe('trinketHudModel', () => {
  it('is empty for a Run with no Trinkets', () => {
    expect(trinketHudModel(make([]))).toEqual({ rows: [], sets: [] });
  });

  it('lists the Trinkets in the order taken with their tag names, and progress for each tag they carry', () => {
    const m = trinketHudModel(make(['balloon', 'thumbtack']));
    expect(m.rows.map((r) => [r.name, r.tags])).toEqual([
      ['Balloon', ['Charged', 'Sticky']],
      ['Thumbtack', ['Sharp', 'Magnetic']],
    ]);
    expect(m.rows[0]!.icon).toBe('🎈');
    // TRINKET_TAGS order, only the tags the Run has.
    expect(m.sets.map((s) => s.label)).toEqual(['Sharp 1/3', 'Magnetic 1/3', 'Charged 1/3', 'Sticky 1/3']);
    expect(m.sets.every((s) => !s.active)).toBe(true);
  });

  it('marks a set bonus active at three of a tag', () => {
    const m = trinketHudModel(make(['thumbtack', 'cactus_spine', 'burr']));
    expect(m.sets.find((s) => s.tag === 'sharp')).toMatchObject({ count: 3, need: SET_BONUS_COUNT, active: true, label: 'Sharp 3/3' });
    expect(m.sets.find((s) => s.tag === 'sticky')).toMatchObject({ label: 'Sticky 1/3', active: false });
  });

  it('caps the label at the set size when more than three share a tag', () => {
    const m = trinketHudModel({ trinkets: [], tagCount: (tag) => (tag === 'charged' ? 4 : 0) });
    expect(m.sets).toHaveLength(1);
    expect(m.sets[0]).toMatchObject({ count: 4, active: true, progress: '3/3', label: 'Charged 3/3' });
  });
});
