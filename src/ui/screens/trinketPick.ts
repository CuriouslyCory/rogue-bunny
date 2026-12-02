/**
 * The Stash's Trinket pick (shown on roomRewarded with a pick waiting; Run paused). Renders
 * `run.trinketPick` (src/trinkets/pick.ts) and turns input into `choose` / `reroll`: pick 1 of 3 with
 * keys 1–3, mouse or touch; R or the Reroll button rerolls if the Reroll Upgrade's reroll (shared with
 * the Perk draft) is left. Each card shows the Trinket's tags and rarity, how many of each tag the
 * Run already carries, and the set bonus a tag would complete. Closes once no pick is left.
 */
import { SET_BONUSES } from '../../data/trinkets';
import type { Game } from '../../game/game';
import { trinketTagLine } from '../../trinkets';
import { scrollArea } from '../components';
import { h, registerScreen } from '../screens';
import '../roguelike.css';

/** Opens the pick if the Run has one waiting and it isn't open yet. */
export function openTrinketPick(game: Game): void {
  if (!game.run?.trinketPick.active) return;
  if (game.screens.current?.id !== 'trinketPick' && game.screens.current?.id !== 'perkDraft') game.go('trinketPick');
}

/** Pointer input is ignored this long after the modal opens (avoids stray clicks while steering). */
const ARM_DELAY = 0.3;

export function registerTrinketPickScreen(): void {
  registerScreen({
    id: 'trinketPick',
    simulate: false,
    hud: true,
    create(game) {
      const title = h('h2', { textContent: 'Stash! Pick a Trinket' });
      const sub = h('p', { className: 'sub' });
      const cards = h('div', { className: 'perk-cards' });
      const reroll = h('button', { className: 'btn', type: 'button' });
      const footer = h('div', { className: 'rl-row' }, reroll);
      let shown = 0;
      let armed = 0;

      const sync = () => {
        const run = game.run;
        const pick = run?.trinketPick;
        if (!run || !pick?.active) {
          if (run && !run.ended) game.go('playing');
          return;
        }
        const { serial, trinkets } = pick.offer;
        if (serial === shown) return;
        shown = serial;
        const need = run.setBonusCount;
        sub.textContent = `It sticks in your fur for the rest of this Run. ${need} sharing a tag give a set bonus.`;
        cards.replaceChildren(
          ...trinkets.map((t, i) => {
            // "Sharp 2/3 → set bonus: …" for each tag this Trinket would add to.
            const sets = t.tags.map((tag) => {
              const n = run.tagCount(tag) + 1;
              const set = SET_BONUSES[tag];
              return n === need ? `${set.icon} ${set.name} set: ${set.description}` : `${set.name} ${Math.min(n, need)}/${need}`;
            });
            const card = h(
              'button',
              { className: 'perk-card', type: 'button' },
              h('span', { className: 'perk-key', textContent: String(i + 1) }),
              h('span', { className: 'perk-icon', textContent: t.icon }),
              h('span', { className: 'perk-name', textContent: t.name }),
              h('span', { className: 'perk-desc', textContent: t.description }),
              h('span', { className: 'perk-tag', textContent: trinketTagLine(t.id) }),
              h('span', { className: 'perk-tag', textContent: sets.join(' · ') }),
            );
            card.onclick = () => {
              if (armed <= 0 && game.run?.trinketPick === pick && pick.choose(t.id, serial)) sync();
            };
            return card;
          }),
        );
        reroll.hidden = pick.rerolls <= 0;
        reroll.disabled = !pick.canReroll;
        reroll.textContent = `🎲 Reroll (${pick.rerollsLeft}) · R`;
        (document.activeElement as HTMLElement | null)?.blur?.();
      };

      const doReroll = () => {
        if (game.run?.trinketPick.reroll()) sync();
      };
      reroll.onclick = () => {
        if (armed <= 0) doReroll();
      };

      const chooseAt = (i: number) => {
        const pick = game.run?.trinketPick;
        const t = pick?.offer.trinkets[i];
        if (pick && t && pick.choose(t.id, pick.offer.serial)) sync();
      };

      return {
        el: h('div', { className: 'panel rl-panel perk-draft' }, title, sub, scrollArea('perk-body', cards), footer),
        enter() {
          armed = ARM_DELAY;
          shown = 0;
          sync();
        },
        update(dt) {
          armed = Math.max(0, armed - dt);
        },
        onKey(e) {
          if (e.repeat) return false;
          const n = /^Digit([1-9])$/.exec(e.code) ?? /^Numpad([1-9])$/.exec(e.code);
          if (n) {
            chooseAt(Number(n[1]) - 1);
            return true;
          }
          if (e.code === 'KeyR') {
            if (armed <= 0) doReroll();
            return true;
          }
          // Swallow Esc/P so they don't skip the pick.
          return e.code === 'Escape' || e.code === 'KeyP';
        },
      };
    },
  });
}
