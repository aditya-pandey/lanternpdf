<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { Id, PageItem } from '../core/recipe.ts';
  import { files } from '../core/recipe.ts';
  import { count } from '../core/words.ts';
  import type { Desk } from './desk.svelte.ts';
  import { BELOW, edge, GAP, gapAt, LABEL, layout, stay, target, vertical, visible, type Gap } from './layout.ts';
  import { ASIDE, dart } from './motion.ts';
  import PageCell from './PageCell.svelte';

  let { desk, zoom, narrow }: { desk: Desk; zoom: number; narrow: boolean } = $props();

  let view: HTMLDivElement;
  let width = $state(0);
  let tall = $state(0);
  let scroll = $state(0);

  const margin = $derived(narrow ? 16 : 32);
  const side = $derived(narrow ? Math.floor((width - margin * 2 - GAP * 2) / 3 / 0.708) : [130, 180, 240, 330][zoom]!);
  const plan = $derived(layout(desk.table.items, (p) => desk.sources.get(p.source)!.pages[p.index]!, width, side, margin));
  const total = $derived(desk.pageItems.length);

  /** A new page size or a turned phone lays everything out again. What you were looking at stays in view. */
  // svelte-ignore state_referenced_locally (only the first value is wanted here)
  let old = { plan, side, width };
  $effect(() => {
    const now = { plan, side, width };
    if (now.side !== old.side || now.width !== old.width)
      untrack(() => {
        // Pages must not be seen flying to where they already are. Setting the scroll applies the new places at once.
        view.style.setProperty('--slide', '0ms');
        view.scrollTop = stay(old.plan, plan, scroll, tall, [desk.focus, ...desk.hand]);
        scroll = view.scrollTop;
        view.style.removeProperty('--slide');
      });
    old = now;
  });

  /** Back from reading, the pages in view dart in one after the other. Only the pictures move, so a press lands where it should at once. */
  let read = false;
  $effect(() => {
    const now = !!desk.book;
    if (read && !now && !desk.atHome && !desk.scanning)
      requestAnimationFrame(() => {
        const { top, bottom } = view.getBoundingClientRect();
        let nth = 0;
        for (const page of view.querySelectorAll('.stand')) {
          const at = page.getBoundingClientRect();
          if (at.bottom > top && at.top < bottom) dart(page, ASIDE, 130, 14 * Math.min(nth++, 9));
        }
      });
    read = now;
  });

  /** The page Tab leads to: the one the keyboard was on, or else the first in view. */
  const stop = $derived(desk.focus ?? plan.cells.find((c) => c.item.kind === 'page' && c.y + c.height / 2 > scroll)?.item.id ?? null);

  /** Only what is near the screen exists in the page, plus the page under the keyboard and the one under a finger. */
  const shown = $derived.by(() => {
    const near = visible(plan, scroll - tall / 2, scroll + tall * 1.5);
    const far = plan.cells.filter((c) => (c.item.id === desk.focus || c.item.id === press?.id) && !near.includes(c));
    if (!far.length) return near;
    // Kept in table order, because an element that moves in the page loses its focus and its finger.
    const top = near[0]?.row ?? 0;
    return [...far.filter((c) => c.row < top), ...near, ...far.filter((c) => c.row >= top)];
  });

  /** One landing place to the left of each page, and one after the last page of each row. */
  const gaps = $derived.by(() => {
    const out: (Gap & { key: string; twin: boolean; hit: ReturnType<typeof target> })[] = [];
    for (const cell of shown) {
      if (cell.item.kind === 'cut') continue;
      const at = plan.cells.indexOf(cell);
      const start = edge(plan.cells, at, true);
      out.push({ ...start, key: `l${cell.item.id}`, twin: false, hit: target(start, cell, width) });
      if (plan.rows[cell.row]!.last !== at) continue;
      const end = edge(plan.cells, at, false);
      // The end of a row and the start of the next are one place, so it is announced once.
      out.push({ ...end, key: `r${cell.item.id}`, twin: plan.cells.some((c) => c.item.id === end.before && c.item.kind === 'page'), hit: target(end, cell, width) });
    }
    return out;
  });

  const fileOf = $derived.by(() => {
    const outputs = files(desk.table);
    const names = new Map<Id, string>();
    let n = 0;
    for (const item of desk.table.items) if (item.kind === 'cut') names.set(item.id, `File ${++n + 1}, ${count(outputs[n]?.length ?? 0, 'page')}`);
    return names;
  });

  /** The gaps on either side of a cut look alike but belong to different files, so they are named by file. */
  const label = (gap: Gap) => {
    const at = plan.cells.findIndex((c) => c.item.id === gap.before);
    if (at < 0) return 'at the end';
    const cuts = plan.cells.slice(0, at).filter((c) => c.item.kind === 'cut').length;
    if (plan.cells[at]!.item.kind === 'cut') return `at the end of file ${cuts + 1}`;
    if (plan.cells[at - 1]?.item.kind === 'cut') return `at the start of file ${cuts + 1}`;
    return `before page ${plan.cells[at]!.nth + 1}`;
  };

  /** The view only follows the focus for people using keys. A mouse or finger is already where it wants to be. */
  let byKey = false;
  // svelte-ignore state_referenced_locally (only the first value is wanted here)
  let before = desk.table;
  $effect(() => {
    void plan;
    void desk.focus;
    // A change to the export alone moves no page. The keyboard may be on its way from one field to the next.
    if (desk.table !== before && desk.table.items === before.items) return void (before = desk.table);
    // A new window size or a new file is no reason to leave what you are looking at.
    const follow = byKey && desk.table.items !== before.items && desk.table.sources.length === before.sources.length;
    before = desk.table;
    // A gap that was asked about may have moved or gone.
    menu = null;
    // Moving a page in the document drops its focus, so after every change the keyboard gets its page back.
    // It is never left on one page while the keys act on another.
    const on = document.activeElement as HTMLElement;
    if (desk.focus && (on === document.body || on.closest('[inert]') || on.matches('.gap') || (on.dataset.page && on.dataset.page !== desk.focus))) void untrack(() => show(desk.focus, follow));
  });

  // Keyboard placing

  const chosenGap = $derived.by(() => {
    if (desk.placing === null || !plan.cells.length) return null;
    const last = plan.cells.length - 1;
    return desk.placing > last ? edge(plan.cells, last, false) : edge(plan.cells, desk.placing, true);
  });

  export const back = () => void show(desk.focus);

  /** Brings a page that was just opened to the top of the view. */
  export async function present(id: Id) {
    const cell = plan.cells.find((c) => c.item.id === id);
    if (!cell) return;
    view.scrollTop = cell.y - margin;
    scroll = view.scrollTop;
    await show(id, false);
  }

  const inSight = (y: number, height: number, covered = 0) => y + height / 2 > view.scrollTop && y + height / 2 < view.scrollTop + view.clientHeight - covered;

  /** Brings the first of some pages into view, unless one of them is there already. The keyboard stays where it is. */
  export async function bring(ids: Id[]) {
    // On a phone the ticket has to close first.
    await tick();
    const cells = plan.cells.filter((c) => ids.includes(c.item.id));
    // The bar for lifted pages comes up over the lower end, and half a page behind it is not seen.
    if (cells[0] && !cells.some((c) => c.y >= view.scrollTop && c.y + c.height + BELOW <= view.scrollTop + view.clientHeight)) reveal(cells[0].y, cells[0].height);
  }

  async function show(id: Id | null, follow = true) {
    const cell = plan.cells.find((c) => c.item.id === id);
    if (!cell) return;
    if (follow) reveal(cell.y, cell.height);
    await tick();
    view.querySelector<HTMLElement>(`[data-page="${CSS.escape(cell.item.id)}"]`)?.focus({ preventScroll: true });
  }
  function reveal(y: number, height: number) {
    const top = y - margin;
    const bottom = y + height + BELOW;
    // In a very low window the label wins, because it alone shows where the keyboard is.
    if (y + height + LABEL - top > view.clientHeight) view.scrollTop = y + height + LABEL - view.clientHeight;
    else if (top < view.scrollTop) view.scrollTop = top;
    else if (bottom > view.scrollTop + view.clientHeight) view.scrollTop = Math.min(top, bottom - view.clientHeight);
  }

  /** Keys never change a page that is out of sight. They bring it into view, and say so. */
  function unseen(id: Id): boolean {
    const cell = plan.cells.find((c) => c.item.id === id);
    if (!cell) return false;
    const marked = (document.activeElement as HTMLElement).dataset.page === id;
    const seen = inSight(cell.y, cell.height);
    if (marked && seen) return false;
    desk.visit(id);
    void show(id);
    desk.said = `Page ${cell.nth + 1} ${seen ? 'has the keyboard' : 'is in view'} now. Press again to change it.`;
    return true;
  }

  /** While pages hang on the pointer, Escape calls it off and no other key does anything. */
  export function carrying(event: KeyboardEvent): boolean {
    if (!drag) return false;
    if (event.key === 'Escape') endDrag(false);
    return true;
  }

  /** Returns true when the key was used. */
  export function key(event: KeyboardEvent): boolean {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const rise = { ArrowUp: -1, ArrowDown: 1 }[event.key] as 1 | -1 | undefined;
    const moves = step || rise || event.key === 'Home' || event.key === 'End';
    if (menu && event.key === 'Escape') return (menu = null), true;

    if (desk.placing !== null) {
      if (event.key === 'Enter') {
        desk.place(desk.table.items[desk.placing]?.id ?? null);
        void tick().then(() => show(desk.focus));
      } else if (event.key === 'Escape') {
        desk.placing = null;
        desk.said = `Placing stopped. ${count(desk.hand.size, 'page')} still lifted.`;
      } else if (moves) {
        const last = plan.cells.length;
        desk.placing = event.key === 'Home' ? 0 : event.key === 'End' ? last : step ? Math.min(Math.max(desk.placing + step, 0), last) : desk.placing >= last ? (rise! < 0 ? last - 1 : last) : vertical(plan, desk.placing, rise!);
        desk.said = `Place ${label(chosenGap!)}.`;
        reveal(chosenGap!.y, chosenGap!.height);
      }
      if (moves || event.key === 'Enter' || event.key === 'Escape') return true;
    }

    const at = plan.cells.findIndex((c) => c.item.id === stop);
    if (moves) {
      const pages = desk.pageItems;
      const nth = pages.findIndex((p) => p.id === desk.focus);
      const to =
        event.key === 'Home' ? pages[0]
        : event.key === 'End' ? pages[pages.length - 1]
        : !desk.focus ? plan.cells[at]?.item
        : rise ? plan.cells[vertical(plan, at, rise)]!.item
        : pages[Math.min(Math.max(nth + step!, 0), pages.length - 1)];
      if (!to) return false;
      if (event.shiftKey) desk.reach(to.id, desk.focus);
      else desk.visit(to.id);
      void show(to.id);
      return true;
    }

    const letter = event.key.toLowerCase();
    const removes = letter === 'delete' || letter === 'backspace';
    const aboutFocus = letter === 'c' || letter === 'l' || (!desk.hand.size && (removes || letter === 'r' || letter === 'm'));
    // Nor one that nothing on the screen points at.
    if (aboutFocus && stop && unseen(stop)) return true;
    if (letter === 'l' && desk.focus) return desk.look(desk.focus), true;
    if (letter === 'r') return desk.turn(event.shiftKey ? 270 : 90), true;
    if (removes) return desk.remove(), true;
    if (letter === 'm' && desk.focus) {
      if (!desk.hand.size) desk.toggle(desk.focus);
      desk.placing = Math.max(at, 0);
      desk.said = `${count(desk.hand.size, 'page')} lifted. Arrows choose a gap, Enter places.`;
      if (chosenGap) reveal(chosenGap.y, chosenGap.height);
      return true;
    }
    if (letter === 'c' && desk.focus) {
      const before = plan.cells[at - 1]?.item;
      if (!before) desk.said = 'There is nothing before the first page to cut off.';
      else if (before.kind === 'cut') desk.mend(before.id);
      else desk.cut(desk.focus);
      return true;
    }
    if (event.key === 'Escape' && desk.hand.size) return desk.putBack(), true;
    return false;
  }

  // Pointer: tap lifts, dragging carries. A finger must rest first, so scrolling still works.

  interface Press {
    id: Id;
    pointer: number;
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout> | null;
    /** What was lifted before, so a drag that comes to nothing changes nothing. */
    before: ReadonlySet<Id>;
  }
  let press = $state.raw<Press | null>(null);
  /** `moved`: went further than a shaky finger would. Until then it is still a tap, however long it takes. */
  let drag = $state.raw<{ x: number; y: number; moved: boolean } | null>(null);
  /** Worked out from what is on the screen now, so it stays under the pointer when the table scrolls or changes. */
  const landing = $derived.by(() => {
    if (!drag?.moved) return null;
    const box = view.getBoundingClientRect();
    return gapAt(plan, drag.x - box.left, drag.y - box.top + scroll);
  });
  let swallow = false;

  function down(event: PointerEvent) {
    swallow = false;
    // The menu and the gap that opened it handle their own presses.
    if (!(event.target as Element).closest('.menu, .gap')) menu = null;
    const id = (event.target as Element).closest<HTMLElement>('[data-page]')?.dataset.page;
    if (id && event.button !== 0 && !event.shiftKey) desk.visit(id);
    if (!id || event.button !== 0 || press) return;
    press = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY, timer: null, before: desk.hand };
    if (event.pointerType !== 'mouse') press.timer = setTimeout(() => press && startDrag(press.x, press.y), 280);
  }
  function startDrag(x: number, y: number) {
    if (!press || !desk.pageItems.some((p) => p.id === press!.id)) return letGo();
    if (!desk.hand.has(press.id)) desk.lift([press.id]);
    desk.placing = null;
    view.setPointerCapture(press.pointer);
    swallow = true;
    carry(x, y);
    requestAnimationFrame(creep);
  }
  function carry(x: number, y: number) {
    drag = { x, y, moved: !!drag?.moved || Math.hypot(x - press!.x, y - press!.y) >= 6 };
  }
  function move(event: PointerEvent) {
    if (!press || event.pointerId !== press.pointer) return;
    // Let go somewhere this window could not see.
    if (!event.buttons) return endDrag(false);
    if (drag) return carry(event.clientX, event.clientY);
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) return;
    if (press.timer) letGo();
    else startDrag(event.clientX, event.clientY);
  }
  /** Scrolls while something is held near the top or bottom edge. */
  function creep() {
    if (!drag) return;
    const box = view.getBoundingClientRect();
    const near = 64;
    const pull = Math.min(0, drag.y - box.top - near) + Math.max(0, drag.y - box.bottom + near);
    if (pull && drag.moved) view.scrollTop += pull / 5;
    requestAnimationFrame(creep);
  }
  function letGo() {
    if (press?.timer) clearTimeout(press.timer);
    press = null;
  }
  function endDrag(drop: boolean) {
    const [was, from, gap] = [drag, press, landing];
    drag = null;
    letGo();
    if (!was || !from) return;
    // A drag that never left its page is an unsteady click.
    const under = plan.cells.find((c) => c.item.id === from.id);
    const box = view.getBoundingClientRect();
    const [x, y] = [was.x - box.left, was.y - box.top + view.scrollTop];
    const stayed = under && x >= under.x && x <= under.x + under.width && y >= under.y && y <= under.y + under.height;
    if (drop && gap && !stayed && desk.wouldMove(gap.before)) return desk.place(gap.before);
    desk.rehold(from.before);
    if (drop && !was.moved) desk.toggle(from.id);
    else desk.visit(from.id);
  }
  function up(event: PointerEvent) {
    if (event.pointerId === press?.pointer) endDrag(event.type === 'pointerup');
  }
  function click(event: MouseEvent) {
    // A drag ends in a click that means nothing. Clicks made with a key have no detail, and count when no drag is on.
    if (swallow && event.detail) return (swallow = false);
    const id = (event.target as Element).closest<HTMLElement>('[data-page]')?.dataset.page;
    if (!id || drag || (!event.detail && unseen(id))) return;
    if (event.shiftKey) desk.reach(id);
    else desk.toggle(id);
  }
  /** Its two clicks have lifted the page and put it back, so nothing else has changed. */
  function twice(event: MouseEvent) {
    const id = (event.target as Element).closest<HTMLElement>('[data-page]')?.dataset.page;
    if (id && !event.shiftKey) desk.look(id);
  }
  const holdStill = (node: HTMLElement) => {
    const stop = (event: TouchEvent) => drag && event.preventDefault();
    node.addEventListener('touchmove', stop, { passive: false });
    return () => node.removeEventListener('touchmove', stop);
  };

  // An empty-handed press on a gap asks what to do there.

  let menu = $state.raw<Gap | null>(null);
  let opened = { at: 0, x: 0, y: 0 };
  function pressGap(event: MouseEvent, gap: Gap) {
    if (desk.hand.size) return desk.place(gap.before);
    menu = menu?.before === gap.before ? null : gap;
    opened = { at: event.timeStamp, x: event.clientX, y: event.clientY };
  }
  /** The second tap of a double tap lands on a menu nobody has seen yet. */
  function pressMenu(event: MouseEvent, run: (before: Id | null) => void) {
    const again = event.timeStamp - opened.at < 400 && Math.hypot(event.clientX - opened.x, event.clientY - opened.y) < 16;
    if (event.detail > 1 || (event.detail && again)) return;
    run(menu!.before);
    menu = null;
  }
  const canCut = (gap: Gap) => {
    const at = desk.table.items.findIndex((i) => i.id === gap.before);
    return at > 0 && desk.table.items[at]!.kind === 'page' && desk.table.items[at - 1]!.kind === 'page';
  };
  const held = $derived(desk.pageItems.filter((p) => desk.hand.has(p.id)));
  const marker = $derived(drag ? landing : chosenGap);
  const takeKeys = (node: HTMLElement) => node.querySelector('button')?.focus({ preventScroll: true });
</script>

<svelte:window onpointerup={up} onpointercancel={up} onkeydowncapture={() => (byKey = true)} onpointerdowncapture={() => (byKey = false)} />

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events (keys are handled by key(), and every page and gap is a real button) -->
<div
  class={['view', { holding: desk.hand.size > 0, dragging: drag }]}
  bind:this={view}
  bind:clientWidth={width}
  bind:clientHeight={tall}
  onscroll={() => (scroll = view.scrollTop)}
  onpointerdown={down}
  onpointermove={move}
  onclick={click}
  ondblclick={twice}
  oncontextmenu={(e) => (press || drag) && e.preventDefault()}
  {@attach holdStill}
>
  <div class="surface" role="list" aria-label="Your pages" style:height="{plan.height + 96}px">
    {#each shown as cell (cell.item.id)}
      {#if cell.item.kind === 'page'}
        <PageCell {desk} {cell} {side} {total} stop={stop === cell.item.id} page={cell.item as PageItem} carried={!!drag && desk.hand.has(cell.item.id)} />
      {:else}
        <div class="cut" role="listitem" style:transform="translate({cell.x}px, {cell.y}px)" style:width="{cell.width}px">
          <span class="line"></span>
          <span class="file">{fileOf.get(cell.item.id)}</span>
          <button class="button" onclick={() => desk.mend(cell.item.id)}>Join files</button>
        </div>
      {/if}
    {/each}

    {#each gaps as gap (gap.key)}
      <button
        class="gap"
        tabindex="-1"
        aria-hidden={gap.twin}
        aria-label={desk.hand.size ? `Place ${label(gap)}` : `Gap ${label(gap)}: cut or add files`}
        aria-expanded={desk.hand.size ? undefined : menu?.before === gap.before}
        style:transform="translate({gap.hit.left}px, {gap.y}px)"
        style:width="{gap.hit.width}px"
        style:height="{side}px"
        style:--middle="{gap.x - gap.hit.left}px"
        onclick={(e) => pressGap(e, gap)}
      ></button>
    {/each}

    {#if marker}
      <span class="marker" style:transform="translate({marker.x - 2}px, {marker.y - 6}px)" style:height="{marker.height + 12}px"></span>
    {/if}

    {#if menu}
      <div class="menu nick on-bar" role="group" aria-label="Gap {label(menu)}" {@attach takeKeys} style:left="{Math.min(Math.max(menu.x - 76, 8), width - 160)}px" style:top="{Math.max(Math.min(menu.y + menu.height / 2 - 44, scroll + tall - 96), scroll + 8)}px">
        {#if canCut(menu)}<button onclick={(e) => pressMenu(e, (before) => desk.cut(before))}>Cut here</button>{/if}
        <button onclick={(e) => pressMenu(e, (before) => void desk.pick(before))}>Add files here</button>
      </div>
    {/if}
  </div>
</div>

{#if drag}
  <div class="ghost" aria-hidden="true" style:transform="translate({drag.x}px, {drag.y}px)">
    {#each held.slice(0, 3) as page, i (page.id)}<span style:transform="translate({i * 5}px, {i * 5}px)">{i === 0 ? desk.nameOf(page) : ''}</span>{/each}
    {#if held.length > 1}<b>{held.length}</b>{/if}
  </div>
{/if}

<style>
  .view {
    position: relative;
    height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
  }
  .dragging {
    cursor: grabbing;
  }
  .surface {
    position: relative;
    width: 100%;
  }
  .gap {
    position: absolute;
    top: 0;
    left: 0;
    /* A mouse gets only the space between two pages. */
    clip-path: inset(0 calc(100% - var(--middle) - 14px) 0 calc(var(--middle) - 14px));
  }
  .gap::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 calc(var(--middle) - 1px);
    border-left: 2px dashed var(--word);
    opacity: 0;
  }
  .gap:hover::before {
    opacity: 1;
  }
  .holding .gap {
    clip-path: none;
  }
  .holding .gap::before {
    opacity: 0.65;
  }
  .holding .gap:hover::before {
    opacity: 1;
    left: calc(var(--middle) - 5px);
    width: 10px;
    border: 2px solid var(--land-edge);
    background: var(--land);
  }
  .dragging .gap::before {
    opacity: 0;
  }
  @media (any-pointer: coarse) {
    .gap {
      clip-path: none;
    }
  }
  .marker {
    position: absolute;
    top: 0;
    left: 0;
    width: 10px;
    margin-left: -3px;
    background: var(--land);
    border: 2px solid var(--land-edge);
    pointer-events: none;
  }
  .cut {
    position: absolute;
    top: 0;
    left: 0;
    height: 48px;
    display: flex;
    align-items: center;
    gap: 14px;
    transition: transform var(--slide);
  }
  .line {
    order: 2;
    flex: 1;
    height: 3px;
    background: var(--pencil);
  }
  .file {
    font-weight: 600;
    font-size: 17px;
    color: var(--pencil-ink);
  }
  .cut button {
    order: 3;
  }
  .menu {
    position: absolute;
    z-index: 3;
    width: 152px;
    padding: 4px;
    --cut: 8px;
    --fill: var(--bar);
    color: var(--bar-ink);
    border-radius: var(--corner);
    filter: var(--lift-cut);
  }
  @media (forced-colors: active) {
    .menu {
      outline: 2px solid var(--table);
    }
  }
  .menu button {
    display: block;
    width: 100%;
    min-height: 44px;
    padding: 0 12px;
    text-align: left;
  }
  .menu button:hover {
    background: var(--bar-hover);
  }
  .ghost {
    position: fixed;
    top: -34px;
    left: 10px;
    z-index: 10;
    pointer-events: none;
    filter: drop-shadow(0 9px 8px rgb(42 14 110 / 0.32)) drop-shadow(0 0 1px rgb(42 14 110 / 0.5));
  }
  .ghost span {
    position: absolute;
    width: 64px;
    height: 84px;
    padding: 16px 8px;
    background: linear-gradient(var(--light) 0 0) 100% 0 / 26.7% 19.2% no-repeat var(--paper);
    color: #14181b;
    font-weight: 600;
    /* The page of the logo with its folded corner, at the angle of a page in the hand. */
    clip-path: polygon(0 0, 67.4% 0, 67.4% 23.3%, 73.3% 19.2%, 73.3% 0, 100% 19.2%, 73.3% 19.2%, 67.4% 23.3%, 100% 23.3%, 100% 100%, 0 100%);
    rotate: var(--tilt);
  }
  .ghost span:nth-child(1) {
    z-index: 3;
  }
  .ghost span:nth-child(2) {
    z-index: 2;
  }
  .ghost b {
    position: absolute;
    z-index: 4;
    top: 54px;
    left: 40px;
    min-width: 28px;
    padding: 2px 6px;
    text-align: center;
    background: var(--act);
    color: var(--on-act);
    border-radius: var(--corner);
  }
</style>
