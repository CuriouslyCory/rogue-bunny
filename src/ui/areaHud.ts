/**
 * Area HUD: the "area cleared" banner and an exit compass while the area's exit is open (the
 * house's front door, the neighborhood's road to the city, the city's highway on-ramp to the
 * region, the region's motorway west to the continent, the continent's launch corridor, the
 * globe's escape trajectory, the solar system's heliopause, the galaxy's intergalactic gate), with a skip button that moves on
 * without rolling to the exit (Enter on a keyboard), then a fade-in and an arrival banner when
 * the Bunny arrives in the next area. With the narrator on (src/story/), the cleared banner carries
 * the Area's cleared line and arriving plays the chapter card before the arrival banner.
 */
import { AREAS } from '../data/areas';
import { roomTitle, type RoomKind } from '../data/floor';
import { AREA_BOSSES, bossArrivalRadius } from '../data/hazards';
import { SET_BONUSES } from '../data/trinkets';
import { getTier } from '../data/tiers';
import { formatLength } from '../data/units';
import { wrapDeltaX } from '../world/wrap';
import type { Game } from '../game/game';
import { hazardRegistry } from '../hazards';
import { trinketRegistry } from '../trinkets';
import { captionDuration, narrate, roomEntryBeat, storyCaption, type StoryBeat } from '../story';
import { showChapterCard } from '../story/install';
import type { AreaId } from '../world/types';
import { button } from './components';
import type { BannerOptions } from './hud';
import { h } from './screens';
import { openFloorMap } from './screens/floorMap';
import { openTrader } from './screens/trader';
import './area.css';

/** Per area with an exit: compass icon / label and the banner when it opens. */
const EXITS: Partial<Record<AreaId, { icon: string; label: string; go: string; skip: string; cleared: string; sub: string }>> = {
  house: { icon: '🚪', label: 'Front door', go: 'roll out!', skip: 'Go outside', cleared: 'House cleared!', sub: 'The front door is open · roll outside' },
  neighborhood: { icon: '🏙️', label: 'Road to the city', go: 'roll on!', skip: 'Go to the city', cleared: 'Neighborhood cleared!', sub: 'The road barrier is up · head for the city' },
  city: { icon: '🛣️', label: 'Highway on-ramp', go: 'roll on!', skip: 'Take the highway', cleared: 'City cleared!', sub: 'The on-ramp is open · take the highway out' },
  region: { icon: '🌍', label: 'West to the continent', go: 'roll on!', skip: 'Head west', cleared: 'Region cleared!', sub: 'The motorway west is open · roll out to the continent' },
  continent: { icon: '🚀', label: 'Up to orbit', go: 'lift off!', skip: 'Leave the atmosphere', cleared: 'Continent cleared!', sub: 'The launch corridor is open · head north and up' },
  globe: { icon: '☀️', label: 'Escape orbit', go: 'break free!', skip: 'Leave Earth behind', cleared: 'Globe cleared!', sub: 'The escape trajectory is open · head over the North Pole' },
  solar_system: { icon: '🌌', label: 'Heliopause', go: 'cross it!', skip: 'Follow Voyager out', cleared: 'The Sun is yours', sub: 'The heliopause is open · head north, the way Voyager went' },
  galaxy: { icon: '🕳️', label: 'Intergalactic space', go: 'leave it!', skip: 'Leave the Milky Way', cleared: 'Sagittarius A* is yours', sub: 'The intergalactic gate is open · head north, out of the halo' },
  // The Universe is the last Area: the Expansion's collapse wins the Run.
};

/** A Floor Room's Door (src/game/floor.ts): the compass and skip button while it is open. */
const ROOM_DOOR = { icon: '🚪', label: 'Door', go: 'roll through!', skip: 'Next room', cleared: 'Door unlocked!', sub: 'Roll through to the next room' };

/** A Room's entry banner line by type (the Boss Room has its own). */
const ROOM_INTRO: Record<RoomKind, string> = {
  feeding: 'Eat up',
  ambush: 'Ambush! Survive or break 3 waves',
  trader: 'Trade Lint or mass at the stall (B)',
  stash: 'A stash · pick a Trinket',
  boss: '',
};

/** The House's front door on a Floor: going through wins the Run. */
// Either win path unplugs HOMEBASE's hub (`hubUnplugged`): the beat the front door opens on.
const FRONT_DOOR_WIN = { ...EXITS.house!, skip: 'Go outside', cleared: 'HOMEBASE unplugged!', sub: 'The front door is open · roll outside to win' };

/**
 * A banner carrying the narrator's line for `beats` (their lines told in turn) under its title, held
 * at least `opts.duration` and until the line has been read; without a line (story off, nothing to
 * say), the plain banner.
 */
function narratedBanner(game: Game, beats: ReadonlyArray<StoryBeat | null>, title: string, opts: BannerOptions & { duration: number }): void {
  const parts = beats.flatMap((beat) => {
    const line = beat && narrate(game.run, beat);
    return line ? storyCaption(line).parts : [];
  });
  const caption = parts.length ? storyCaption(parts) : undefined;
  game.hud.banner(title, caption ? { ...opts, caption, duration: Math.max(opts.duration, captionDuration(caption)) } : opts);
  // Shown while another in-Run screen is up (a Stash's pick opens as its Room's banner shows): held
  // until play resumes, as the screenChanged hold below does for a banner already up.
  const run = game.run;
  if (run && !run.ended && game.screens.current?.id !== 'playing') game.hud.holdBanner();
}

/** What the compass shows for the Run's open exit: a Room's Door, the front door, or the Area's exit. */
function exitInfo(run: NonNullable<Game['run']>): (typeof EXITS)[AreaId] {
  if (run.floor) return run.floor.isBossRoom ? FRONT_DOOR_WIN : ROOM_DOOR;
  return EXITS[run.area];
}

/** "37 m", "1.2 km", "240 km", "0.31 Earths", "0.012 AU": a compass distance (real cm) without the readout's decimals. */
function formatDistance(cm: number): string {
  if (cm < 1e5) return `${(cm / 100).toFixed(0)} m`;
  return formatLength(cm, 'km');
}

/**
 * Moves the Run on from the skip button / Enter, only while actually playing: to the next Area,
 * through the front door, or from a Room's open doorway to the Floor map to pick a Door.
 */
export function skipToNextArea(game: Game): boolean {
  const run = game.run;
  if (game.screens.current?.id !== 'playing' || !run?.canLeaveArea) return false;
  if (run.floor && !run.floor.isBossRoom) return openFloorMap(game);
  return run.leaveArea();
}

export function installAreaHud(game: Game): void {
  const arrow = h('span', { className: 'door-compass-arrow', textContent: '➜' });
  const label = h('span', { className: 'door-compass-label', textContent: 'Front door' });
  const icon = h('span', { className: 'door-compass-icon', textContent: '🚪' });
  const compass = h('span', { className: 'door-compass-info' }, icon, label, arrow);
  compass.setAttribute('role', 'status');
  const skip = button(
    'Go outside',
    () => {
      skip.blur(); // Space dashes; it must not press this again
      skipToNextArea(game);
    },
    { size: 'sm', variant: 'primary', icon: '⏭', className: 'door-skip' },
  );
  skip.title = 'Skip ahead to the next area (Enter)';
  const skipLabel = skip.querySelector('.btn-label')!;
  const el = h('div', { className: 'hud-card door-compass' }, compass, skip);
  el.hidden = true;
  game.hud.addWidget({
    id: 'door-compass',
    slot: 'status',
    el,
    update(g) {
      const run = g.run;
      const exit = run?.house.exit;
      const info = run && exitInfo(run);
      el.hidden = !exit?.open || !info;
      if (!run || !exit?.open || !info) return;
      if (icon.textContent !== info.icon) icon.textContent = info.icon;
      if (skipLabel.textContent !== info.skip) skipLabel.textContent = info.skip;
      // On a map that wraps east–west, the way to the exit's nearest copy.
      const dx = wrapDeltaX(run.house, run.bunny.x, (exit.rect.minX + exit.rect.maxX) / 2);
      const dz = (exit.rect.minZ + exit.rect.maxZ) / 2 - run.bunny.z;
      // Fixed camera yaw: world +X is screen right, −Z is screen up. The glyph points right.
      const deg = (Math.atan2(dz, dx) * 180) / Math.PI;
      arrow.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      // Real distance in m, then km; "roll on" within 1.5 m (1.5 world units per metre of unit: 15 m in the Region).
      const cm = Math.max(0, Math.hypot(dx, dz) - run.bunny.radius) * run.unit;
      const text = cm < 150 * Math.max(1, run.unit / 100) ? `${info.label} · ${info.go}` : `${info.label} · ${formatDistance(cm)}`;
      if (label.textContent !== text) label.textContent = text;
    },
  });

  // Rolling into a Room's open doorway brings up the Floor map.
  game.events.on('doorReached', () => openFloorMap(game));
  // Entering a Lint Trader's Room (its reward is the shop) opens the stall.
  game.events.on('roomRewarded', (e) => {
    if (e.reward === 'shop') openTrader(game);
  });
  // A Trinket given outright (an Ambush's reward) and a completed set are announced; the Stash's
  // pick and the Trader's stall show theirs on their own screens.
  game.events.on('trinketTaken', (e) => {
    const t = trinketRegistry.get(e.trinketId);
    if (t && e.source === 'ambush') game.hud.banner(`${t.icon} ${t.name}`, { subtitle: t.description, variant: 'good', duration: 3 });
  });
  game.events.on('setBonusGained', (e) => {
    const set = SET_BONUSES[e.tag];
    game.hud.banner(`${set.icon} ${set.name} set!`, { subtitle: set.description, variant: 'good', duration: 3.4 });
  });

  game.events.on('doorOpened', () => {
    // The start Room's Doors are the first of the Run: the narrator says what a fit window is.
    const run = game.run;
    const beat: StoryBeat | null = run?.floor?.path.length === 1 ? { kind: 'floor', area: run.area, moment: 'doorOpened' } : null;
    narratedBanner(game, [beat], ROOM_DOOR.cleared, { subtitle: ROOM_DOOR.sub, variant: 'good', duration: 2.6 });
    game.hud.flash('door-compass');
  });

  // HOMEBASE's hub is unplugged (the House boss beaten either way): the front door opens on this
  // banner, with the defeat line for how it fell and then the unplug line.
  let unplugged: NonNullable<Game['run']> | null = null;
  game.events.on('hubUnplugged', (e) => {
    const run = game.run;
    if (!run?.floor) return;
    unplugged = run;
    const beats: StoryBeat[] = [
      { kind: 'defeated', area: run.area, how: e.how },
      { kind: 'floor', area: run.area, moment: 'unplugged' },
    ];
    narratedBanner(game, beats, FRONT_DOOR_WIN.cleared, { subtitle: FRONT_DOOR_WIN.sub, variant: 'good', duration: 3.6 });
  });

  game.events.on('exitOpened', (e) => {
    // On a Floor the unplug banner above already announced the front door.
    if (game.run?.floor && unplugged === game.run) {
      game.hud.flash('door-compass');
      return;
    }
    const info = game.run?.floor ? FRONT_DOOR_WIN : EXITS[e.area];
    if (!info) return;
    const line = narrate(game.run, { kind: 'cleared', area: e.area });
    if (line) {
      // The narrator's line replaces the directions; the compass still shows the way.
      const caption = storyCaption(line);
      game.hud.banner(info.cleared, { variant: 'good', duration: Math.max(3.6, captionDuration(caption)), caption });
    } else {
      game.hud.banner(info.cleared, { subtitle: info.sub, variant: 'good', duration: 3.6 });
    }
    game.hud.flash('door-compass');
  });

  // Winning in the last Area (the Universe): its cleared line plays over the victory hold, and Game
  // waits until it has been read (with the story on, the ending screen follows instead).
  game.events.on('runEnded', (e) => {
    const run = game.run;
    if (e.reason !== 'victory' || !run || EXITS[run.area]) return;
    const line = narrate(run, { kind: 'cleared', area: run.area });
    if (!line) return;
    const caption = storyCaption(line);
    game.hud.banner(`${AREAS[run.area].name} is yours`, { variant: 'good', duration: Math.max(3, captionDuration(caption)), caption });
  });

  const fade = h('div', { className: 'area-fade' });
  game.uiLayer.append(fade);
  const playFade = (dark: boolean) => {
    fade.classList.remove('play', 'dark');
    void fade.offsetWidth;
    fade.classList.add('play');
    fade.classList.toggle('dark', dark);
  };
  game.events.on('areaEntered', (e) => {
    const boss = AREA_BOSSES[e.area];
    const bossName = hazardRegistry.get(boss.id)?.name;
    // "The Sun" keeps its own article; proper names (Sagittarius A*) take none.
    const named = bossName && (/^The /.test(bossName) ? `the ${bossName.slice(4)}` : /^Sagittarius/.test(bossName) ? bossName : `the ${bossName}`);
    // The boss arrives at a size (`bossArrivalRadius`), or a Tier for one never absorbed (the Expansion).
    const ratio = game.run?.bunny.stats.get('absorbRatio') ?? 0.7;
    const at = boss.tier !== undefined ? getTier(boss.tier).name : formatLength(bossArrivalRadius(e.area, ratio) * AREAS[e.area].unit, AREAS[e.area].readout);
    const sub = named ? `Keep growing · ${named} comes at ${at}` : 'Keep growing';
    const arrive = (delay: number) => setTimeout(() => game.hud.banner(AREAS[e.area].name, { subtitle: sub, variant: 'tier', duration: 3.4 }), delay);
    // Chapter card first (the Run waits behind it), then the dark card lifts off the new Area.
    const card = showChapterCard(game, e.area, () => {
      playFade(true);
      arrive(250);
    });
    if (card) return;
    playFade(false);
    arrive(450);
  });

  /**
   * The banner for the Room the Run is in: its row, type and what opens its Door, with the
   * narrator's line for the start Room ("same size, one Dash") or the first Room of each type.
   */
  const roomBanner = (run: NonNullable<Game['run']>): void => {
    const f = run.floor;
    if (!f) return;
    const room = f.room;
    const title = `Room ${f.row + 1}/${f.rowCount} · ${roomTitle(room)}`;
    const doors = `Doors open from ${formatLength(f.window.min)}`;
    const sub = f.isBossRoom ? 'HOMEBASE is here · break it or outgrow it' : `${ROOM_INTRO[room.kind]} · ${doors}`;
    const beat = roomEntryBeat(
      run.area,
      f.path.map((i) => f.graph.nodes[i]!.room.kind),
    );
    narratedBanner(game, [beat], title, { subtitle: sub, variant: 'tier', duration: 3.2 });
  };

  // A new Room of the Floor: a fade, and the last Room's news is dropped for this one's banner.
  game.events.on('roomEntered', () => {
    const run = game.run;
    const f = run?.floor;
    if (!run || !f) return;
    playFade(false);
    game.hud.clearBanner();
    const index = f.roomIndex;
    // Skipped if another Room (or Run) was entered in the meantime: that one shows its own banner.
    setTimeout(() => {
      if (game.run === run && run.floor?.roomIndex === index && !run.ended) roomBanner(run);
    }, 450);
  });

  // The start Room has no roomEntered: its banner shows once play first begins (after the intro,
  // if one plays). A resumed Run does not repeat it.
  let startRoomDue: NonNullable<Game['run']> | null = null;
  game.events.on('runStarted', (e) => {
    unplugged = null;
    startRoomDue = e.resumed ? null : game.run;
  });
  game.events.on('screenChanged', (e) => {
    const run = game.run;
    // In-Run screens over play (Perk draft, Floor map, Lint Trader, boss card, pause…) hold the
    // banner, caption and all, and it picks up where it was when play resumes.
    if (run && !run.ended && e.to !== 'playing') game.hud.holdBanner();
    if (e.to !== 'playing') return;
    game.hud.releaseBanner();
    if (!run || run !== startRoomDue) return;
    startRoomDue = null;
    if (run.floor?.path.length === 1) setTimeout(() => game.run === run && run.floor?.path.length === 1 && !run.ended && roomBanner(run), 450);
  });

  // An Ambush's waves: a banner as each begins (a toast while a narrator caption holds the banner).
  game.events.on('ambushWave', (e) => {
    const title = `Wave ${e.wave + 1} of ${e.waves}`;
    const sub = `Survive ${Math.round(e.seconds)} s or break them all`;
    if (game.hud.bannerBusy) game.hud.toast(`${title} · ${sub}`, { key: `wave:${e.room}:${e.wave}`, tone: 'hazard', short: title });
    else game.hud.banner(title, { subtitle: sub, variant: 'boss', duration: 2.2 });
  });
}
