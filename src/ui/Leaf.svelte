<script module lang="ts">
  /** Measures how wide the browser draws a line, so that its invisible letters can be stretched over the real ones. */
  const ruler = new OffscreenCanvas(1, 1).getContext('2d')!;
  ruler.font = '100px sans-serif';
  const COARSE = matchMedia('(pointer: coarse)').matches;
  const MOST_PIXELS = COARSE ? 6_000_000 : 12_000_000;
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import type { Line } from '../engine/lines.ts';
  import type { Link } from '../engine/pdfium.ts';
  import type { Book, Words } from './book.svelte.ts';
  import { toPage } from './loupe.ts';
  import { rectsOf } from './reading.ts';
  import { paint, type Thumbs } from './thumbs.ts';

  interface Props {
    book: Book;
    thumbs: Thumbs;
    n: number;
    left: number;
    top: number;
    width: number;
    height: number;
    /** The scroll rests, so there is time for more than the picture. */
    resting: boolean;
    dark: boolean;
    /** How far it is from the page being read. */
    rank: () => number;
    /** The part of the page that is on the screen, from 0 to 1 each way. */
    inView: () => { left: number; top: number; right: number; bottom: number };
    /** The chosen letters. */
    held: [number, number] | null;
    onwords: () => void;
    onlink: (link: Link, event: MouseEvent) => void;
  }
  let { book, thumbs, n, left, top, width, height, resting, dark, rank, inView, held, onwords, onlink }: Props = $props();

  // svelte-ignore state_referenced_locally (a leaf stays the same page as long as it is here)
  const leaf = book.leaves[n]!;
  const sideways = leaf.turn % 180 !== 0;
  let canvas: HTMLCanvasElement;
  let close: HTMLCanvasElement;

  /** The page before it was turned here. Everything on it lies in this measure. */
  const upright = $derived(sideways ? { width: height, height: width } : { width, height });
  const scale = $derived(upright.width / leaf.upright.width);
  /** The size of the page in points. */
  const { width: broad, height: tall } = leaf.upright;

  // The picture. While another size is being drawn, the last one is stretched.

  const need = $derived(Math.max(1, Math.round(upright.width * devicePixelRatio)));
  const most = $derived(Math.floor(Math.sqrt((MOST_PIXELS * upright.width) / upright.height)));
  const across = $derived(Math.min(need, most));
  let drawn = $state(false);
  const version = $derived(book.drawn.get(n) ?? 0);
  let last = 0;
  $effect(() => {
    const [wide, night, now] = [across, dark, version];
    const high = Math.max(1, Math.round((wide * leaf.upright.height) / leaf.upright.width));
    let forget = () => {};
    const want = () => {
      const show = (picture: ImageBitmap) => {
        paint(canvas, picture, leaf.marks);
        drawn = true;
      };
      forget = thumbs.want(leaf.source, leaf.index, wide, high, show, { dark: night, rank });
    };
    book.views.set(n, { width: wide, height: high, dark: night });
    // Another size can wait until the fingers rest. Other words cannot.
    const soon = !untrack(() => drawn) || now !== last;
    last = now;
    if (soon) want();
    const wait = soon ? 0 : setTimeout(want, 90);
    return () => (clearTimeout(wait), forget());
  });

  /** Enlarged beyond what one picture can hold, the part on the screen gets a sharp one of its own. */
  let closest = 0;
  let part = $state.raw<{ x: number; y: number; width: number; height: number } | null>(null);
  $effect(() => {
    const [here, night, now, whole] = [resting && need > most, dark, version, { width: need, height: Math.round(upright.height * devicePixelRatio) }];
    if (need <= most) part = null;
    if (!here) return;
    let wanted = true;
    const wait = setTimeout(async () => {
      const seen = inView();
      const [a, b] = [toPage({ x: seen.left, y: seen.top }, leaf.turn), toPage({ x: seen.right, y: seen.bottom }, leaf.turn)];
      const [x, y] = [Math.floor(Math.min(a.x, b.x) * whole.width), Math.floor(Math.min(a.y, b.y) * whole.height)];
      const area = { x, y, width: Math.ceil(Math.max(a.x, b.x) * whole.width) - x, height: Math.ceil(Math.max(a.y, b.y) * whole.height) - y };
      if (area.width < 1 || area.height < 1) return;
      const picture = await thumbs.part(leaf.source, leaf.index, whole, area, night).catch(() => null);
      if (!picture) return;
      if (wanted) {
        part = { x: area.x / whole.width, y: area.y / whole.height, width: area.width / whole.width, height: area.height / whole.height };
        paint(close, picture, leaf.marks, part);
      }
      picture.close();
    }, now === closest ? 60 : 0);
    closest = now;
    return () => ((wanted = false), clearTimeout(wait));
  });
  const share = (value: number) => `${value * 100}%`;

  // The words, once there is time. A page with something found on it cannot wait for that.

  // svelte-ignore state_referenced_locally
  let words = $state.raw<Words | undefined>(book.readNow(n));
  let read = untrack(() => book.worded.get(n) ?? 0);
  const hits = $derived(book.hits.filter((h) => h.leaf === n));
  $effect(() => {
    const now = book.worded.get(n) ?? 0;
    if ((words && now === read) || !(resting || hits.length)) return;
    read = now;
    let here = true;
    book.read(n).then(
      (found) => here && ((words = found), onwords()),
      () => {},
    );
    return () => (here = false);
  });

  /** One line of real letters, unseen, over the line in the picture. For the pointer, for touch and for screen readers. */
  function place(line: Line, text: string) {
    const flat = line.way % 180 === 0;
    const [long, high] = flat ? [line.width, line.height] : [line.height, line.width];
    const natural = (ruler.measureText(text).width * high) / 100 || 1;
    const [x, y] = [line.way === 90 || line.way === 180 ? line.x + line.width : line.x, line.way === 180 || line.way === 270 ? line.y + line.height : line.y];
    return { size: `${high}px`, move: `translate(${x}px, ${y}px) rotate(${line.way}deg) scaleX(${long / natural})` };
  }
  const lines = $derived(
    words
      ? words.lines.map((line) => {
          const text = words!.text.slice(line.at, line.to);
          return { at: line.at, text, ...place(line, text) };
        })
      : [],
  );
  /** What is found and chosen at once shows as chosen. Both colours together would hide the letters. */
  const free = ({ from, to }: { from: number; to: number }) => (held ? [[from, Math.min(to, held[0])], [Math.max(from, held[1]), to]] : [[from, to]]).filter(([a, b]) => a! < b!) as [number, number][];
  const now = $derived(book.hits[book.nth]);
  const marked = $derived(book.file ? book.marked.filter((m) => m.index === leaf.index) : []);
  const chosen = $derived(held && words ? rectsOf(words, held[0], held[1]) : []);
</script>

{#snippet area({ x, y, width, height }: { x: number; y: number; width: number; height: number }, kind: string)}
  <i class={kind} style:left="{x}px" style:top="{y}px" style:width="{width}px" style:height="{height}px"></i>
{/snippet}

<div
  class={['leaf', { dark, drawn }]}
  data-leaf={n}
  role="group"
  aria-label="Page {n + 1} of {book.leaves.length}{words && !words.text.trim() ? '. A picture without words.' : ''}"
  style:left="{left}px"
  style:top="{top}px"
  style:width="{width}px"
  style:height="{height}px"
>
  <div class="upright" style:width="{upright.width}px" style:height="{upright.height}px" style:transform="translate(-50%, -50%) rotate({leaf.turn}deg)">
    <canvas bind:this={canvas} aria-hidden="true"></canvas>
    <canvas
      class="close"
      bind:this={close}
      hidden={!part}
      aria-hidden="true"
      style:left={share(part?.x ?? 0)}
      style:top={share(part?.y ?? 0)}
      style:width={share(part?.width ?? 0)}
      style:height={share(part?.height ?? 0)}
    ></canvas>
    {#if marked.length}
      <div class="points marked" style:width="{broad}px" style:height="{tall}px" style:transform="scale({scale})">
        {#each marked as one (one.id)}{#each one.areas as [x, y, width, height]}<i class={one.colour} style:left="{x}px" style:top="{y}px" style:width="{width}px" style:height="{height}px"></i>{/each}{/each}
      </div>
      <div class="points" style:transform="scale({scale})">
        {#each marked.filter((m) => m.note) as one (one.id)}{const [x, y, width] = $derived(one.areas.at(-1)!)}<i class="noted" style:left="{x + width}px" style:top="{y}px"></i>{/each}
      </div>
    {/if}
    {#if words}
      {#if hits.length}
        <div class="points hits" style:width="{broad}px" style:height="{tall}px" style:transform="scale({scale})">
          {#each hits as hit (hit.from)}{#each free(hit) as [from, to]}{#each rectsOf(words, from, to) as rect}{@render area(rect, 'hit')}{/each}{/each}{/each}
        </div>
      {/if}
      {#if chosen.length}
        <div class="points chosen" style:width="{broad}px" style:height="{tall}px" style:transform="scale({scale})">{#each chosen as rect}{@render area(rect, '')}{/each}</div>
      {/if}
      <div class="points" style:transform="scale({scale})" style:--thin="{1 / scale}px">
        {#each lines as line (line.at)}<span class="line" dir="auto" data-at={line.at} style:font-size={line.size} style:transform={line.move}>{line.text}</span>{/each}
        {#if now?.leaf === n}{#each rectsOf(words, now.from, now.to) as rect}{@render area(rect, 'now')}{/each}{/if}
      </div>
    {/if}
    {#each leaf.marks as mark (mark.id)}
      <span class="mark" style:left={share(mark.x)} style:top={share(mark.y)} style:width={share(mark.width)} style:height={share(mark.height)}></span>
    {/each}
    {#if words}
      {#each words.links as link}
        <!-- svelte-ignore a11y_consider_explicit_label (it has one) -->
        <a
          href={'url' in link ? link.url : `#page-${link.page + 1}`}
          target={'url' in link ? '_blank' : undefined}
          rel="noreferrer"
          draggable="false"
          aria-label={'url' in link ? link.url : `Go to page ${link.page + 1}`}
          title={'url' in link ? link.url : undefined}
          style:left={share(link.box.left)}
          style:top={share(link.box.top)}
          style:width={share(link.box.right - link.box.left)}
          style:height={share(link.box.bottom - link.box.top)}
          onclick={(event) => onlink(link, event)}
        ></a>
      {/each}
    {/if}
  </div>
</div>

<style>
  .leaf {
    position: absolute;
    background: var(--paper);
    box-shadow: var(--rest);
    overflow: clip;
    contain: strict;
    isolation: isolate;
  }
  .leaf.dark {
    background: var(--night-paper);
  }
  .upright {
    position: absolute;
    top: 50%;
    left: 50%;
  }
  canvas,
  .points {
    position: absolute;
    top: 0;
    left: 0;
  }
  canvas {
    width: 100%;
    height: 100%;
    opacity: 0;
  }
  .drawn canvas {
    opacity: 1;
  }
  /* In points of the page, enlarged as one. */
  .points {
    width: 0;
    height: 0;
    transform-origin: 0 0;
  }
  .line {
    position: absolute;
    top: 0;
    left: 0;
    line-height: 1;
    font-family: sans-serif;
    font-variant: normal;
    white-space: pre;
    color: transparent;
    transform-origin: 0 0;
    cursor: text;
    user-select: text;
    -webkit-user-select: text;
  }
  .line::selection {
    background: rgb(91 23 242 / 0.32);
    color: transparent;
  }
  .leaf.dark .line::selection {
    background: rgb(205 184 255 / 0.4);
  }
  /* With a mouse the app colours the chosen letters itself, exactly as wide as they are. */
  :global(.mouse) .leaf .line::selection {
    background: transparent;
  }
  i {
    position: absolute;
    pointer-events: none;
  }
  /* These tint the picture under them, so the letters stay readable. They need the size of the page: Safari's engine paints a layer without one straight over the letters. */
  .hits,
  .marked,
  .chosen {
    pointer-events: none;
    mix-blend-mode: multiply;
  }
  .hits i {
    background: var(--marker);
  }
  .chosen i {
    background: var(--held);
  }
  .yellow {
    background: var(--mark-yellow);
  }
  .green {
    background: var(--mark-green);
  }
  .pink {
    background: var(--mark-pink);
  }
  .blue {
    background: var(--mark-blue);
  }
  /* A mark with something written on it. */
  .noted {
    width: 7px;
    height: 7px;
    margin: -3px 0 0 -2px;
    border-radius: 50% 50% 50% 0;
    background: var(--violet-ring);
    outline: 1px solid var(--paper);
  }
  .dark .hits,
  .dark .marked {
    mix-blend-mode: difference;
  }
  .dark .chosen {
    mix-blend-mode: lighten;
  }
  .dark .chosen i {
    background: var(--held-night);
  }
  .now {
    outline: calc(2.5 * var(--thin)) solid var(--violet-ring);
    outline-offset: calc(1.5 * var(--thin));
  }
  .mark {
    position: absolute;
    background: #000;
  }
  a {
    position: absolute;
    -webkit-user-drag: none;
  }
  @media (hover: hover) {
    a:hover {
      background: rgb(91 23 242 / 0.14);
    }
  }
  a:focus-visible {
    outline-offset: 0;
  }
  /* There the desk can be as white as the paper. */
  @media (forced-colors: active) {
    .leaf {
      outline: 1px solid CanvasText;
    }
  }
</style>
