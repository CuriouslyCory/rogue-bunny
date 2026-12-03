/**
 * Boss HUD: stunned / hit announcements (and Sagittarius A*'s star-cluster gulps, the Expansion's
 * notches, Big Rip and collapse) via the shared HUD banner (the boss is introduced by the boss
 * intro card on bossSpawned), and the boss health card (top centre): the boss's name, one pip per
 * hit it can still take (AREA_BOSSES.hits) and the Bunny radius that absorbs it outright. The
 * Expansion has no absorb size: its tug-of-war bar takes the card's place, Gravity on the left and
 * Expansion on the right, the gravity fill and its marker at the boss's `gravity`, a pale ghost
 * fill ahead of it for the gravity still flowing in (`pending`), a tick at each notch and the
 * notch pips in its title (hud.css). The UI layer may restyle `.hud-widget-boss-health` and
 * `.hud-widget-boss-tug`.
 *
 * Hit pips (docs/design.md, "Reading it at a glance"): over each Hazard with health near the Bunny
 * (`readoutRange`), a tag with one pip per Dash that breaks it from the Bunny's current mass,
 * counting damage already done (`hazardDashes`; past HAZARD_HEALTH.pipCap, one pip and the count),
 * or the "too small" mark while a Dash would do nothing. A boss with a health pool shows the same pips on its card, over its health bar. The
 * tags are a pool of DOM elements in one layer under the HUD cards, moved with a transform each
 * frame and rebuilt only when their count changes.
 */
import { Vector2, Vector3 } from 'three';
import type { Game } from '../game/game';
import { h } from '../ui/screens';
import { HAZARD_HEALTH } from '../data/massHealth';
import { bossDisplayName } from '../data/bossIntros';
import { AREAS } from '../data/areas';
import { formatLength } from '../data/units';
import { absorbRadiusFor } from './common';
import type { Hazard } from './index';
import { bodyRadius, hazardDashes, readoutRange } from './readout';
import { RoboVac9000 } from './robovac';
import { expansionNotch, TheExpansion } from './theExpansion';
import './hud.css';

/** Hits taken and hits that break it, for a boss on the inherited Hit ledger (the Areas past the House). */
function bossHealth(boss: Hazard | undefined): { hits: number; maxHits: number } | null {
  if (boss?.health) return null;
  return boss instanceof RoboVac9000 || boss instanceof TheExpansion ? { hits: boss.hits, maxHits: boss.maxHits } : null;
}

/** A row of `max` pips, the first `left` full (the rest knocked out). */
function renderPips(row: HTMLElement, left: number, max: number): void {
  if (row.children.length !== max) row.replaceChildren(...Array.from({ length: max }, () => h('span', { className: 'boss-pip' })));
  [...row.children].forEach((c, i) => c.classList.toggle('empty', i >= left));
  row.setAttribute('aria-label', `${left} of ${max} hits left`);
}

/**
 * Hit pips for one Hazard: `set(dashes)` shows that many pips, or the "too small" mark for null.
 * Its children are rebuilt only when the value changes.
 */
class DashPips {
  readonly el = h('div', { className: 'dash-pips', role: 'img' });
  private shown: number | null | undefined;

  constructor(private readonly tooSmallText: string) {}

  set(dashes: number | null): void {
    if (dashes === this.shown) return;
    this.shown = dashes;
    const small = dashes === null;
    this.el.classList.toggle('too-small', small);
    if (small) {
      this.el.replaceChildren(h('span', { className: 'dash-too-small' }, this.tooSmallText));
      this.el.setAttribute('aria-label', 'Too small: a Dash does nothing to it yet');
      return;
    }
    // Up to HAZARD_HEALTH.pipCap pips one by one; past it (a Hazard far bigger than the Bunny), one pip and the count.
    if (dashes <= HAZARD_HEALTH.pipCap) {
      this.el.replaceChildren(...Array.from({ length: dashes }, () => h('span', { className: 'dash-pip' })));
    } else {
      this.el.replaceChildren(h('span', { className: 'dash-pip' }), h('span', { className: 'dash-count' }, `×${dashes}`));
    }
    this.el.setAttribute('aria-label', dashes === 1 ? 'One Dash breaks it' : `${dashes} Dashes break it`);
  }
}

/** Most hit-pip tags shown at once (the nearest Hazards first, by distance from the Bunny). */
const MAX_TAGS = 8;
/** Scratch list of the Hazards in range, sorted nearest first each frame. */
const near: { hz: Hazard; d: number }[] = [];
/** A tag sits above its Hazard on screen, this many on-screen body radii up from its centre. */
const TAG_LIFT = 1.25;

const _p = new Vector3();
const _q = new Vector3();
const _size = new Vector2();

/** The hit-pip tags over Hazards near the Bunny (see the file header). */
function installHazardTags(game: Game): void {
  const layer = h('div', { className: 'hazard-tags' });
  layer.setAttribute('aria-hidden', 'true');
  const pool: Array<{ el: HTMLElement; pips: DashPips; x: number; y: number; shown: boolean }> = [];
  const tag = (i: number) => {
    let t = pool[i];
    if (!t) {
      const pips = new DashPips('too small');
      const el = h('div', { className: 'hazard-tag' }, pips.el);
      el.hidden = true;
      layer.append(el);
      t = { el, pips, x: NaN, y: NaN, shown: false };
      pool.push(t);
    }
    return t;
  };
  game.hud.addWidget({
    id: 'hazard-tags',
    el: layer,
    update(g) {
      const run = g.run;
      let used = 0;
      if (run && !run.ended) {
        const b = run.bunny;
        const range = readoutRange(run);
        g.camera.updateMatrixWorld();
        g.renderer.getSize(_size);
        near.length = 0;
        for (const hz of run.hazards.hazards) {
          if (hz.dead || !hz.health || hz.intangible) continue;
          const d = Math.hypot(hz.x - b.x, hz.z - b.z) - bodyRadius(hz);
          if (d <= range) near.push({ hz, d });
        }
        near.sort((a, c) => a.d - c.d);
        for (const { hz } of near) {
          if (used >= MAX_TAGS) break;
          const r = bodyRadius(hz);
          _p.set(hz.x, 0, hz.z).project(g.camera);
          if (_p.z > 1 || Math.abs(_p.x) > 1.05 || Math.abs(_p.y) > 1.05) continue;
          // The body's radius on screen, from a point on its rim across the view.
          _q.set(hz.x + r, 0, hz.z).project(g.camera);
          const screenR = Math.hypot((_q.x - _p.x) * _size.x, (_q.y - _p.y) * _size.y) * 0.5;
          const t = tag(used++);
          t.pips.set(hazardDashes(run, hz));
          const x = Math.round(((_p.x + 1) / 2) * _size.x);
          const y = Math.round(((1 - _p.y) / 2) * _size.y - screenR * TAG_LIFT);
          if (x !== t.x || y !== t.y) {
            t.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
            t.x = x;
            t.y = y;
          }
          if (!t.shown) t.el.hidden = !(t.shown = true);
        }
      }
      for (let i = used; i < pool.length; i++) {
        const t = pool[i]!;
        if (t.shown) t.el.hidden = !(t.shown = false);
      }
    },
  });
  // Under the HUD cards, over the whole view (not in a corner slot).
  game.hud.el.prepend(layer);
}

export function installHazardHud(game: Game): void {
  installHazardTags(game);
  // Fight news is stale a few seconds late: while a narrator caption holds the banner, it is a toast.
  const announce = (title: string, subtitle: string, duration: number) => {
    // Keyed by the whole text, so a new hit count doesn't merge into an older one.
    if (game.hud.bannerBusy) game.hud.toast(`${title} ${subtitle}`, { key: `boss:${title} ${subtitle}`, tone: 'hazard', short: title });
    else game.hud.banner(title, { subtitle, variant: 'boss', duration });
  };

  let bossId: number | null = null;
  const currentBoss = (): Hazard | undefined => (bossId !== null ? game.run?.hazards.hazards.find((hz) => hz.id === bossId && !hz.dead) : undefined);
  game.events.on('runStarted', () => {
    bossId = null;
  });
  game.events.on('bossSpawned', (e) => {
    bossId = e.hazardId;
  });
  game.events.on('bossStunned', (e) => (e.cause === 'indigestion' ? announce('Indigestion!', 'It ate too fast. Ram it!', 1.8) : announce('Stunned!', 'Ram it!', 1.6)));
  // Sagittarius A* swallowed a star cluster: how full it is (two star clusters in a few seconds stun it).
  game.events.on('bossSwallowed', (e) => {
    if (e.fullness < e.threshold) announce('Gulp!', `Indigestion ${+e.fullness.toFixed(1)}/${e.threshold}`, 1.4);
  });
  // A boss with Gone Rogue health (the House's Robo-Vac 9000): Dash hits on its weak point.
  game.events.on('hazardDamaged', (e) => {
    if (!e.boss) return;
    if (e.tooSmall) {
      announce('Too small!', 'Grow bigger before it hurts', 1.4);
      return;
    }
    game.hud.flash('boss-health', 'hit');
    if (e.health > 0) announce('Hit!', `${Math.ceil((e.health / e.maxHealth) * 100)}% health left`, 1.6);
  });
  game.events.on('bossHit', (e) => {
    game.hud.flash('boss-health', 'hit');
    game.hud.flash('boss-tug', 'hit');
    // The last hit breaks it: the cleared banner says so.
    const left = e.maxHits - e.hits;
    if (left <= 0) return;
    if (currentBoss() instanceof TheExpansion) announce(`Notch ${e.hits}/${e.maxHits}`, 'Gravity holds it. Eat big!', 1.8);
    else announce(`Hit! ${e.hits}/${e.maxHits}`, left === 1 ? 'One more breaks it!' : `${left} more to break it`, 1.8);
  });
  // The Expansion: the bar bottomed out, or it collapses.
  game.events.on('bossRip', () => announce('Big Rip!', 'Space tore. Eat the big strands to pull it back!', 1.8));
  game.events.on('bossCollapse', () => announce('Collapse!', 'Everything falls into one place.', 2.2));
  // The boss is gone: drop the fight news and stale captions still queued, so the cleared banner
  // (and the Keepsake reveal behind it) come at once.
  game.events.on('bossDefeated', () => game.hud.clearBanner());
  game.events.on('hazardRemoved', (e) => {
    if (e.hazardId === bossId) bossId = null;
  });

  const name = h('div', { className: 'boss-health-name' });
  const pips = h('div', { className: 'boss-pips', role: 'img' });
  // A boss with a health pool: the same hit pips as over a Hazard, or the "too small" mark.
  const dashes = new DashPips('Too small to hurt it');
  const barFill = h('div', { className: 'boss-health-fill' });
  const bar = h('div', { className: 'boss-health-bar', role: 'img' }, barFill);
  const absorb = h('div', { className: 'boss-health-absorb' });
  const card = h('div', { className: 'boss-health' }, name, pips, dashes.el, bar, absorb);
  card.hidden = true;
  let shownLeft = -1;
  game.hud.addWidget({
    id: 'boss-health',
    slot: 'top-center',
    el: card,
    update(g) {
      const run = g.run;
      const boss = currentBoss();
      const health = bossHealth(boss);
      const hp = boss?.health;
      // The Expansion is never absorbed: its tug-of-war bar replaces this card.
      card.hidden = !boss || !run || (!health && !hp) || boss instanceof TheExpansion;
      if (card.hidden || !boss || !run) return;
      const title = bossDisplayName(boss.def.id, boss.def.name);
      if (name.textContent !== title) name.textContent = title;
      // Health pool (bar) or the inherited Hits (pips).
      pips.hidden = !health;
      bar.hidden = dashes.el.hidden = !hp;
      if (hp) {
        dashes.set(hazardDashes(run, boss));
        const pct = Math.ceil(hp.fraction * 100);
        barFill.style.width = `${pct}%`;
        bar.setAttribute('aria-label', `${pct}% health left`);
      }
      if (health) {
        const left = health.maxHits - health.hits;
        if (left !== shownLeft || pips.children.length !== health.maxHits) {
          renderPips(pips, left, health.maxHits);
          shownLeft = left;
        }
      }
      const need = absorbRadiusFor(boss.size, run.bunny.stats.get('absorbRatio'));
      const can = run.bunny.radius >= need;
      card.classList.toggle('absorbable', can);
      const text = can ? 'Big enough: absorb it now!' : `or grow to ${formatLength(need * run.unit, AREAS[run.area].readout)} and absorb it`;
      if (absorb.textContent !== text) absorb.textContent = text;
    },
  });

  installTugBar(game, () => bossId);
}

/** The Expansion's tug-of-war bar (top centre, under the Tier card). */
function installTugBar(game: Game, bossId: () => number | null): void {
  const ghost = h('div', { className: 'boss-tug-pending' });
  const fill = h('div', { className: 'boss-tug-fill' });
  const marker = h('div', { className: 'boss-tug-marker' });
  const ticks = h('div', { className: 'boss-tug-ticks' });
  const bar = h('div', { className: 'boss-tug-bar' }, ghost, fill, ticks, marker);
  const pips = h('div', { className: 'boss-pips boss-tug-pips', role: 'img' });
  const el = h(
    'div',
    { className: 'boss-tug' },
    h('div', { className: 'boss-tug-title' }, h('span', {}, 'The Expansion'), pips),
    h('div', { className: 'boss-tug-row' }, h('span', { className: 'boss-tug-end boss-tug-gravity' }, 'Gravity'), bar, h('span', { className: 'boss-tug-end boss-tug-expansion' }, 'Expansion')),
  );
  el.setAttribute('role', 'meter');
  el.setAttribute('aria-label', 'Gravity against the Expansion');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  el.hidden = true;
  let shown = -1;
  let notches = -1;
  game.hud.addWidget({
    id: 'boss-tug',
    slot: 'top-center',
    el,
    update(g) {
      const id = bossId();
      const boss = id !== null ? g.run?.hazards.hazards.find((hz) => hz.id === id && !hz.dead) : undefined;
      const tug = boss instanceof TheExpansion ? boss : null;
      el.hidden = !tug;
      if (!tug) return;
      // A tick at each notch but the last (the bar's end), passed ones lit.
      if (ticks.children.length !== tug.maxHits - 1) {
        ticks.replaceChildren(
          ...Array.from({ length: tug.maxHits - 1 }, (_, i) => {
            const t = h('span', { className: 'boss-tug-tick' });
            t.style.left = `${expansionNotch(tug.cfg, i + 1, tug.maxHits) * 100}%`;
            return t;
          }),
        );
        notches = -1;
      }
      if (tug.hits !== notches) {
        notches = tug.hits;
        [...ticks.children].forEach((c, i) => c.classList.toggle('passed', i < tug.hits));
        renderPips(pips, tug.maxHits - tug.hits, tug.maxHits);
      }
      const pct = Math.round(tug.gravity * 1000) / 10;
      ghost.style.width = `${Math.min(100, Math.round((tug.gravity + tug.pending) * 1000) / 10)}%`;
      if (pct === shown) return;
      // Falling: the expansion side pulses; low: the whole bar warns of the Big Rip.
      el.classList.toggle('losing', pct < shown);
      // Close to the Big Rip's floor (it rises with each notch passed).
      el.classList.toggle('danger', tug.gravity < tug.ripFloor + 0.15 && tug.state === 'expanding');
      shown = pct;
      fill.style.width = `${pct}%`;
      marker.style.left = `${pct}%`;
      el.setAttribute('aria-valuenow', String(Math.round(pct)));
    },
  });
}
