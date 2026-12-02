/**
 * Under the Couch: the Bunny's hoard. One tab per Character; its Hoard as a grid of Keepsake types
 * (rows) by rarity (columns) with counts. Choosing a cell shows the Keepsake with Felt (3 → 1 of the
 * next rarity, for 3× the inputs' shed value, up to one rarity above the peak of the best boss that Character
 * has beaten) and Shed (discard one for 40 × r² Fluff). Compact (phone) layouts show one list per type with
 * the buttons inline. Stitched Ability Keepsakes (with a tag) are listed under the grid.
 * The last tab holds the shared Keepsakes (from Fusing; Felt up to Mythic, Shed), Stitching (two
 * different Keepsakes, for Fluff: src/meta/fusing.ts) and the recipe book (known results, "?" for
 * untried ones). Reachable from Character select and results (key U).
 *
 * Params: `{ back?: screenId, characterId?: string }` (default back: 'characterSelect').
 * Keys: 1–4 or Q/E switch tab, arrows move in the grid, F felts, X sheds, Esc / U go back.
 */
import { CHARACTERS, DEFAULT_CHARACTER_ID, getCharacter } from '../../data/characters';
import { getAbility } from '../../data/abilities';
import { AREA_BOSSES } from '../../data/hazards';
import { BOSS_DROP_TABLES, FELT_INPUT, getKeepsakeType, getRarity, hoardKey, keepsakeLabel, keepsakeTypesFor, MAX_RARITY, parseHoardKey, peakRarityForBoss, shedValue, type KeepsakeRef } from '../../data/keepsakes';
import { abilityRecipeKey, abilitySpecial, KEEPSAKE_TAGS, recipeBook, TAG_INFO } from '../../data/sharedKeepsakes';
import type { Game } from '../../game/game';
import type { StitchInput } from '../../meta/fusing';
import { hoardEntries, sharedHoardEntries } from '../../meta/hoard';
import { FIRST_FELT_CAPTION } from '../../meta/keepsakes';
import { getMeta, type FeltCheck, type StitchCheck } from '../../meta/meta';
import { COMPACT_QUERY, handleMenuKeys, isCompact, scrollArea } from '../components';
import { rarityPip, keepsakeChip, narrate } from '../keepsakeUi';
import { h, registerScreen } from '../screens';
import '../roguelike.css';

export interface UnderTheCouchParams {
  back?: string;
  characterId?: string;
}

/** Why a Stitch is blocked, in words (null when it can go ahead). */
export function stitchBlockedReason(check: StitchCheck, fluff: number): string | null {
  if (check.ok) return null;
  switch (check.reason) {
    case 'unknown':
      return 'Choose two Keepsakes.';
    case 'same':
      return 'Stitching takes two different Keepsakes (Felting merges copies).';
    case 'abilities':
      return 'Two Ability Keepsakes don’t stitch: pair one with a shared Keepsake.';
    case 'missing':
      return 'You no longer hold one of these.';
    case 'full':
      return `Already holding 99 ${check.result ? keepsakeLabel(check.result) : ''}.`;
    case 'poor':
      return `Needs ${check.cost} Fluff (you have ${fluff}).`;
  }
}

/** Why a Felt is blocked, in words (null when it can go ahead). `characterId` null: a shared Keepsake. */
export function feltBlockedReason(characterId: string | null, check: FeltCheck, count: number, fluff: number): string | null {
  if (check.ok) return null;
  const name = characterId === null ? 'This Keepsake' : getCharacter(characterId).name;
  switch (check.reason) {
    case 'unknown':
      return 'Not one of this Bunny’s Keepsakes.';
    case 'max':
      return `${getRarity(MAX_RARITY).name} is the highest rarity.`;
    case 'count':
      return `Felting takes ${FELT_INPUT} of a kind (you have ${count}).`;
    case 'ceiling': {
      if (check.ceiling === 0) return `Beat a boss with ${name} to start felting.`;
      const top = `${name} can felt up to ${getRarity(check.ceiling).name}`;
      // The first boss whose peak reaches the ceiling raises it.
      const boss = BOSS_DROP_TABLES.find((t) => (peakRarityForBoss(t.bossId) ?? 0) >= check.ceiling);
      if (!boss) return `${top}.`;
      const the = /^The /.test(boss.bossName) ? `the ${boss.bossName.slice(4)}` : `the ${boss.bossName}`;
      const built = Object.values(AREA_BOSSES).some((b) => b.id === boss.bossId);
      return built ? `${top}. Beat ${the} to go higher.` : `${top} until ${the} arrives.`;
    }
    case 'full':
      return `Already holding 99 ${check.result ? keepsakeLabel(check.result) : ''}.`;
    case 'poor':
      return `Needs ${check.cost} Fluff (you have ${fluff}).`;
  }
}

export function registerUnderTheCouchScreen(): void {
  registerScreen({
    id: 'underTheCouch',
    create(game: Game) {
      const meta = getMeta();
      let back = 'characterSelect';
      let charIndex = 0;
      /** Selected cell: type row and rarity. */
      let row = 0;
      let rarity = 1;
      let active = false;
      let compact = isCompact();

      const wallet = h('div', { className: 'rl-wallet' });
      const tabs = h('div', { className: 'utc-tabs' });
      tabs.setAttribute('role', 'tablist');
      const ceilingLine = h('p', { className: 'utc-ceiling' });
      const body = h('div', { className: 'utc-body' });
      const detail = h('div', { className: 'utc-detail' });
      detail.setAttribute('aria-live', 'polite');
      const status = h('p', { className: 'utc-status' });
      status.setAttribute('aria-live', 'polite');
      const done = h('button', { className: 'btn primary', type: 'button', textContent: 'Back' });
      done.onclick = () => game.go(back);

      /** The last tab: the shared Keepsakes, Stitching and the recipe book. */
      const SHARED_TAB = CHARACTERS.length;
      const isShared = () => charIndex === SHARED_TAB;
      const character = () => CHARACTERS[Math.min(charIndex, CHARACTERS.length - 1)]!;
      /** Whose Hoard the tab shows (null: the shared one). */
      const owner = (): string | null => (isShared() ? null : character().id);
      const types = () => keepsakeTypesFor(character().id);
      const selected = (): KeepsakeRef => ({ type: types()[row]!.id, rarity });
      const countOf = (ref: KeepsakeRef) => (isShared() ? meta.sharedCount(ref) : meta.keepsakeCount(character().id, ref));
      /** Stitching picks: option values ("shared|key" or "<characterId>|key"). */
      let stitchA = '';
      let stitchB = '';

      /** Rarities shown as columns: all five. */
      const columns = (): number => MAX_RARITY;

      const felt = (ref: KeepsakeRef) => {
        const r = meta.felt(owner(), ref);
        if (!r.ok) return;
        status.textContent = `Felted three into ${keepsakeLabel(r.result)} for ${r.cost} Fluff.`;
        if (r.first) narrate(game, FIRST_FELT_CAPTION);
        rarity = r.result.rarity;
        render();
      };
      const shed = (ref: KeepsakeRef) => {
        const r = meta.shed(owner(), ref);
        if (r.ok) status.textContent = `Shed one ${keepsakeLabel(ref)} for ${r.fluff} Fluff.`;
      };

      /** Felt and Shed buttons for one cell, plus the blocked reason. */
      const actions = (ref: KeepsakeRef, small: boolean) => {
        const id = owner();
        const count = countOf(ref);
        const check = meta.feltCheck(id, ref);
        const next = ref.rarity < MAX_RARITY ? getRarity(ref.rarity + 1) : null;
        const feltBtn = h('button', {
          className: `btn btn-sm ${check.ok ? 'btn-primary primary' : 'btn-secondary'} utc-felt`,
          type: 'button',
          textContent: next ? `Felt ${FELT_INPUT} → ${next.name} · ${check.cost ?? 0} ☁` : 'Felt',
        });
        feltBtn.disabled = !check.ok;
        feltBtn.onclick = () => felt(ref);
        const shedBtn = h('button', { className: `btn btn-sm btn-secondary utc-shed${small ? ' utc-compact-btn' : ''}`, type: 'button', textContent: `Shed 1 · +${shedValue(ref.rarity)} ☁` });
        if (small) feltBtn.classList.add('utc-compact-btn');
        shedBtn.disabled = count < 1;
        shedBtn.onclick = () => shed(ref);
        const reason = feltBlockedReason(id, check, count, meta.fluff);
        return { feltBtn, shedBtn, reason, count };
      };

      const renderTabs = () => {
        const sum = (cells: Readonly<Record<string, number>>) => Object.values(cells).reduce((a, b) => a + b, 0);
        const tabsList: Array<{ name: string; n: number }> = [...CHARACTERS.map((c) => ({ name: c.name, n: sum(meta.hoardOf(c.id).hoard) })), { name: 'Shared', n: sum(meta.sharedHoard) }];
        tabs.replaceChildren(
          ...tabsList.map((t, i) => {
            const b = h('button', { className: 'utc-tab', type: 'button' }, h('span', { className: 'utc-tab-key key-hint', textContent: String(i + 1) }), t.name, h('span', { className: 'utc-tab-count', textContent: String(t.n) }));
            b.setAttribute('role', 'tab');
            b.setAttribute('aria-selected', String(i === charIndex));
            b.onclick = () => setCharacter(i);
            return b;
          }),
        );
      };

      /** One owned Keepsake as a row with its Felt and Shed buttons. */
      const listItem = (ref: KeepsakeRef) => {
        const a = actions(ref, true);
        const item = h('div', { className: 'utc-list-item' }, keepsakeChip(ref, { count: a.count, describe: true }), h('div', { className: 'utc-detail-actions' }, a.feltBtn, a.shedBtn));
        if (a.reason && a.count >= FELT_INPUT) item.append(h('p', { className: 'utc-reason', textContent: a.reason }));
        return item;
      };

      /** A Character's stitched Ability Keepsakes (with a tag), under its grid or lists. */
      const stitchedSection = (): HTMLElement[] => {
        const tagged = hoardEntries(character().id, meta.hoardOf(character().id)).filter((e) => e.tag);
        if (!tagged.length) return [];
        return [h('h3', { className: 'utc-section-head', textContent: 'Stitched' }), h('div', { className: 'utc-shared-list' }, ...tagged.map((e) => listItem(e)))];
      };

      /** Every Keepsake Stitching can take: the shared ones, then each Character's Ability Keepsakes. */
      const stitchOptions = (): Array<{ value: string; label: string; input: StitchInput }> => {
        const out: Array<{ value: string; label: string; input: StitchInput }> = [];
        for (const e of sharedHoardEntries(meta.sharedHoard)) out.push({ value: `shared|${hoardKey(e)}`, label: `${keepsakeLabel(e)} ×${e.count}`, input: { ref: e } });
        for (const c of CHARACTERS) {
          for (const e of hoardEntries(c.id, meta.hoardOf(c.id))) out.push({ value: `${c.id}|${hoardKey(e)}`, label: `${c.name}: ${keepsakeLabel(e)} ×${e.count}`, input: { ref: e, characterId: c.id } });
        }
        return out;
      };
      const parseOption = (value: string): StitchInput | null => {
        const [who, key] = value.split('|');
        const ref = key ? parseHoardKey(key) : null;
        if (!who || !ref) return null;
        return who === 'shared' ? { ref } : { ref, characterId: who };
      };

      const stitchSection = (): HTMLElement[] => {
        const options = stitchOptions();
        const select = (value: string, label: string, set: (v: string) => void) => {
          const s = h('select', {}) as HTMLSelectElement;
          s.setAttribute('aria-label', label);
          s.append(h('option', { value: '', textContent: label }) as HTMLOptionElement, ...options.map((o) => h('option', { value: o.value, textContent: o.label }) as HTMLOptionElement));
          s.value = options.some((o) => o.value === value) ? value : '';
          s.onchange = () => {
            set(s.value);
            render();
          };
          return s;
        };
        const a = parseOption(stitchA);
        const b = parseOption(stitchB);
        const check: StitchCheck = a && b ? meta.stitchCheck(a, b) : { ok: false, reason: 'unknown' };
        const btn = h('button', { className: `btn btn-sm ${check.ok ? 'btn-primary primary' : 'btn-secondary'}`, type: 'button', textContent: `Stitch${check.cost !== undefined ? ` · ${check.cost} ☁` : ''}` });
        btn.disabled = !check.ok;
        btn.onclick = () => {
          if (!a || !b) return;
          const r = meta.stitch(a, b);
          if (!r.ok) return;
          status.textContent = `Stitched ${keepsakeLabel(a.ref)} and ${keepsakeLabel(b.ref)} into ${keepsakeLabel(r.result)} for ${r.cost} Fluff.${r.first ? ' New recipe!' : ''}`;
          stitchA = '';
          stitchB = '';
          render();
          // The button is gone (rebuilt, and disabled with nothing chosen): keyboard focus goes to the first select.
          (body.querySelector('select[aria-label="First Keepsake"]') as HTMLSelectElement | null)?.focus({ preventScroll: true });
        };
        const preview = check.result
          ? [h('span', { className: 'fuse-from', textContent: '→' }), keepsakeChip(check.result, { describe: true }), ...(check.ok && !meta.knowsRecipe(check.key) ? [h('span', { className: 'fuse-new', textContent: 'New recipe' })] : [])]
          : [];
        const reason = a && b ? stitchBlockedReason(check, meta.fluff) : null;
        return [
          h('h3', { className: 'utc-section-head', textContent: 'Stitching' }),
          h('p', { className: 'utc-ceiling', textContent: 'Two different Keepsakes make one. A shared Keepsake stitched to an Ability Keepsake gives that Ability its tag.' }),
          h('div', { className: 'utc-stitch' }, select(stitchA, 'First Keepsake', (v) => (stitchA = v)), h('span', { textContent: '+' }), select(stitchB, 'Second Keepsake', (v) => (stitchB = v)), btn),
          h('div', { className: 'fuse-result' }, ...preview),
          ...(reason ? [h('p', { className: 'utc-reason', textContent: reason })] : []),
        ];
      };

      const bookSection = (): HTMLElement[] => {
        const row = (inputs: string, result: string, known: boolean) =>
          h('tr', {}, h('td', { textContent: inputs }), h('td', { className: known ? '' : 'unknown', textContent: known ? result : '?' }));
        const shared = recipeBook().map((e) => {
          const t = getKeepsakeType(e.result);
          return row(e.inputs, `${t?.icon ?? ''} ${t?.name ?? e.result}`, meta.knowsRecipe(e.key));
        });
        const abilities = CHARACTERS.flatMap((c) =>
          KEEPSAKE_TAGS.map((tag) => {
            const ability = getAbility(c.ability).name;
            const special = abilitySpecial(c.id, tag);
            return row(`${ability} + ${TAG_INFO[tag].name}`, special ? special.name : `${TAG_INFO[tag].name} ${ability}`, meta.knowsRecipe(abilityRecipeKey(c.id, tag)));
          }),
        );
        const known = meta.recipes.length;
        return [
          h('h3', { className: 'utc-section-head', textContent: `Recipe book · ${known} found` }),
          h('table', { className: 'utc-book' }, h('tbody', {}, ...shared, ...abilities)),
        ];
      };

      const renderShared = () => {
        detail.hidden = true;
        const owned = sharedHoardEntries(meta.sharedHoard);
        // The Stitching selects are rebuilt: a focused one's replacement takes the focus back.
        const active = document.activeElement;
        const focused = active instanceof HTMLSelectElement && body.contains(active) ? active.getAttribute('aria-label') : null;
        body.replaceChildren(
          h('div', { className: 'utc-shared-list' }, ...(owned.length ? owned.map((e) => listItem(e)) : [h('p', { className: 'utc-empty', textContent: 'None yet. Fuse a Run’s Trinkets at its end to make some.' })])),
          ...stitchSection(),
          ...bookSection(),
        );
        if (focused) [...body.querySelectorAll('select')].find((x) => x.getAttribute('aria-label') === focused)?.focus({ preventScroll: true });
      };

      const renderGrid = () => {
        const id = character().id;
        const cols = columns();
        if (rarity > cols) rarity = cols;
        const head = h('tr', {}, h('th', { className: 'utc-type-h', textContent: 'Keepsake' }));
        for (let g = 1; g <= cols; g++) {
          const th = h('th', { className: 'utc-rarity-h' }, rarityPip(g), h('span', { className: 'utc-rarity-name', textContent: getRarity(g).name }));
          head.append(th);
        }
        const ceiling = meta.feltCeiling(id);
        const rows = types().map((t, r) => {
          const tr = h('tr', {}, h('th', { className: 'utc-type', scope: 'row' }, h('span', { className: 'utc-type-icon', textContent: t.icon }), t.name));
          for (let g = 1; g <= cols; g++) {
            const ref = { type: t.id, rarity: g };
            const n = meta.keepsakeCount(id, ref);
            const cell = h('button', { className: 'utc-cell', type: 'button', textContent: n ? String(n) : '·' });
            cell.style.setProperty('--rarity', getRarity(g).color);
            cell.classList.toggle('has', n > 0);
            cell.classList.toggle('can-felt', n >= FELT_INPUT && g + 1 <= ceiling);
            const sel = r === row && g === rarity;
            cell.classList.toggle('selected', sel);
            cell.setAttribute('aria-pressed', String(sel));
            cell.setAttribute('aria-label', `${keepsakeLabel(ref)}: ${n}`);
            cell.onclick = () => {
              row = r;
              rarity = g;
              render();
              (body.querySelector('.utc-cell.selected') as HTMLElement | null)?.focus({ preventScroll: true });
            };
            tr.append(h('td', {}, cell));
          }
          return tr;
        });
        body.replaceChildren(h('table', { className: 'utc-grid' }, h('thead', {}, head), h('tbody', {}, ...rows)), ...stitchedSection());

        const ref = selected();
        const a = actions(ref, false);
        detail.hidden = false;
        detail.replaceChildren(
          keepsakeChip(ref, { count: a.count, describe: true }),
          h('div', { className: 'utc-detail-actions' }, a.feltBtn, a.shedBtn),
          ...(a.reason ? [h('p', { className: 'utc-reason', textContent: a.reason })] : []),
        );
      };

      const renderLists = () => {
        const id = character().id;
        detail.hidden = true;
        body.replaceChildren(
          ...types().map((t) => {
            const owned: KeepsakeRef[] = [];
            for (let g = 1; g <= MAX_RARITY; g++) if (meta.keepsakeCount(id, { type: t.id, rarity: g }) > 0) owned.push({ type: t.id, rarity: g });
            return h(
              'section',
              { className: 'utc-list' },
              h('h3', { className: 'utc-list-head' }, h('span', { className: 'utc-type-icon', textContent: t.icon }), t.name),
              ...(owned.length
                ? owned.map((ref) => {
                    const a = actions(ref, true);
                    const item = h('div', { className: 'utc-list-item' }, keepsakeChip(ref, { count: a.count }), h('div', { className: 'utc-detail-actions' }, a.feltBtn, a.shedBtn));
                    if (a.reason && a.count >= FELT_INPUT) item.append(h('p', { className: 'utc-reason', textContent: a.reason }));
                    return item;
                  })
                : [h('p', { className: 'utc-empty', textContent: 'None yet.' })]),
            );
          }),
          ...stitchedSection(),
        );
      };

      const render = () => {
        const c = character();
        wallet.textContent = `☁ ${meta.fluff} Fluff`;
        if (isShared()) {
          ceilingLine.textContent = 'Shared Keepsakes come from Fusing a Run’s Trinkets. Any Bunny can tuck them in; they felt up to Mythic.';
          renderTabs();
          renderShared();
          return;
        }
        const ceiling = meta.feltCeiling(c.id);
        ceilingLine.textContent =
          ceiling === 0 ? `${c.name} hasn't beaten a boss yet. Bosses leave Keepsakes in the fur of the Bunny that absorbs them.` : `${c.name} can felt up to ${getRarity(ceiling).name}.`;
        renderTabs();
        if (compact) renderLists();
        else renderGrid();
      };

      /** Starts on the first cell the Hoard holds (or the top-left one). */
      const selectFirstOwned = () => {
        const first = hoardEntries(character().id, meta.hoardOf(character().id)).find((e) => !e.tag);
        row = first ? Math.max(0, types().findIndex((t) => t.id === first.type)) : 0;
        rarity = first?.rarity ?? 1;
      };

      const setCharacter = (i: number) => {
        charIndex = (i + SHARED_TAB + 1) % (SHARED_TAB + 1);
        selectFirstOwned();
        status.textContent = '';
        render();
      };

      meta.store.onChange(() => {
        if (active) render();
      });
      const mq = typeof matchMedia === 'function' ? matchMedia(COMPACT_QUERY) : null;
      mq?.addEventListener?.('change', () => {
        compact = mq.matches;
        if (active) render();
      });

      const el = h(
        'div',
        { className: 'panel rl-panel utc' },
        h('div', { className: 'shop-head' }, h('h2', { textContent: 'Under the Couch' }), wallet),
        tabs,
        ceilingLine,
        scrollArea('utc-scroll', body),
        detail,
        status,
        h('div', { className: 'rl-row' }, done),
        h('p', { className: 'hint key-hint', textContent: '1–4 tab · arrows choose · F felt · X shed · Esc back' }),
      );

      return {
        el,
        enter(params) {
          const p = (params as UnderTheCouchParams | undefined) ?? {};
          back = p.back ?? 'characterSelect';
          done.textContent = back === 'characterSelect' ? 'Continue' : 'Back';
          const want = p.characterId ?? game.nextRunConfig.characterId ?? meta.data.lastCharacterId ?? DEFAULT_CHARACTER_ID;
          charIndex = Math.max(0, CHARACTERS.findIndex((c) => c.id === want));
          compact = isCompact();
          active = true;
          selectFirstOwned();
          status.textContent = '';
          render();
          ((compact ? null : body.querySelector('.utc-cell.selected')) as HTMLElement | null ?? done).focus({ preventScroll: true });
        },
        exit() {
          active = false;
        },
        onKey(e) {
          // A focused Stitching select keeps its own keys (arrows, typing to jump); Esc still goes back.
          if (document.activeElement instanceof HTMLSelectElement && e.code !== 'Escape') return false;
          if (e.repeat && !e.code.startsWith('Arrow')) return false;
          const n = /^Digit([1-9])$/.exec(e.code);
          if (n && Number(n[1]) <= SHARED_TAB + 1) {
            setCharacter(Number(n[1]) - 1);
            return true;
          }
          switch (e.code) {
            case 'Escape':
            case 'KeyU':
              game.go(back);
              return true;
            case 'KeyQ':
              setCharacter(charIndex - 1);
              return true;
            case 'KeyE':
              setCharacter(charIndex + 1);
              return true;
          }
          if (compact || isShared()) return handleMenuKeys(e, el);
          const focusCell = () => (body.querySelector('.utc-cell.selected') as HTMLElement | null)?.focus({ preventScroll: true });
          switch (e.code) {
            case 'ArrowLeft':
              rarity = Math.max(1, rarity - 1);
              break;
            case 'ArrowRight':
              rarity = Math.min(columns(), rarity + 1);
              break;
            case 'ArrowUp':
              row = Math.max(0, row - 1);
              break;
            case 'ArrowDown':
              row = Math.min(types().length - 1, row + 1);
              break;
            case 'KeyF':
              felt(selected());
              break;
            case 'KeyX':
              shed(selected());
              break;
            default:
              return false;
          }
          render();
          focusCell();
          return true;
        },
      };
    },
  });
}
