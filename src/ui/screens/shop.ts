/**
 * Shop: spend Fluff on the kept Upgrades (Wide Choice, Reroll) and on unlocks that add Trinkets to
 * the pool (src/data/unlocks.ts). Reachable from title, character select and results.
 * Params: `{ back?: screenId }` (default 'title'). Purchases save immediately and feed
 * game.nextRunConfig.modifiers and .unlocks via the meta store's onChange (src/meta/install.ts).
 */
import { TRINKETS } from '../../data/trinkets';
import { UNLOCKS, type UnlockData } from '../../data/unlocks';
import { UPGRADES } from '../../data/upgrades';
import type { Game } from '../../game/game';
import { getMeta } from '../../meta/meta';
import { trinketTagLine } from '../../trinkets';
import { scrollArea } from '../components';
import { h, registerScreen } from '../screens';
import '../roguelike.css';

export interface ShopParams {
  back?: string;
}

export function registerShopScreen(): void {
  registerScreen({
    id: 'shop',
    create(game: Game) {
      const meta = getMeta();
      const wallet = h('div', { className: 'rl-wallet' });
      const list = h('div', { className: 'shop-list' });
      const done = h('button', { className: 'btn primary shop-done', type: 'button' });
      let back = 'title';

      const unlockRow = (u: UnlockData) => {
        const trinkets = u.trinkets.map((id) => TRINKETS[id]);
        const first = trinkets[0]!;
        const owned = meta.unlocked(u.id);
        const buy = h('button', { className: 'btn shop-buy', type: 'button' });
        if (owned) {
          buy.textContent = 'Unlocked';
          buy.disabled = true;
        } else {
          buy.textContent = `Unlock · ${u.cost}`;
          buy.disabled = meta.fluff < u.cost;
          if (!buy.disabled) buy.classList.add('primary');
        }
        buy.onclick = () => {
          const r = meta.buyUnlock(u.id);
          if (r.ok) game.events.emit('unlockPurchased', { unlockId: u.id, cost: r.cost, fluffLeft: meta.fluff });
          render();
        };
        const text = trinkets.map((t) => `${t.description} (${trinketTagLine(t.id)})`).join(' · ');
        return h(
          'div',
          { className: 'shop-item unlock' },
          h('span', { className: 'shop-icon', textContent: first.icon }),
          h('div', { className: 'shop-text' }, h('strong', { textContent: `${trinkets.map((t) => t.name).join(' + ')} Trinket` }), h('span', { textContent: `Adds it to the Trinket pool. ${text}` })),
          buy,
        );
      };

      const render = () => {
        wallet.textContent = `☁ ${meta.fluff} Fluff`;
        list.replaceChildren(
          h('h3', { className: 'shop-section', textContent: 'Upgrades' }),
          ...UPGRADES.map((u) => {
            const lvl = meta.level(u.id);
            const cost = meta.nextCost(u.id);
            const pips = h('span', { className: 'shop-pips' }, ...Array.from({ length: u.maxLevel }, (_, i) => h('i', { className: i < lvl ? 'on' : '' })));
            const buy = h('button', { className: 'btn shop-buy', type: 'button' });
            if (cost === null) {
              buy.textContent = 'Maxed';
              buy.disabled = true;
            } else {
              buy.textContent = `Buy · ${cost}`;
              buy.disabled = meta.fluff < cost;
              if (!buy.disabled) buy.classList.add('primary');
            }
            buy.onclick = () => {
              const r = meta.buy(u.id);
              if (r.ok) game.events.emit('upgradePurchased', { upgradeId: u.id, level: r.level, cost: r.cost, fluffLeft: meta.fluff });
              render();
            };
            return h(
              'div',
              { className: 'shop-item' },
              h('span', { className: 'shop-icon', textContent: u.icon }),
              h('div', { className: 'shop-text' }, h('strong', { textContent: u.name }), h('span', { textContent: u.description })),
              pips,
              buy,
            );
          }),
          h('h3', { className: 'shop-section', textContent: 'Unlocks' }),
          ...UNLOCKS.map(unlockRow),
        );
      };

      done.onclick = () => game.go(back);

      return {
        el: h('div', { className: 'panel rl-panel shop' }, h('div', { className: 'shop-head' }, h('h2', { textContent: 'Shop' }), wallet), scrollArea('shop-body', list), done),
        enter(params) {
          back = (params as ShopParams | undefined)?.back ?? 'title';
          done.textContent = back === 'characterSelect' ? 'Continue' : 'Back';
          render();
          done.focus({ preventScroll: true });
        },
        onKey(e) {
          if (!e.repeat && e.code === 'Escape') {
            game.go(back);
            return true;
          }
          return false;
        },
      };
    },
  });
}
