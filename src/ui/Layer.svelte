<script lang="ts">
  import type { EditLine } from '../engine/draft.ts';
  import type { Book } from './book.svelte.ts';
  import type { Pen } from './pen.svelte.ts';
  import { wordAt } from './reading.ts';
  import { cursorOn, lineAt, onLine, onPage, placeAt, typedAt } from './spots.ts';

  /** Lies over the pages while their text is changed: a thin outline around each line, the cursor, and an unseen field that takes what is typed. The letters themselves are the real page. */
  interface Props {
    pen: Pen;
    book: Book;
    /** The pages near the view, and where each lies. */
    shown: number[];
    place: (n: number) => { left: number; top: number; width: number; height: number };
    dark: boolean;
  }
  let { pen, book, shown, place, dark }: Props = $props();

  let field: HTMLInputElement;
  let cursor = $state<HTMLElement>();
  /** An accent or a sign that is put together from several keys is not ready yet. */
  let composing = false;
  let finger = false;

  $effect(() => {
    for (const n of shown) void pen.look(n).catch((error: unknown) => pen.say((error as Error).message));
  });
  const scaleOf = (n: number) => place(n).width / book.leaves[n]!.upright.width;
  /** One dot of the screen, in the measure of a line. */
  const thin = (n: number, { frame: [a, b] }: EditLine) => 1 / (scaleOf(n) * Math.hypot(a, b) || 1);
  const move = ({ frame, down }: EditLine, along: number) => `matrix(${frame.join()}) translate(${along}px, ${-down}px)`;

  /** The open line, or where it was when no word of it is left. */
  const line = $derived(pen.open && (pen.shown ?? pen.open.line));
  const at = $derived.by(() => {
    if (!line) return null;
    const empty = !pen.shown;
    const on = (i: number) => (empty ? line.edges[0]! : cursorOn(line, pen.text, i));
    return { from: on(pen.from), to: on(pen.to) };
  });
  const same = (one: EditLine) => line === one;

  // The field always holds what the pen holds.
  $effect(() => {
    const { text, from, to } = pen;
    if (composing) return;
    if (field.value !== text) field.value = text;
    if (document.activeElement === field && (field.selectionStart !== from || field.selectionEnd !== to)) field.setSelectionRange(from, to);
  });
  function typed() {
    if (!composing) pen.type(field.value, field.selectionStart ?? 0, field.selectionEnd ?? 0);
  }
  function chosen() {
    if (!composing && document.activeElement === field && field.value === pen.text) pen.choose(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  }
  /** The cursor never hides behind a bar or the keyboard of a phone. */
  function sight() {
    const view = cursor?.closest('.scroll');
    if (!cursor || !view) return;
    const [here, room] = [cursor.getBoundingClientRect(), view.getBoundingClientRect()];
    const by = (from: number, to: number, least: number, most: number) => (from < least ? from - least : to > most ? to - most : 0);
    const [x, y] = [by(here.left, here.right, room.left + 24, room.right - 24), by(here.top, here.bottom, room.top + 72, room.bottom - 84)];
    if (Math.abs(x) > 1 || Math.abs(y) > 1) view.scrollBy(x, y);
  }
  $effect(() => {
    void at;
    sight();
  });
  // After the reader has settled in the new size.
  const resized = () => void requestAnimationFrame(() => requestAnimationFrame(sight));
  /** The unseen field stands at the cursor, because browsers and phones scroll to where somebody types. */
  const stand = $derived.by(() => {
    if (!pen.open || !line || !at) return { left: 0, top: 0 };
    const [x, y] = onPage(line, at.to, line.up / 3);
    const { left, top } = place(pen.open.page);
    return { left: left + x * scaleOf(pen.open.page), top: top + y * scaleOf(pen.open.page) - 10 };
  });

  function spot(event: MouseEvent, n: number): [number, number] {
    const { left, top } = document.querySelector(`[data-sheet="${n}"]`)!.getBoundingClientRect();
    return [(event.clientX - left) / scaleOf(n), (event.clientY - top) / scaleOf(n)];
  }
  /** A field gets the keyboard of a phone only right in the press itself. */
  const take = () => {
    field.focus({ preventScroll: true });
    field.setSelectionRange(pen.from, pen.to);
  };
  let drag: { n: number; from: number; to: number } | null = null;
  async function press(event: MouseEvent, n: number) {
    const [x, y] = spot(event, n);
    const slack = (finger ? 14 : 4) / scaleOf(n);
    const on = lineAt(pen.lines.get(n) ?? [], x, y) ?? lineAt(pen.lines.get(n) ?? [], x, y, slack);
    if (on && !on.line.stuck) field.focus({ preventScroll: true });
    if (!(await pen.press(n, x, y, slack))) return field.blur();
    if (event.detail === 2) pen.choose(...wordAt(pen.text, pen.from));
    else if (event.detail > 2) pen.choose(0, pen.text.length);
    take();
    if (!finger && pressed) drag = { n, from: pen.from, to: pen.to };
  }
  let pressed = false;
  function down(event: MouseEvent, n: number) {
    if (finger || event.button !== 0) return;
    // The field keeps the keyboard.
    event.preventDefault();
    event.stopPropagation();
    pressed = true;
    void press(event, n);
  }
  function tap(event: MouseEvent, n: number) {
    event.stopPropagation();
    if (finger) void press(event, n);
  }
  function pull(event: MouseEvent) {
    if (!event.buttons) return void (drag = null);
    if (!drag || !pen.shown) return;
    const to = typedAt(pen.text, placeAt(pen.shown, onLine(pen.shown, ...spot(event, drag.n))[0]));
    const [a, b] = [Math.min(drag.from, to), Math.max(drag.to, to)];
    pen.choose(a, b);
    field.setSelectionRange(a, b, to < drag.to ? 'backward' : 'forward');
  }
  /** With the keyboard: from line to line with Tab, and Enter opens one. */
  async function enter(event: MouseEvent, n: number, one: EditLine) {
    if (event.detail) return;
    event.stopPropagation();
    const [a, b, c, d, e, f] = one.frame;
    const end = one.edges.at(-1)!;
    if (await pen.press(n, a * end + (c * one.up) / 3 + e, b * end + (d * one.up) / 3 + f, 1)) take();
  }
</script>

<svelte:window onmousemove={pull} onmouseup={() => ((drag = null), (pressed = false))} onresize={resized} />
<svelte:document onselectionchange={chosen} />

{#each shown as n (n)}
  {const { left, top, width, height } = $derived(place(n))}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (its lines are buttons) -->
  <div class={['sheet', { dark }]} data-sheet={n} role="group" aria-label="Text of page {n + 1}" style:left="{left}px" style:top="{top}px" style:width="{width}px" style:height="{height}px" onpointerdown={(e) => (finger = e.pointerType !== 'mouse')} onmousedown={(e) => down(e, n)} onclick={(e) => tap(e, n)}>
    <div class="points" style:transform="scale({scaleOf(n)})">
      {#each pen.lines.get(n) ?? [] as one}
        <button
          class={['line', { stuck: one.stuck, open: same(one) }]}
          aria-label="Change: {one.text}"
          style:width="{one.edges.at(-1)! - one.edges[0]!}px"
          style:height="{one.up + one.down}px"
          style:--thin="{thin(n, one)}px"
          style:transform={move(one, one.edges[0]!)}
          onclick={(e) => void enter(e, n, one)}
        ></button>
      {/each}
      {#if pen.open?.page === n && line && at}
        {#if at.to > at.from}<i class="held" style:width="{at.to - at.from}px" style:height="{line.up + line.down}px" style:transform={move(line, at.from)}></i>{/if}
        {#key `${pen.from} ${pen.to} ${pen.text}`}
          <i class={['cursor', { still: at.to > at.from }]} bind:this={cursor} style:width="{2 * thin(n, line)}px" style:height="{line.up + line.down}px" style:transform={move(line, at.to)}></i>
        {/key}
      {/if}
    </div>
  </div>
{/each}
<input
  class="field"
  bind:this={field}
  aria-label="Text of this line"
  autocomplete="off"
  autocapitalize="off"
  spellcheck="false"
  {...{ autocorrect: 'off' }}
  enterkeyhint="done"
  tabindex="-1"
  style:left="{stand.left}px"
  style:top="{stand.top}px"
  oninput={typed}
  onselect={chosen}
  oncompositionstart={() => (composing = true)}
  oncompositionend={() => ((composing = false), typed())}
/>

<style>
  .sheet {
    position: absolute;
    z-index: 1;
    overflow: clip;
    cursor: text;
    user-select: none;
    -webkit-user-select: none;
  }
  .points {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
  }
  .line,
  i {
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: 0 0;
  }
  .line {
    display: block;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: calc(3 * var(--thin));
    background: none;
    cursor: text;
    outline: var(--thin) solid transparent;
    outline-offset: calc(2 * var(--thin));
  }
  .line:hover {
    outline-color: var(--violet-ring);
  }
  .line.stuck {
    cursor: not-allowed;
  }
  .line.stuck:hover {
    outline-style: dashed;
  }
  /* A finger does not hover, so what can be changed shows by itself. */
  @media (hover: none) {
    .line:not(.stuck) {
      outline-color: rgb(91 23 242 / 0.28);
    }
    .dark .line:not(.stuck) {
      outline-color: rgb(183 148 255 / 0.4);
    }
  }
  .line.open,
  .line:focus-visible {
    outline: calc(2 * var(--thin)) solid var(--violet-ring);
  }
  i {
    pointer-events: none;
  }
  .cursor {
    background: var(--violet-ring);
    animation: blink 1.1s steps(1) 0.5s infinite;
  }
  .cursor.still {
    visibility: hidden;
  }
  @keyframes blink {
    50% {
      opacity: 0;
    }
  }
  /* Seen through, not blended: the enlarged layer around it keeps a blend from reaching the page, and the words would be painted over. */
  .held {
    background: rgb(91 23 242 / 0.32);
  }
  .dark .held {
    background: rgb(205 184 255 / 0.4);
  }
  /* It has to be on the page and as large as real letters, or phones enlarge the page and open no keyboard. */
  .field {
    position: absolute;
    width: 4px;
    height: 20px;
    padding: 0;
    border: 0;
    outline: none;
    background: none;
    color: transparent;
    caret-color: transparent;
    font-size: 16px;
    opacity: 0;
    pointer-events: none;
  }
</style>
