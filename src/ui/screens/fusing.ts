/**
 * The Fusing screen (docs/design.md, "Fusing (end of Run)"): shown before the results when a ranked
 * Run carried Trinkets (`game.resultsScreen`, set in src/meta/install.ts). The player picks pairs of
 * the Run's Trinkets, one pair per Keepsake earned (1 for finishing, 1 more for beating the boss); with
 * too few left for a pair the last one fuses alone, one rarity lower. Each planned pair shows what it
 * makes (and whether the recipe is new). Fuse credits them to the shared Hoard; leftovers are lost.
 * Rules: src/meta/fusing.ts. Params: the `runEnded` payload, passed on to the results (or the title,
 * when the Run was quit to the title from pause: `Game.continueAfterRun`).
 *
 * Keys: 1–9 pick a Trinket, Backspace undoes the last pick, Enter fuses (then continues).
 */
import type { GameEvents } from '../../core/events';
import { keepsakeLabel } from '../../data/keepsakes';
import { FUSING } from '../../data/sharedKeepsakes';
import type { Game } from '../../game/game';
import { fusingSession, fusingSlots, fuseLone, fusePair, resolveFusing, type Fused, type FusingOffer } from '../../meta/fusing';
import { getMeta } from '../../meta/meta';
import { scrollArea } from '../components';
import { keepsakeChip } from '../keepsakeUi';
import { h, registerScreen } from '../screens';
import '../roguelike.css';

type RunEnded = GameEvents['runEnded'];

/** The groups the picks make so far: pairs in pick order, then the lone Trinket once only one is left. */
export function fusingGroups(offer: FusingOffer, picks: readonly string[]): string[][] {
  const slots = fusingSlots(offer);
  const groups: string[][] = [];
  for (let i = 0; i < picks.length && groups.length < slots.pairs; i += 2) groups.push(picks.slice(i, i + 2));
  const full = groups.filter((g) => g.length === 2).length;
  if (slots.lone && full === slots.pairs) {
    const left = offer.trinkets.filter((t) => !picks.includes(t.id));
    if (left.length === 1) groups.push([left[0]!.id]);
  }
  return groups;
}

export function registerFusingScreen(): void {
  registerScreen({
    id: 'fusing',
    create(game: Game) {
      const meta = getMeta();
      const title = h('h2', { textContent: 'Fuse your Trinkets' });
      const sub = h('p', { className: 'sub' });
      const bonus = h('p', { className: 'fuse-bonus' });
      const trinkets = h('div', { className: 'fuse-trinkets' });
      const plan = h('div', { className: 'fuse-plan' });
      plan.setAttribute('aria-live', 'polite');
      const status = h('p', { className: 'fuse-status' });
      status.setAttribute('aria-live', 'polite');
      const undo = h('button', { className: 'btn', type: 'button', textContent: 'Undo · ⌫' });
      const fuse = h('button', { className: 'btn primary', type: 'button' });
      let ended: RunEnded | null = null;
      let offer: FusingOffer | null = null;
      let picks: string[] = [];
      let fused: Fused[] | null = null;

      const finish = () => {
        if (!ended) return;
        fusingSession().complete(ended.runKey);
        game.continueAfterRun(ended);
      };

      /** What group `i` makes: a pair, the lone Trinket (the group after the pairs), or nothing yet (half a pair). */
      const preview = (g: readonly string[], i: number): Fused | null => {
        if (!offer) return null;
        const ts = g.map((id) => offer!.trinkets.find((t) => t.id === id)!);
        if (ts.length === 2) return fusePair(ts[0]!, ts[1]!, offer.bonus);
        return i === fusingSlots(offer).pairs ? fuseLone(ts[0]!, offer.bonus) : null;
      };

      const render = () => {
        if (!offer) return;
        const slots = fusingSlots(offer);
        const groups = fusingGroups(offer, picks);
        const earned = offer.earned;
        const made = slots.pairs + (slots.lone ? 1 : 0);
        sub.textContent = fused
          ? 'Your new Keepsakes are under the couch. Any Character can tuck them in.'
          : `This Run earned ${earned} Keepsake${earned === 1 ? '' : 's'}. Pick two Trinkets to fuse into each one; Trinkets left over are lost.` +
            (made < earned ? ' Too few Trinkets for every Keepsake earned.' : '');
        bonus.textContent = offer.bonus > 0 ? `${offer.bossBeaten ? 'Boss beaten' : 'Reached the Boss Room'}: +${offer.bonus} rarity.` : '';
        // The buttons are rebuilt: the focused Trinket's replacement takes the focus back.
        const active = document.activeElement;
        const focusedId = active instanceof HTMLElement && trinkets.contains(active) ? active.dataset.id : undefined;
        trinkets.replaceChildren(
          ...offer.trinkets.map((t, i) => {
            const at = picks.indexOf(t.id);
            const b = h(
              'button',
              { className: `fuse-trinket${at >= 0 ? ' picked' : ''}`, type: 'button' },
              h('span', { className: 'perk-key', textContent: String(i + 1) }),
              h('span', { className: 'fuse-icon', textContent: t.icon }),
              h('span', { className: 'fuse-name', textContent: t.name }),
              ...(at >= 0 ? [h('span', { className: 'fuse-slot', textContent: `Keepsake ${Math.floor(at / 2) + 1}` })] : []),
            );
            b.dataset.id = t.id;
            b.setAttribute('aria-pressed', String(at >= 0));
            b.disabled = !!fused || (at < 0 && picks.length >= slots.pairs * 2);
            b.onclick = () => toggle(t.id);
            return b;
          }),
        );
        if (focusedId) [...trinkets.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.dataset.id === focusedId)?.focus({ preventScroll: true });
        const results = fused ?? groups.map((g, i) => preview(g, i)).filter((f): f is Fused => f !== null);
        plan.replaceChildren(
          ...results.map((f) => {
            const known = meta.knowsRecipe(f.key);
            const from = f.from.map((id) => offer!.trinkets.find((t) => t.id === id)?.name ?? id).join(' + ');
            return h(
              'div',
              { className: 'fuse-result' },
              h('span', { className: 'fuse-from', textContent: `${from}${f.from.length === 1 ? ` (alone, ${FUSING.loneDrop} rarity lower)` : ''} →` }),
              keepsakeChip(f.ref, { describe: true }),
              ...(!known && !fused ? [h('span', { className: 'fuse-new', textContent: 'New recipe' })] : []),
            );
          }),
        );
        if (!results.length) plan.append(h('p', { className: 'fuse-hint', textContent: 'Pick a Trinket to start.' }));
        undo.hidden = !!fused;
        undo.disabled = picks.length === 0;
        const complete = groups.length === made && groups.slice(0, slots.pairs).every((g) => g.length === 2);
        fuse.textContent = fused ? 'Continue · Enter' : `Fuse · Enter`;
        fuse.disabled = !fused && !complete;
      };

      const toggle = (id: string) => {
        if (!offer || fused) return;
        const at = picks.indexOf(id);
        if (at >= 0) picks = picks.filter((p) => p !== id);
        else if (picks.length < fusingSlots(offer).pairs * 2) picks = [...picks, id];
        render();
      };

      const doFuse = () => {
        if (!offer || !ended) return;
        if (fused) return finish();
        const r = resolveFusing(offer, fusingGroups(offer, picks));
        if (!r.ok) return;
        fused = r.fused;
        meta.creditFused(r.fused);
        fusingSession().complete(ended.runKey);
        render();
        fuse.focus({ preventScroll: true });
        status.textContent = `Fused ${r.fused.map((f) => keepsakeLabel(f.ref)).join(', ')}.`;
      };
      undo.onclick = () => {
        picks = picks.slice(0, -1);
        render();
      };
      fuse.onclick = doFuse;

      return {
        el: h(
          'div',
          { className: 'panel rl-panel perk-draft fuse' },
          title,
          sub,
          bonus,
          scrollArea('perk-body', h('div', {}, trinkets, plan)),
          status,
          h('div', { className: 'rl-row' }, undo, fuse),
          h('p', { className: 'hint key-hint', textContent: '1–9 pick · ⌫ undo · Enter fuse' }),
        ),
        enter(params) {
          ended = (params as RunEnded | undefined) ?? null;
          offer = ended ? fusingSession().offerFor(ended) : null;
          picks = [];
          fused = null;
          status.textContent = '';
          if (!offer) {
            if (ended) game.continueAfterRun(ended);
            return;
          }
          render();
        },
        onKey(e) {
          if (e.repeat) return false;
          const n = /^Digit([1-9])$/.exec(e.code) ?? /^Numpad([1-9])$/.exec(e.code);
          if (n) {
            const t = offer?.trinkets[Number(n[1]) - 1];
            if (t) toggle(t.id);
            return true;
          }
          if (e.code === 'Backspace' && !fused) {
            picks = picks.slice(0, -1);
            render();
            return true;
          }
          if (e.code === 'Enter' || e.code === 'NumpadEnter') {
            if (!fuse.disabled) doFuse();
            return true;
          }
          return e.code === 'Escape';
        },
      };
    },
  });
}
