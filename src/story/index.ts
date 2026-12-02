/**
 * The storyline in the browser (the House: docs/design.md; past it: docs/legacy/story.md). The
 * lines are data (src/data/story.ts) and the choice of variant is headless (./narrator.ts); this
 * module says whether the narrator speaks at all and hands a Run's line to the UI that hosts it:
 *
 *   narrate(run, { kind: 'boss', area })  → the line, or null (captions off, ?autostart, nothing to say)
 *   storyCaption(line)                    → `caption` for hud.banner (captions shown in turn)
 *
 * Hosts: Tier beats in the Perk draft header or the Tier-up banner (ui/hud.ts,
 * ui/screens/perkDraft.ts), boss beats on the boss intro card (ui/screens/bossIntro.ts), cleared
 * beats in the exit-opened banner and the chapter card on areaEntered, and the Floor's Room, Door
 * and unplug beats on their banners (ui/areaHud.ts), the Floor map line (ui/screens/floorMap.ts),
 * the result line on results (ui/screens/results.ts). installStory (./install.ts) adds the intro
 * and chapter screens. See Story in docs/architecture.md.
 */
import type { StoryLine } from '../data/story';
import type { Run } from '../game/run';
import { settings } from '../ui/settings';
import { captionHold, captions, pickLine, type StoryBeat } from './narrator';
import './story.css';

export { captionHold, captions, chapterOf, roomEntryBeat, type StoryBeat } from './narrator';

let available = true;

/** Turns the story off for this page load (`?autostart`: speedrunners see none of it). */
export function setStoryAvailable(on: boolean): void {
  available = on;
}

/** False for the page load when the story is off whatever the settings say (`?autostart`). */
export function storyAvailable(): boolean {
  return available;
}

/** True when the narrator speaks: the page allows it and the Story captions setting is on. */
export function storyOn(): boolean {
  return available && settings.value.storyCaptions;
}

/** The line this Run tells for `beat`, or null when the story is off or has nothing to say. */
export function narrate(run: Run | null | undefined, beat: StoryBeat): StoryLine | null {
  if (!run || !storyOn()) return null;
  return pickLine(run.rng.seed, beat);
}

/** A line as a banner caption: its parts in turn, each held for its own reading time. */
export function storyCaption(line: StoryLine): { parts: string[]; holds: number[] } {
  const parts = captions(line);
  return { parts, holds: parts.map((p) => captionHold(p)) };
}

/** Seconds a banner carrying `caption` should stay up in total. */
export function captionDuration(caption: { holds: readonly number[] }): number {
  return caption.holds.reduce((sum, hold) => sum + hold, 0);
}

let introRequested = false;

/** Settings → Replay intro: the next Run opens with the intro, seen or not. */
export function requestIntro(on = true): void {
  introRequested = on;
}

/**
 * The intro plays on the first Run of a device while the story is on, and on the Run after Replay
 * intro (once the page allows the story at all: not under `?autostart`).
 */
export function introDue(): boolean {
  return available && (introRequested || (settings.value.storyCaptions && !settings.value.introSeen));
}
