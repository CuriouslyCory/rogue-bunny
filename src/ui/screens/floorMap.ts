/**
 * Floor map (docs/design.md, "Run structure"): a blueprint of the seeded Floor graph
 * (`run.floor.graph`, src/world/floorGraph.ts), shown when the Bunny rolls into a Room's open
 * doorway (`doorReached`) or presses the skip button / Enter, with the Run paused. Rows run from
 * the start Room at the bottom to the Boss Room at the top; the path taken is drawn solid. Each of
 * the current Room's Doors gets a card with its Room type, reward and fit window, and whether the
 * Bunny fits (or, above its maximum, the Lint the surplus becomes). Picking one (keys 1–3, arrows + Enter, a click or a tap on the card or its Room on
 * the map) calls `run.passDoor(i)`, which enters that Room. Esc or Back returns to the Room.
 * The screen only reads the Run; the rules are `Floor.canTake` and `Run.passDoor`.
 */
import { currencyForVolume, formatCurrency } from '../../data/currency';
import { ROOM_KINDS, ROOM_REWARDS } from '../../data/floor';
import { formatLength } from '../../data/units';
import { formatWindow } from '../../game/floor';
import type { Game } from '../../game/game';
import { captions, narrate } from '../../story';
import type { FloorGraph } from '../../world/floorGraph';
import { button } from '../components';
import { h, registerScreen } from '../screens';
import '../floorMap.css';

const ID = 'floorMap';
const SVG = 'http://www.w3.org/2000/svg';
/** Pointer and key input is ignored this long after the map opens (the player was steering into the doorway). */
const ARM_DELAY = 0.3;
/** Map geometry (SVG user units): width, row spacing, node radius. */
const W = 300;
const ROW = 66;
const NODE_R = 17;

/** Opens the map for the current Room's open doorway, from play only. True if it is (now) shown. */
export function openFloorMap(game: Game): boolean {
  const run = game.run;
  const f = run?.floor;
  if (!run || !f || f.isBossRoom || run.ended || !run.house.exit?.open) return false;
  const at = game.screens.current?.id;
  if (at === ID) return true;
  if (at !== 'playing') return false;
  game.go(ID);
  return true;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: Node[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) el.append(c);
  return el;
}

/** Node centre on the map: rows bottom (start) to top (Boss Room), columns spread across. */
function nodeAt(graph: FloorGraph, index: number): { x: number; y: number } {
  const n = graph.nodes[index]!;
  const count = graph.rows[n.row]!.length;
  return { x: (W * (n.col + 0.5)) / count, y: (graph.rows.length - 1 - n.row) * ROW + ROW / 2 };
}

export function registerFloorMapScreen(): void {
  registerScreen({
    id: ID,
    simulate: false,
    hud: true,
    create(game) {
      const title = h('h2', { textContent: 'Blueprint' });
      const sub = h('p', { className: 'fm-sub' });
      // The narrator's Floor map line, on the start Room's map (the Run's first).
      const story = h('p', { className: 'story-line fm-story' }, h('span', { className: 'story-line-text' }));
      const map = svg('svg', { class: 'fm-map', role: 'img' });
      const cards = h('div', { className: 'fm-doors' });
      cards.setAttribute('role', 'group');
      cards.setAttribute('aria-label', 'Doors');
      const back = button('Back to the room', () => armed <= 0 && game.go('playing'), { icon: '↩', size: 'sm', className: 'fm-back' });
      back.title = 'Keep eating (Esc)';
      const el = h('div', { className: 'panel fm-panel' }, h('header', { className: 'fm-head' }, title, sub, story), h('div', { className: 'fm-body' }, map, cards), h('div', { className: 'fm-foot' }, back));

      let armed = 0;
      /** Door under the keyboard cursor (index into the current Room's Doors). */
      let cursor = 0;
      let doorEls: HTMLButtonElement[] = [];
      let nodeEls = new Map<number, SVGGElement>();
      let edgeEls = new Map<number, SVGLineElement>();

      const choose = (i: number) => {
        const run = game.run;
        if (armed > 0 || !run?.floor || run.floor.isBossRoom) return;
        if (run.passDoor(i)) game.go('playing');
      };

      /** Highlights Door `i`'s card, Room and edge (hover, focus or the keyboard cursor). */
      const hot = (i: number) => {
        doorEls.forEach((c, k) => c.classList.toggle('hot', k === i));
        const run = game.run;
        const to = run?.floor?.doors[i]?.to;
        for (const [n, g] of nodeEls) g.classList.toggle('hot', n === to);
        for (const [n, e] of edgeEls) e.classList.toggle('hot', n === to);
      };

      const moveCursor = (step: number) => {
        const n = doorEls.length;
        if (!n) return;
        for (let k = 1; k <= n; k++) {
          const i = (cursor + step * k + n * 4) % n;
          if (!doorEls[i]!.disabled) {
            cursor = i;
            break;
          }
        }
        doorEls[cursor]?.focus();
        hot(cursor);
      };

      const render = () => {
        const run = game.run;
        const f = run?.floor;
        if (!run || !f) return;
        const graph = f.graph;
        const size = run.bunny.realRadius;
        title.textContent = `Blueprint · ${graph.plan.id === 'house' ? 'The House' : graph.plan.id}`;
        sub.textContent = `Room ${f.row + 1} of ${f.rowCount} · you are ${formatLength(size)} · pick a Door`;
        const line = f.path.length === 1 ? narrate(run, { kind: 'floor', area: run.area, moment: 'floorMap' }) : null;
        story.hidden = !line;
        story.firstElementChild!.textContent = line ? captions(line).join(' ') : '';

        // The map: every Door as an edge, every Room as a node.
        const H = graph.rows.length * ROW;
        map.setAttribute('viewBox', `0 0 ${W} ${H}`);
        map.setAttribute('aria-label', `Floor map: ${graph.rows.length} rows, ${graph.nodes.length} rooms`);
        const visited = new Set(f.path);
        const pathEdges = new Set(f.path.slice(1).map((to, k) => `${f.path[k]}>${to}`));
        const choices = new Map(f.doors.map((d, i) => [d.to, i]));
        const edges = svg('g', { class: 'fm-edges' });
        const nodes = svg('g', { class: 'fm-nodes' });
        nodeEls = new Map();
        edgeEls = new Map();
        for (const n of graph.nodes) {
          const a = nodeAt(graph, n.index);
          for (const d of n.doors) {
            const b = nodeAt(graph, d.to);
            const fromHere = n.index === f.roomIndex;
            const cls = pathEdges.has(`${n.index}>${d.to}`) ? 'taken' : fromHere ? 'choice' : 'future';
            const line = svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `fm-edge ${cls}` });
            if (fromHere) edgeEls.set(d.to, line);
            edges.append(line);
          }
          const kind = ROOM_KINDS[n.room.kind];
          const state = n.index === f.roomIndex ? 'here' : visited.has(n.index) ? 'visited' : choices.has(n.index) ? 'choice' : 'future';
          const g = svg(
            'g',
            { class: `fm-node ${state} kind-${n.room.kind}`, transform: `translate(${a.x} ${a.y})` },
            svg('circle', { r: n.room.kind === 'boss' ? NODE_R + 4 : NODE_R }),
            Object.assign(svg('text', { class: 'fm-icon', 'text-anchor': 'middle', dy: '0.35em' }), { textContent: kind.icon }),
            Object.assign(svg('text', { class: 'fm-label', 'text-anchor': 'middle', y: NODE_R + (n.room.kind === 'boss' ? 15 : 11) }), { textContent: n.room.name }),
          );
          const i = choices.get(n.index);
          if (i !== undefined) {
            g.append(Object.assign(svg('text', { class: 'fm-key', 'text-anchor': 'middle', x: NODE_R, y: -NODE_R + 4 }), { textContent: String(i + 1) }));
            g.addEventListener('click', () => choose(i));
            g.addEventListener('pointerenter', () => hot(i));
            nodeEls.set(n.index, g);
          }
          if (state === 'here') g.append(Object.assign(svg('text', { class: 'fm-you', 'text-anchor': 'middle', y: -NODE_R - 5 }), { textContent: 'YOU' }));
          nodes.append(g);
        }
        map.replaceChildren(svg('rect', { class: 'fm-frame', x: 2, y: 2, width: W - 4, height: H - 4, rx: 6 }), edges, nodes);

        // One card per Door: Room type, reward, fit window and whether the Bunny fits.
        doorEls = f.doors.map((d, i) => {
          const room = graph.nodes[d.to]!.room;
          const kind = ROOM_KINDS[room.kind];
          const reward = ROOM_REWARDS[room.reward];
          const ok = f.canTake(i, size);
          // Size above the maximum compacts into Lint on the way through (`Run.passDoor`).
          const lint = size > d.window.max ? currencyForVolume(size ** 3 - d.window.max ** 3, d.window.max) : 0;
          const fit = !ok ? `Too small · grow to ${formatLength(d.window.min)}` : size > d.window.max ? `Over · shrink to ${formatLength(d.window.max)}, +${formatCurrency(lint)}` : 'You fit';
          const card = h(
            'button',
            { type: 'button', className: `fm-door${ok ? '' : ' too-small'}`, disabled: !ok },
            h('span', { className: 'fm-door-key', textContent: String(i + 1) }),
            h('span', { className: 'fm-door-kind' }, h('span', { className: 'fm-door-icon', textContent: kind.icon }), `${kind.name}`, h('span', { className: 'fm-door-room', textContent: ` · ${room.name}` })),
            h('span', { className: 'fm-door-row' }, h('span', { className: 'fm-door-label', textContent: 'Reward' }), `${reward.icon} ${reward.name}`),
            h('span', { className: 'fm-door-row' }, h('span', { className: 'fm-door-label', textContent: 'Fits' }), formatWindow(d.window)),
            h('span', { className: 'fm-door-fit', textContent: fit }),
          );
          card.setAttribute('aria-label', `Door ${i + 1}: ${kind.name} room, ${room.name}. Reward ${reward.name}. Fits ${formatWindow(d.window)}. ${fit}.`);
          card.onclick = () => choose(i);
          card.onpointerenter = () => hot(i);
          card.onfocus = () => {
            cursor = i;
            hot(i);
          };
          return card;
        });
        cards.replaceChildren(...doorEls);
        cursor = Math.max(0, f.firstDoorFor(size));
        hot(cursor);
      };

      return {
        el,
        enter() {
          armed = ARM_DELAY;
          const run = game.run;
          if (!run?.floor || run.floor.isBossRoom || !run.house.exit?.open) {
            if (run && !run.ended) game.go('playing');
            return;
          }
          render();
          // No autofocus: Space (Dash) held into the doorway would "click" a focused card.
          (document.activeElement as HTMLElement | null)?.blur?.();
        },
        update(dt) {
          armed = Math.max(0, armed - dt);
        },
        onKey(e) {
          if (e.repeat) return false;
          const n = /^Digit([1-9])$/.exec(e.code) ?? /^Numpad([1-9])$/.exec(e.code);
          if (n) {
            choose(Number(n[1]) - 1);
            return true;
          }
          if (e.code === 'ArrowLeft' || e.code === 'ArrowUp' || e.code === 'KeyA' || e.code === 'KeyW') {
            moveCursor(-1);
            return true;
          }
          if (e.code === 'ArrowRight' || e.code === 'ArrowDown' || e.code === 'KeyD' || e.code === 'KeyS') {
            moveCursor(1);
            return true;
          }
          if (e.code === 'Enter' || e.code === 'NumpadEnter') {
            // A focused control (Back) presses itself.
            if (document.activeElement === back) return false;
            choose(cursor);
            return true;
          }
          if (e.code === 'Escape' || e.code === 'KeyP') {
            if (armed <= 0) game.go('playing');
            return true;
          }
          return false;
        },
      };
    },
  });
}
