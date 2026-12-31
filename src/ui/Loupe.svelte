<script lang="ts">
  import { flushSync } from 'svelte';
  import { numberOf, type Id, type PageItem } from '../core/recipe.ts';
  import { count } from '../core/words.ts';
  import Chip from './Chip.svelte';
  import type { Desk } from './desk.svelte.ts';
  import Icon from './Icon.svelte';
  import { between, bigEnough, boxAt, mostZoom, nudge, sharpWidth, toPage, toScreen, where, zoomed, zoomStep, type Area, type Spot } from './loupe.ts';

  let { desk, page, narrow }: { desk: Desk; page: PageItem; narrow: boolean } = $props();

  let view: HTMLDivElement;
  let sheet: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  /** It covers the table, whose size is known. So its bars have their final form at once, and the page does not jump. */
  const over = document.querySelector('.middle');
  let wide = $state(over?.clientWidth ?? 0);
  let tall = $state(0);
  let high = $state(over?.clientHeight ?? 0);
  /** The zoom somebody chose. Until then the page starts at a size that suits the window. */
  let asked = $state<number | null>(null);
  /** Little height, as on a phone held sideways. Then the page gets nearly all of it. */
  const low = $derived(high > 0 && high < 360);

  const margin = $derived(narrow ? 12 : 28);
  const source = $derived(desk.sources.get(page.source)!);
  const nth = $derived(desk.pageItems.findIndex((p) => p.id === page.id));
  const size = $derived(source.pages[page.index]!);
  /** The page as its own file shows it, then as it lies here. */
  const across0 = $derived(page.turn % 180 ? size.height : size.width);
  const down0 = $derived(page.turn % 180 ? size.width : size.height);
  /** Pixels for each point at which the whole page shows. */
  const fits = $derived(Math.max(Math.min((wide - margin * 2) / across0, (tall - margin * 2) / down0), 0.01));
  const most = $derived(mostZoom(fits));
  /** In a low window the whole page would be tiny, so it starts as wide as the view. */
  const zoom = $derived(asked ?? (low ? zoomed((wide - margin * 2) / across0 / fits, most) : 1));
  const upright = $derived({ width: size.width * fits * zoom, height: size.height * fits * zoom });
  const shown = $derived(page.turn % 180 ? { width: upright.height, height: upright.width } : upright);

  // The picture. A soft one stays up until the sharp one is ready.

  const MOST_PIXELS = matchMedia('(pointer: coarse)').matches ? 6_000_000 : 12_000_000;
  const across = $derived(sharpWidth(upright, devicePixelRatio, MOST_PIXELS));
  const face = $derived(`${page.source} ${page.index}`);
  let drawn = $state('');
  $effect(() => {
    if (!wide || !tall) return;
    const [now, width, { source: id, index }] = [face, across, page];
    const height = Math.max(1, Math.round((width * size.height) / size.width));
    let forget = () => {};
    const wait = setTimeout(
      () => {
        forget = desk.thumbs.want(id, index, width, height, (picture) => {
          canvas.width = picture.width;
          canvas.height = picture.height;
          canvas.getContext('2d')!.drawImage(picture, 0, 0);
          drawn = now;
        });
      },
      drawn === now ? 120 : 0,
    );
    return () => (clearTimeout(wait), forget());
  });

  // Boxes. A draft is a box that is not in the recipe yet.

  let chosen = $state<Id | null>(null);
  let draft = $state.raw<Area | null>(null);
  /** The draft is being placed with the arrow keys. */
  let byKeys = $state(false);
  /** The first of two tapped corners. */
  let corner = $state.raw<Spot | null>(null);
  const boxes = $derived(page.marks);
  const chosenAt = $derived(boxes.findIndex((m) => m.id === chosen));

  /** A new box makes a new page object. Only another page starts over. */
  const id = $derived(page.id);
  $effect(() => {
    const here = id;
    chosen = null;
    view.scrollTo(0, 0);
    return () => leaveHalf(here);
  });
  $effect(() => {
    desk.unfinished = !!(draft || corner);
    return () => (desk.unfinished = false);
  });

  /** Lets go of a half-drawn box, and says so, because it looked like a black-out. */
  function leaveHalf(on: Id = id) {
    if (draft || corner) desk.warnUnfinished(on);
    drop();
  }
  function drop() {
    press = null;
    draft = corner = null;
    byKeys = false;
  }
  /** The press became something else, such as zooming. A corner that was tapped before it stays. */
  function letGo() {
    const before = corner;
    drop();
    corner = before;
  }
  function commit(area: Area) {
    drop();
    if (!bigEnough(area, page.turn, shown)) return void (desk.said = 'That box is too small, so nothing was blacked out.');
    chosen = desk.blackOut(page.id, area);
  }
  function takeOff(id: Id) {
    chosen = null;
    desk.uncover(page.id, id);
    view.focus({ preventScroll: true });
  }
  function startBox() {
    drop();
    chosen = null;
    desk.pencil = byKeys = true;
    const [a, b] = [view.getBoundingClientRect(), sheet.getBoundingClientRect()];
    const middle = { x: (a.left + a.width / 2 - b.left) / b.width, y: (a.top + a.height / 2 - b.top) / b.height };
    const half = { x: Math.min((a.width * 0.2) / b.width, 0.25), y: 12 / b.height };
    draft = between(toPage({ x: middle.x - half.x, y: middle.y - half.y }, page.turn), toPage({ x: middle.x + half.x, y: middle.y + half.y }, page.turn));
    desk.said = `Box ${where(draft, page.turn)}. Arrows move it, Shift and arrows change its size, Enter blacks it out.`;
  }

  // Pointer: with the pencil, a drag draws a box and two taps mark its corners. Without it, the page moves.

  interface Press {
    pointer: number;
    draws: boolean;
    from: Spot;
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  }
  let press: Press | null = null;
  let last = { x: 0, y: 0 };

  const spot = ({ x, y }: { x: number; y: number }): Spot => {
    const box = sheet.getBoundingClientRect();
    return toPage({ x: Math.min(Math.max((x - box.left) / box.width, 0), 1), y: Math.min(Math.max((y - box.top) / box.height, 0), 1) }, page.turn);
  };
  function down(event: PointerEvent) {
    if (event.button !== 0 || press || pinch) return;
    if (byKeys) leaveHalf();
    const { clientX: x, clientY: y, pointerId: pointer } = event;
    press = { pointer, draws: desk.pencil, from: spot({ x, y }), x, y, left: view.scrollLeft, top: view.scrollTop, moved: false };
  }
  function move(event: PointerEvent) {
    last = { x: event.clientX, y: event.clientY };
    if (!press) {
      if (corner) draft = between(corner, spot(last));
      return;
    }
    if (event.pointerId !== press.pointer) return;
    if (!event.buttons) return drop();
    if (!press.moved) {
      if (Math.hypot(last.x - press.x, last.y - press.y) < 6) return;
      press.moved = true;
      // A finger without the pencil scrolls, which the browser does best.
      if (!press.draws && event.pointerType !== 'mouse') return;
      view.setPointerCapture(press.pointer);
      corner = null;
      if (press.draws) requestAnimationFrame(creep);
    }
    if (press.draws) draft = between(press.from, spot(last));
    else if (event.pointerType === 'mouse') view.scrollTo(press.left - (last.x - press.x), press.top - (last.y - press.y));
  }
  /** An enlarged page scrolls along while a box is drawn towards its edge. */
  function creep() {
    if (!press?.moved) return;
    const box = view.getBoundingClientRect();
    const pull = (at: number, from: number, to: number) => (Math.min(0, at - from - 32) + Math.max(0, at - to + 32)) / 4;
    const [x, y] = [pull(last.x, box.left, box.right), pull(last.y, box.top, box.bottom)];
    if (x || y) {
      view.scrollBy(x, y);
      draft = between(press.from, spot(last));
    }
    requestAnimationFrame(creep);
  }
  /** Turning the wheel moves the page under a box that is being drawn. */
  function scrolled() {
    if (press?.moved && press.draws) draft = between(press.from, spot(last));
    else if (corner && draft) draft = between(corner, spot(last));
  }
  function up(event: PointerEvent) {
    if (!press || event.pointerId !== press.pointer) return;
    const was = press;
    press = null;
    if (event.type !== 'pointerup') return letGo();
    if (was.moved) return was.draws && draft ? commit(draft) : undefined;
    // Which box was meant is worked out here. Left to the browser, a finger beside a small box counts as on it.
    const at = [...sheet.querySelectorAll<HTMLElement>('[data-box]')].map((e) => {
      const { left, top, right, bottom } = e.getBoundingClientRect();
      return { id: e.dataset.box!, left, top, right, bottom };
    });
    const hit = boxAt(at, was.x, was.y, was.draws ? 0 : 20);
    if (corner) commit(between(corner, was.from));
    else if (hit) chosen = hit;
    else if (was.draws && (event.target as Element).closest('.sheet')) {
      chosen = null;
      corner = was.from;
      desk.said = 'First corner set. Tap the opposite corner.';
    } else chosen = null;
  }

  // Zooming keeps the point under the fingers, or the middle of the view, where it is.

  function zoomTo(next: number, at?: { x: number; y: number }) {
    const box = view.getBoundingClientRect();
    const { x, y } = at ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const before = sheet.getBoundingClientRect();
    const [right, down] = [(x - before.left) / before.width, (y - before.top) / before.height];
    flushSync(() => (asked = zoomed(next, most)));
    const now = sheet.getBoundingClientRect();
    view.scrollBy(now.left + right * now.width - x, now.top + down * now.height - y);
  }
  let pinch: { apart: number; zoom: number; x: number; y: number } | null = null;
  function gestures(node: HTMLElement) {
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(zoom * Math.exp(-Math.min(Math.max(event.deltaY, -40), 40) * 0.01), { x: event.clientX, y: event.clientY });
    };
    const two = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      if (event.cancelable) event.preventDefault();
      const [a, b] = [event.touches[0]!, event.touches[1]!];
      const apart = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const at = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      if (!pinch) {
        letGo();
        pinch = { apart, zoom, ...at };
      }
      view.scrollBy(pinch.x - at.x, pinch.y - at.y);
      pinch = { ...pinch, ...at };
      zoomTo((pinch.zoom * apart) / Math.max(pinch.apart, 1), at);
    };
    const end = (event: TouchEvent) => event.touches.length < 2 && (pinch = null);
    node.addEventListener('wheel', wheel, { passive: false });
    node.addEventListener('touchstart', two, { passive: false });
    node.addEventListener('touchmove', two, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    node.focus({ preventScroll: true });
  }

  function usePencil(event: MouseEvent) {
    // Enter or Space on this button, with a box being placed by keys, can only mean that box.
    if (byKeys && draft && !event.detail) return commit(draft);
    const on = !desk.pencil;
    leaveHalf();
    desk.pencil = on;
    // Pressed with a key, so there is no pointer to draw with.
    if (on && !event.detail) startBox();
  }
  function go(by: 1 | -1) {
    const next = desk.pageItems[nth + by];
    if (next) desk.look(next.id);
    else desk.said = by > 0 ? 'This is the last page.' : 'This is the first page.';
  }
  function reveal(area: Area) {
    const [a, b, seen] = [view.getBoundingClientRect(), sheet.getBoundingClientRect(), toScreen(area, page.turn)];
    const far = (from: number, to: number, start: number, end: number) => Math.min(0, from - start) + Math.max(0, to - end);
    view.scrollBy(
      far(b.left + seen.x * b.width - 20, b.left + (seen.x + seen.width) * b.width + 20, a.left, a.right),
      far(b.top + seen.y * b.height - 20, b.top + (seen.y + seen.height) * b.height + 20, a.top, a.bottom),
    );
  }

  /** Returns true when the key was used. */
  export function key(event: KeyboardEvent): boolean {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[event.key as 'ArrowUp'];
    const name = event.key.toLowerCase();
    if (event.key === 'Escape') {
      if (press || draft || corner) {
        drop();
        desk.said = 'Box dropped.';
      } else if (chosenAt >= 0) chosen = null;
      else desk.look(null);
      return true;
    }
    // While a box is being drawn, no other key does anything.
    if (press) return true;
    if (byKeys && draft) {
      if (way) {
        draft = nudge(draft, page.turn, way, { width: 10 / shown.width, height: 10 / shown.height }, event.shiftKey);
        reveal(draft);
        desk.said = where(draft, page.turn);
        return true;
      }
      if (event.key === 'Enter') return commit(draft), true;
    }
    if (name === 'b') startBox();
    else if ((name === 'delete' || name === 'backspace') && chosenAt >= 0) takeOff(chosen!);
    else if (name === 'n') go(1);
    else if (name === 'p') go(-1);
    else if (name === '+' || name === '=') zoomTo(zoomStep(zoom, 1, most));
    else if (name === '-') zoomTo(zoomStep(zoom, -1, most));
    else if (name === '0') zoomTo(1);
    else return false;
    return true;
  }
</script>

<svelte:window onpointerup={up} onpointercancel={up} />

<section class={['loupe', { narrow, snug: wide > 0 && wide < 900, low, tiny: high > 0 && high < 200 }]} aria-label="Page up close" bind:clientHeight={high}>
  <h2>
    <Chip place={source.place} />
    <b>{numberOf(source, page.index)}</b>
    <span>{source.name}</span>
  </h2>
  <div class="ends">
    {#if desk.canAdjust(page)}
      <button class="button adjust" onclick={() => (leaveHalf(), void desk.adjust(page.id))}><Icon name="corners" />{source.scan ? 'Adjust scan' : 'Straighten'}</button>
    {/if}
    <button class="button act done" onclick={() => desk.look(null)}>Done</button>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (it scrolls, so the keyboard has to reach it; drawing has its own keys) -->
  <div
    class={['view-close', { pencil: desk.pencil, grab: zoom > 1 }]}
    role="group"
    tabindex="0"
    aria-label="{source.name}, page {numberOf(source, page.index)}. Page {nth + 1} of {desk.pageItems.length}. {boxes.length ? `${count(boxes.length, 'box', 'boxes')} blacked out` : 'Nothing blacked out'}"
    bind:this={view}
    bind:clientWidth={wide}
    bind:clientHeight={tall}
    onpointerdown={down}
    onpointermove={move}
    onscroll={scrolled}
    {@attach gestures}
  >
    <div class="room" style:padding="{margin}px">
      <div class="sheet" bind:this={sheet} style:width="{shown.width}px" style:height="{shown.height}px">
        <div class="face" style:width="{upright.width}px" style:height="{upright.height}px" style:transform="translate(-50%, -50%) rotate({page.turn}deg)">
          <!-- Here the boxes lie over the picture, because they still move. So the browser must not offer a copy of the picture alone. -->
          <canvas bind:this={canvas} class={{ drawn: drawn === face }} oncontextmenu={(e) => e.preventDefault()}></canvas>
          {#each boxes as box, i (box.id)}
            <button
              class={['box', { chosen: box.id === chosen }]}
              data-box={box.id}
              aria-pressed={box.id === chosen}
              aria-label="Black-out {i + 1} of {boxes.length}, {where(box, page.turn)}"
              style:left="{box.x * 100}%"
              style:top="{box.y * 100}%"
              style:width="{box.width * 100}%"
              style:height="{box.height * 100}%"
              onclick={(e) => e.detail || (chosen = box.id)}
              onfocus={(e) => e.currentTarget.matches(':focus-visible') && (chosen = box.id)}
            ></button>
          {/each}
          {#if draft}
            <span class="draft" style:left="{draft.x * 100}%" style:top="{draft.y * 100}%" style:width="{draft.width * 100}%" style:height="{draft.height * 100}%"></span>
          {/if}
          {#if corner}<span class="corner" style:left="{corner.x * 100}%" style:top="{corner.y * 100}%"></span>{/if}
        </div>
      </div>
    </div>
  </div>

  <p class={['hint', { idle: !byKeys && !corner && chosenAt < 0 }]}>
    {#if byKeys}
      Arrows move the box, Shift and arrows change its size, Enter blacks it out.
    {:else if corner}
      Now tap the opposite corner.
    {:else if chosenAt >= 0}
      <span>Box {chosenAt + 1} of {boxes.length}</span>
      <button class="button" onclick={() => takeOff(chosen!)}>Take this box off</button>
    {:else if desk.pencil}
      Drag over what should go, or tap two corners.
    {:else if boxes.length}
      This page will be saved as a picture. What is under a box stays out of the file, but its size still shows.
    {/if}
  </p>

  <div class="tools" role="toolbar" aria-label="Close-up tools">
    <button class="button" aria-disabled={nth <= 0} onclick={() => go(-1)}><Icon name="back" /><span>Previous</span></button>
    <button class="button" aria-disabled={nth >= desk.pageItems.length - 1} onclick={() => go(1)}><span>Next</span><Icon name="next" /></button>
    <span class="gap"></span>
    <button class="button sign" aria-label="Zoom out" aria-disabled={zoom <= 1} onclick={() => zoomTo(zoomStep(zoom, -1, most))}><Icon name="less" /></button>
    <button class="button sign" aria-label="Zoom in" aria-disabled={zoom >= most - 0.01} onclick={() => zoomTo(zoomStep(zoom, 1, most))}><Icon name="more" /></button>
    <span class="gap"></span>
    <button class="button black" aria-pressed={desk.pencil} onclick={usePencil}><Icon name="black" />Black out</button>
  </div>
</section>

<style>
  .loupe {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: grid;
    grid-template: 56px minmax(0, 1fr) auto / minmax(0, 1fr) auto auto;
    grid-template-areas: 'name tools done' 'view view view' 'hint hint hint';
    align-items: center;
    overflow: hidden;
    background: var(--table);
  }
  h2 {
    grid-area: name;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    margin: 0;
    padding-left: 32px;
    font-size: 18px;
    font-weight: 600;
  }
  h2 > span {
    overflow: hidden;
    font-size: 16px;
    font-weight: 400;
    color: var(--ink-soft);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tools {
    grid-area: tools;
    display: flex;
    align-items: center;
  }
  .gap {
    width: 12px;
  }
  .tools .black {
    background: var(--ticket);
  }
  .tools .black[aria-pressed='true'] {
    background: var(--pencil);
    color: var(--on-pencil);
  }
  .ends {
    grid-area: done;
    display: flex;
    gap: 8px;
    margin: 0 20px 0 8px;
  }
  .adjust {
    background: var(--ticket);
  }
  .done {
    padding: 0 20px;
  }
  .view-close {
    grid-area: view;
    align-self: stretch;
    display: grid;
    overflow: auto;
    overscroll-behavior: contain;
    touch-action: pan-x pan-y;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .view-close:focus-visible {
    outline-offset: -3px;
  }
  .grab {
    cursor: grab;
  }
  .pencil {
    cursor: crosshair;
    touch-action: none;
  }
  /* Centred while it fits, and scrollable to every edge when it does not. */
  .room {
    margin: auto;
  }
  .sheet {
    position: relative;
    background: var(--paper);
    overflow: hidden;
  }
  @media (forced-colors: active) {
    .sheet {
      outline: 1px solid var(--ink);
    }
  }
  .face {
    position: absolute;
    top: 50%;
    left: 50%;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    visibility: hidden;
  }
  canvas.drawn {
    visibility: visible;
  }
  .box,
  .draft {
    position: absolute;
    background: #000;
  }
  /* The page decides which box a press means, because boxes on neighbouring lines are closer together than a finger is wide. */
  .box {
    min-height: 0;
    pointer-events: none;
  }
  /* It lies on paper or on a picture, never on the table, so its colours are the same in every scheme. */
  .chosen,
  .box:focus-visible {
    outline: 3px solid var(--ring);
    outline-offset: 2px;
  }
  /* White beyond the ring, for dark pictures. The gap inside it stays clear, so letters that stick out of the box are seen. */
  .chosen::after,
  .box:focus-visible::after {
    content: '';
    position: absolute;
    inset: -7px;
    border: 2px solid #fff;
  }
  .draft {
    background: rgb(0 0 0 / 0.45);
    outline: 2px solid var(--ring);
    box-shadow: 0 0 0 3px #fff;
    pointer-events: none;
  }
  .corner {
    position: absolute;
    width: 14px;
    height: 14px;
    margin: -7px;
    border: 3px solid var(--ring);
    outline: 2px solid #fff;
    pointer-events: none;
  }
  .hint {
    grid-area: hint;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 14px;
    min-height: 52px;
    margin: 0;
    padding: 4px 32px;
    color: var(--ink-soft);
  }
  .hint span {
    color: var(--ink);
    font-weight: 600;
  }
  .hint button {
    background: var(--ticket);
    color: var(--ink);
  }
  /* Over the page, so that the page does not jump between the first corner and the second. */
  .low .hint {
    position: absolute;
    bottom: 0;
    left: 50%;
    z-index: 1;
    min-height: 44px;
    transform: translateX(-50%);
    background: var(--table);
  }
  .low .hint.idle {
    display: none;
  }
  .low {
    grid-template-rows: 52px minmax(0, 1fr);
    grid-template-areas: 'name tools done' 'view view view';
  }
  .narrow {
    grid-template: 52px minmax(0, 1fr) auto auto / minmax(0, 1fr) auto;
    grid-template-areas: 'name done' 'view view' 'hint hint' 'tools tools';
  }
  .narrow h2 {
    padding-left: 16px;
  }
  .narrow .ends {
    margin: 0 8px;
  }
  .narrow .hint {
    min-height: 48px;
    padding: 2px 16px;
    font-size: 15px;
    line-height: 1.25;
  }
  .narrow .tools {
    flex-wrap: wrap;
    justify-content: space-between;
    padding: 4px 8px 8px;
  }
  .narrow .tools .button:not(.black) {
    padding: 0 12px;
  }
  .snug .adjust :global(svg) {
    display: none;
  }
  .snug .tools .button > span {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .narrow .gap {
    display: none;
  }
  .narrow.low {
    grid-template: 52px minmax(0, 1fr) auto / minmax(0, 1fr) auto;
    grid-template-areas: 'name done' 'view view' 'tools tools';
  }
  .narrow.low .hint {
    bottom: 56px;
    width: 100%;
    box-sizing: border-box;
  }
  /* The open job ticket leaves room for the page or the buttons, not for both. */
  .narrow.tiny {
    grid-template: 52px minmax(0, 1fr) / minmax(0, 1fr) auto;
    grid-template-areas: 'name done' 'view view';
  }
  .tiny .hint,
  .tiny .tools {
    display: none;
  }
  @media print {
    canvas {
      display: none;
    }
  }
</style>
