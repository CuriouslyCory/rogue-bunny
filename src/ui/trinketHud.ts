/**
 * The Run's Trinkets on the HUD (read-only): a small card under the Perk row in the top-right
 * corner listing each Trinket (icon, name, tags) and, per tag carried, progress toward its set
 * bonus ("Sharp 2/3", highlighted once active). Hidden while the Run has none. Content comes from
 * trinketHudModel (./trinketHudModel.ts); the card is rebuilt only when the Run's Trinkets change.
 * On phones the card shows icons only (Trinket icons, then "📍 2/3" pills) so it fits beside the
 * Room card; names and tags stay in each element's title and aria-label.
 */
import type { Run } from '../game/run';
import type { Hud } from './hud';
import { h } from './screens';
import { trinketHudModel } from './trinketHudModel';

export function trinketWidget(hud: Hud): void {
  const list = h('ul', { className: 'trinket-list' });
  const sets = h('div', { className: 'trinket-sets' });
  const el = h('div', { className: 'hud-card hud-trinkets', hidden: true }, list, sets);
  el.setAttribute('aria-label', 'Trinkets');
  let shownRun: Run | null = null;
  let shownCount = -1;
  /** The set size shown (the Collector Perk lowers it mid-Run). */
  let shownNeed = -1;
  hud.addWidget({
    id: 'trinkets',
    slot: 'top-right',
    el,
    update(g) {
      const run = g.run;
      const count = run?.trinkets.length ?? 0;
      const need = run?.setBonusCount ?? -1;
      if (run === shownRun && count === shownCount && need === shownNeed) return;
      shownRun = run;
      shownCount = count;
      shownNeed = need;
      el.hidden = !run || count === 0;
      if (!run || count === 0) return;
      const m = trinketHudModel(run);
      list.replaceChildren(
        ...m.rows.map((r) => {
          const row = h(
            'li',
            { className: 'trinket-row', title: `${r.name} (${r.tags.join(', ')}): ${r.description}` },
            h('span', { className: 'trinket-icon', textContent: r.icon }),
            h('span', { className: 'trinket-name', textContent: r.name }),
            h('span', { className: 'trinket-tags', textContent: r.tags.join(' · ') }),
          );
          row.setAttribute('aria-label', `${r.name}, ${r.tags.join(' and ')}`);
          return row;
        }),
      );
      sets.replaceChildren(
        ...m.sets.map((s) => {
          const pill = h('span', { className: `trinket-set${s.active ? ' active' : ''}`, title: s.active ? `${s.name} set: ${s.description}` : `${s.name}: ${s.count} of ${s.need} for the set bonus (${s.description})` }, `${s.icon} `, h('span', { className: 'trinket-set-name', textContent: `${s.name} ` }), s.progress);
          pill.setAttribute('aria-label', s.active ? `${s.name} set bonus active` : `${s.name} ${s.count} of ${s.need}`);
          return pill;
        }),
      );
    },
  });
}
