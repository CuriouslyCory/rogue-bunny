/**
 * The Lint Trader's stall (docs/design.md, "Surplus becomes Lint"), with the Run paused: opened
 * when the Bunny enters a Lint Trader's Room (`roomRewarded` with the `shop` reward, src/ui/areaHud.ts)
 * and again from the HUD's Room card or B while in it. One row per offer of `run.floor.trader`
 * (src/game/trader.ts): its price in Lint, and the same price in mass with the size the Bunny would
 * be left at (marked when that is below the Doors' minimum). Keys: 1–6 pay with Lint, Shift + 1–6
 * with mass; arrows move the cursor, Enter pays with Lint and M with mass; Esc or B leaves. The
 * screen only reads the Run; every purchase is `run.buy`.
 */
import { CURRENCY, formatCurrency } from '../../data/currency';
import { formatLength } from '../../data/units';
import { formatWindow } from '../../game/floor';
import type { Game } from '../../game/game';
import { describeItem, type TraderPayment, type TraderRefusal } from '../../game/trader';
import { trinketTagLine } from '../../trinkets';
import { button, scrollArea } from '../components';
import { h, registerScreen } from '../screens';
import '../roguelike.css';
import '../trader.css';

const ID = 'trader';
/** Pointer and key input is ignored this long after the stall opens (the player was steering). */
const ARM_DELAY = 0.3;

const KIND_TAGS = { perk: 'Perk · lasts the Run', heal: 'Heal', pickup: 'Pickup · starts when you leave the stall' } as const;

/** What a refused purchase tells the player. */
const REFUSED: Record<TraderRefusal, string> = {
  closed: 'The stall is closed',
  sold: 'Already sold',
  unavailable: 'You can’t take that one any more',
  currency: `Not enough ${CURRENCY.name}`,
  mass: 'You can’t pay that with mass',
  full: 'Nothing to regrow',
};

/** True while the Run is in a Lint Trader's Room with its stall. */
export function traderOpen(game: Game): boolean {
  const run = game.run;
  return !!run && !run.ended && !!run.floor?.trader;
}

/** Opens the stall from play, in a Lint Trader's Room only. True if it is (now) shown. */
export function openTrader(game: Game): boolean {
  if (!traderOpen(game)) return false;
  const at = game.screens.current?.id;
  if (at === ID) return true;
  if (at !== 'playing') return false;
  game.go(ID);
  return true;
}

export function registerTraderScreen(): void {
  registerScreen({
    id: ID,
    simulate: false,
    hud: true,
    create(game) {
      const wallet = h('div', { className: 'rl-wallet trader-wallet' });
      const sub = h('p', { className: 'trader-sub' });
      const note = h('p', { className: 'trader-note' });
      note.setAttribute('role', 'status');
      note.setAttribute('aria-live', 'polite');
      const list = h('div', { className: 'shop-list trader-list' });
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'For sale');
      const leave = button('Leave the stall', () => armed <= 0 && game.go('playing'), { icon: '↩', className: 'trader-leave' });
      leave.title = 'Back to the room (Esc or B)';
      const el = h(
        'div',
        { className: 'panel rl-panel shop trader' },
        h('div', { className: 'shop-head' }, h('h2', { textContent: '⚖ Lint Trader' }), wallet),
        sub,
        scrollArea('shop-body', list),
        note,
        leave,
      );

      let armed = 0;
      let cursor = 0;
      let rows: HTMLElement[] = [];

      const pay = (i: number, how: TraderPayment) => {
        const run = game.run;
        if (armed > 0 || !run) return;
        const offer = run.floor?.trader?.[i];
        const r = run.buy(i, how);
        cursor = i;
        if (r.ok) note.textContent = `Bought ${describeItem(r.offer.item).name}${how === 'mass' ? ' with mass' : ''}`;
        else note.textContent = offer ? REFUSED[r.reason] : REFUSED.unavailable;
        note.classList.toggle('bad', !r.ok);
        render();
      };

      const render = () => {
        const run = game.run;
        const f = run?.floor;
        const stall = f?.trader;
        if (!run || !f || !stall) return;
        const size = run.bunny.realRadius;
        const min = f.window.min;
        wallet.textContent = `${CURRENCY.icon} ${formatCurrency(run.currency)}`;
        sub.textContent = `You are ${formatLength(size)} · Doors ${formatWindow(f.window)} · pay with ${CURRENCY.name} or with your own mass`;
        cursor = Math.min(cursor, Math.max(0, stall.length - 1));
        rows = stall.map((o, i) => {
          const d = describeItem(o.item);
          const after = run.radiusAfterMass(o.price);
          const canMass = o.mass && after >= run.bunny.coreRealRadius;
          const below = canMass && after < min;
          const lint = h('button', { type: 'button', className: 'btn shop-buy trader-pay' });
          const mass = h('button', { type: 'button', className: `btn shop-buy trader-mass${below ? ' warn' : ''}` });
          if (o.sold) {
            lint.textContent = 'Sold';
            lint.disabled = true;
            mass.hidden = true;
          } else {
            lint.textContent = `${CURRENCY.icon} ${o.price}`;
            lint.disabled = run.currency < o.price;
            if (!lint.disabled) lint.classList.add('primary');
            lint.setAttribute('aria-label', `Buy ${d.name} for ${formatCurrency(o.price)}`);
            mass.hidden = !o.mass;
            mass.disabled = !canMass;
            mass.textContent = canMass ? `Mass → ${formatLength(after)}` : 'Too small';
            mass.title = below ? `Leaves you below the Doors' ${formatLength(min)}: grow back before you leave` : `Pay ${o.price} ${CURRENCY.name}'s worth of your mass`;
            mass.setAttribute('aria-label', canMass ? `Buy ${d.name} with mass, leaving you ${formatLength(after)}${below ? `, below the Doors' ${formatLength(min)}` : ''}` : `${d.name}: too small to pay with mass`);
          }
          lint.onclick = () => pay(i, 'currency');
          mass.onclick = () => pay(i, 'mass');
          const row = h(
            'div',
            { className: `shop-item trader-item${o.sold ? ' sold' : ''}${i === cursor ? ' hot' : ''}` },
            h('span', { className: 'shop-icon' }, h('span', { className: 'trader-key', textContent: String(i + 1) }), d.icon),
            h('div', { className: 'shop-text' }, h('strong', { textContent: d.name }), h('span', { textContent: d.description }), h('span', { className: 'trader-tag', textContent: o.item.kind === 'trinket' ? `Trinket · ${trinketTagLine(o.item.id)}` : KIND_TAGS[o.item.kind] })),
            h('div', { className: 'trader-buttons' }, lint, mass),
          );
          row.onpointerenter = () => moveTo(i);
          return row;
        });
        list.replaceChildren(...rows);
      };

      const moveTo = (i: number) => {
        cursor = i;
        rows.forEach((r, k) => r.classList.toggle('hot', k === i));
      };

      /**
       * Arrow keys move the cursor: a purchase button focused by Tab follows it to the same button
       * on the new row (or that row's other button), so Enter never buys from a row the cursor left.
       */
      const step = (by: number) => {
        const count = rows.length;
        moveTo((cursor + by + count) % count);
        const row = rows[cursor];
        row?.scrollIntoView({ block: 'nearest' });
        const focused = document.activeElement;
        if (!(focused instanceof HTMLButtonElement) || !list.contains(focused) || row?.contains(focused)) return;
        const usable = [...(row?.querySelectorAll('button') ?? [])].filter((b) => !b.disabled && !b.hidden);
        const kind = focused.classList.contains('trader-mass') ? 'trader-mass' : 'trader-pay';
        const next = usable.find((b) => b.classList.contains(kind)) ?? usable[0];
        if (next) next.focus();
        else focused.blur();
      };

      return {
        el,
        enter() {
          armed = ARM_DELAY;
          note.textContent = '';
          note.classList.remove('bad');
          if (!traderOpen(game)) {
            if (game.run && !game.run.ended) game.go('playing');
            return;
          }
          cursor = 0;
          render();
          // No autofocus: Space (Dash) held into the stall would "click" a focused button.
          (document.activeElement as HTMLElement | null)?.blur?.();
        },
        update(dt) {
          armed = Math.max(0, armed - dt);
        },
        onKey(e) {
          if (e.repeat) return false;
          const n = /^Digit([1-9])$/.exec(e.code) ?? /^Numpad([1-9])$/.exec(e.code);
          if (n) {
            pay(Number(n[1]) - 1, e.shiftKey ? 'mass' : 'currency');
            return true;
          }
          const count = rows.length;
          if (count && (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'ArrowLeft' || e.code === 'KeyA')) {
            step(-1);
            return true;
          }
          if (count && (e.code === 'ArrowDown' || e.code === 'KeyS' || e.code === 'ArrowRight' || e.code === 'KeyD')) {
            step(1);
            return true;
          }
          if (e.code === 'Enter' || e.code === 'NumpadEnter') {
            // A focused control presses itself.
            if (document.activeElement instanceof HTMLButtonElement) return false;
            pay(cursor, 'currency');
            return true;
          }
          if (e.code === 'KeyM') {
            pay(cursor, 'mass');
            return true;
          }
          if (e.code === 'Escape' || e.code === 'KeyP' || e.code === 'KeyB') {
            if (armed <= 0) game.go('playing');
            return true;
          }
          return false;
        },
      };
    },
  });
}
