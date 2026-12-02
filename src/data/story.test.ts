import { describe, expect, it } from 'vitest';
import { CAPTION_FADE_OUT, captionHold, panelTiming, readingSeconds } from '../story/narrator';
import { AREA_ORDER } from '../world/types';
import { getDebrisType } from './debris';
import { ROOM_KINDS, type RoomKind } from './floor';
import { STORY, STORY_CAPTION_MAX, type FloorMoment, type StoryLine } from './story';
import { TIERS } from './tiers';

const parts = (line: StoryLine): readonly string[] => (typeof line === 'string' ? [line] : line);

/** Every Floor beat with one list of variants (a FloorMoment missing here fails to compile). */
const FLOOR_MOMENT_SET: Record<FloorMoment, true> = { firstRoom: true, doorOpened: true, floorMap: true, unplugged: true, died: true, won: true };
const FLOOR_MOMENTS = Object.keys(FLOOR_MOMENT_SET) as FloorMoment[];

/** Words of the inherited premise (docs/legacy/story.md) that no House line may use. */
const INHERITED = [/one instinct/i, /cleaning crew/i, /universe has no procedure/i, /\bphysics\b/i, /the house has (noticed|sent)/i, /too big to eat/i];

/** Every caption the House tells: intro, chapter, its Tiers (1–5) and its Floor beats. */
function houseCaptions(): Array<[string, string]> {
  const houseTiers = new Set(TIERS.filter((t) => t.index <= 5).map((t) => `tier ${t.id}`));
  return allCaptions().filter(([where]) => where === 'intro' || where.startsWith('house ') || houseTiers.has(where));
}

/** Every caption in the story, with where it comes from. */
function allCaptions(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const p of STORY.intro) {
    out.push(['intro', p.caption]);
    if (p.caption2) out.push(['intro', p.caption2]);
  }
  for (const p of STORY.ending) if (p.caption) out.push([`ending ${p.shot}`, p.caption]);
  for (const [id, lines] of Object.entries(STORY.tiers)) for (const l of lines) for (const c of parts(l)) out.push([`tier ${id}`, c]);
  for (const [area, a] of Object.entries(STORY.areas)) {
    out.push([`${area} title`, a.title]);
    for (const beat of ['entered', 'cleared', 'boss'] as const) for (const l of a[beat]) for (const c of parts(l)) out.push([`${area} ${beat}`, c]);
    const f = a.floor;
    if (!f) continue;
    for (const m of FLOOR_MOMENTS) for (const l of f[m]) for (const c of parts(l)) out.push([`${area} floor ${m}`, c]);
    for (const [kind, lines] of Object.entries(f.rooms)) for (const l of lines) for (const c of parts(l)) out.push([`${area} room ${kind}`, c]);
    for (const [how, lines] of Object.entries(f.defeated)) for (const l of lines) for (const c of parts(l)) out.push([`${area} defeated ${how}`, c]);
  }
  for (const [id, lines] of Object.entries(STORY.debris)) for (const l of lines) for (const c of parts(l)) out.push([`debris ${id}`, c]);
  return out;
}

describe('story data', () => {
  it('has a line for every Tier-up and no lines for unknown Tiers', () => {
    for (const tier of TIERS.slice(1)) expect(STORY.tiers[tier.id]?.length ?? 0, tier.id).toBeGreaterThan(0);
    const ids = new Set(TIERS.map((t) => t.id));
    for (const id of Object.keys(STORY.tiers)) expect(ids.has(id), id).toBe(true);
  });

  it('has a chapter for every Area: title, boss and cleared lines, and an arrival line after the first', () => {
    for (const [i, area] of AREA_ORDER.entries()) {
      const a = STORY.areas[area];
      expect(a.title.length, area).toBeGreaterThan(0);
      expect(a.boss.length, area).toBeGreaterThan(0);
      expect(a.cleared.length, area).toBeGreaterThan(0);
      if (i > 0) expect(a.entered.length, area).toBeGreaterThan(0);
    }
  });

  it('tells every House Floor beat: start Room, each Room type, Doors, map, both win paths, unplug, death and win', () => {
    const f = STORY.areas.house.floor;
    expect(f, 'house floor').toBeDefined();
    if (!f) return;
    for (const m of FLOOR_MOMENTS) expect(f[m].length, m).toBeGreaterThan(0);
    for (const kind of Object.keys(ROOM_KINDS) as RoomKind[]) expect(f.rooms[kind]?.length ?? 0, kind).toBeGreaterThan(0);
    for (const how of ['broken', 'absorbed'] as const) expect(f.defeated[how].length, how).toBeGreaterThan(0);
  });

  it('teaches "same size, one Dash" in every start Room line', () => {
    for (const l of STORY.areas.house.floor?.firstRoom ?? []) expect(parts(l).join(' '), String(l)).toMatch(/same size, one Dash/i);
  });

  it('tells the House as HOMEBASE: the boss arrival names it and no House line tells the inherited premise', () => {
    for (const l of STORY.areas.house.boss) expect(parts(l).join(' '), String(l)).toContain('HOMEBASE');
    for (const [where, text] of houseCaptions()) for (const re of INHERITED) expect(text, `${where}: ${text}`).not.toMatch(re);
    expect(STORY.intro.at(-1)?.caption2).toBe('Unplug HOMEBASE.');
  });

  it('keeps every caption within two lines and in the narrator voice', () => {
    for (const [where, text] of allCaptions()) {
      expect(text.trim().length, where).toBeGreaterThan(0);
      expect(text.length, `${where}: ${text}`).toBeLessThanOrEqual(STORY_CAPTION_MAX);
      expect(text, `${where}: no exclamation marks`).not.toContain('!');
    }
  });

  it('only names real Debris types for one-off lines', () => {
    for (const id of Object.keys(STORY.debris)) expect(getDebrisType(id), id).toBeDefined();
  });

  it('gives every intro panel time on screen', () => {
    expect(STORY.intro.length).toBeGreaterThan(0);
    for (const p of STORY.intro) expect(p.hold).toBeGreaterThan(1);
  });

  it('leaves every caption up long enough to read at 100 WPM', () => {
    for (const [where, text] of allCaptions()) expect(captionHold(text), `${where}: ${text}`).toBeGreaterThanOrEqual(readingSeconds(text));
    for (const p of STORY.intro) {
      const { reveal, hold } = panelTiming(p);
      const readable = p.caption2 ? reveal : hold - CAPTION_FADE_OUT;
      expect(readable, p.caption).toBeGreaterThanOrEqual(readingSeconds(p.caption));
      if (p.caption2) expect(hold - CAPTION_FADE_OUT - reveal, p.caption2).toBeGreaterThanOrEqual(readingSeconds(p.caption2));
    }
  });
});
