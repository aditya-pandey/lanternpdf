<script lang="ts">
  import type { Marked } from '../core/marker.ts';
  import type { Book } from './book.svelte.ts';
  import Icon from './Icon.svelte';
  import { chapterOn, type Entry } from './reading.ts';
  import { paint, type Thumbs } from './thumbs.ts';

  interface Props {
    book: Book;
    thumbs: Thumbs;
    dark: boolean;
    onentry: (entry: Entry) => void;
    onpage: (page: number) => void;
    onmark: (mark: Marked) => void;
    onclose: () => void;
  }
  let { book, thumbs, dark, onentry, onpage, onmark, onclose }: Props = $props();

  /** Nobody chose yet: chapters if there are any. */
  let chosen = $state<'chapters' | 'pages' | 'marks' | null>(null);
  const shows = $derived(chosen === 'marks' && book.marked.length ? 'marks' : book.entries.length && chosen !== 'pages' ? 'chapters' : 'pages');
  /** The words under a mark, once its page was read. */
  let known = $state(0);
  const quoted = (mark: Marked) => (known >= 0 ? book.textNow(mark.index)?.slice(mark.from, mark.to).replace(/\s+/g, ' ').trim() : '');
  $effect(() => {
    if (shows === 'marks') for (const index of new Set(book.marked.map((m) => m.index))) book.text(index).then(() => void known++, () => {});
  });
  const here = $derived(chapterOn(book.entries, book.page));

  // Only the rows on the screen exist, because a law book has thousands of chapters.

  let list: HTMLDivElement;
  let high = $state(0);
  let top = $state(0);
  const row = $derived(shows === 'chapters' ? 44 : shows === 'marks' ? 64 : 184);
  const across = $derived(shows === 'pages' ? 2 : 1);
  const count = $derived(shows === 'chapters' ? book.entries.length : shows === 'marks' ? book.marked.length : book.leaves.length);
  const rows = $derived(Math.ceil(count / across));
  const first = $derived(Math.max(0, Math.floor(top / row) - 3));
  const visible = $derived(Array.from({ length: Math.max(0, Math.min(rows, Math.ceil((top + high) / row) + 3) - first) }, (_, i) => first + i));

  /** The list follows the reading, but only when what is read has left it. */
  const at = $derived(shows === 'marks' ? 0 : Math.floor((shows === 'chapters' ? Math.max(here, 0) : book.page) / across));
  $effect(() => {
    const [from, to] = [at * row, (at + 1) * row];
    if (!high) return;
    if (from < list.scrollTop || to > list.scrollTop + high) list.scrollTo(0, from - high / 2 + row / 2);
  });

  const BOX = { width: 104, height: 140 };
  function sheet(n: number) {
    const { upright, turn, size } = book.leaves[n]!;
    const scale = Math.min(BOX.width / size.width, BOX.height / size.height);
    return { width: upright.width * scale, height: upright.height * scale, turn };
  }
  function thumb(n: number, night: boolean) {
    return (canvas: HTMLCanvasElement) => {
      const { source, index, upright, marks } = book.leaves[n]!;
      const width = Math.max(1, Math.round(sheet(n).width * devicePixelRatio));
      const show = (picture: ImageBitmap) => {
        paint(canvas, picture, marks);
        canvas.dataset.drawn = '';
      };
      // After the pages themselves.
      void book.drawn;
      return thumbs.want(source, index, width, Math.max(1, Math.round((width * upright.height) / upright.width)), show, { dark: night, rank: () => 1000 });
    };
  }
  const share = (value: number) => `${value * 100}%`;
</script>

<nav aria-label="Contents">
  <div class="top">
    {#if book.entries.length || book.marked.length}
      {#if book.entries.length}<button class="button" aria-pressed={shows === 'chapters'} onclick={() => (chosen = 'chapters')}>Chapters</button>{/if}
      <button class="button" aria-pressed={shows === 'pages'} onclick={() => (chosen = 'pages')}>Pages</button>
      {#if book.marked.length}<button class="button" aria-pressed={shows === 'marks'} onclick={() => (chosen = 'marks')}>Marks</button>{/if}
    {:else}
      <h2>Pages</h2>
    {/if}
    <button class="button shut" aria-label="Close contents" onclick={onclose}><Icon name="shut" /></button>
  </div>
  <div class="list" bind:this={list} bind:clientHeight={high} onscroll={() => (top = list.scrollTop)}>
    <ol style:height="{rows * row}px">
      {#each visible as r (`${shows}${r}`)}
        {#if shows === 'chapters'}
          <li style:top="{r * row}px">
            <button class="chapter" title={book.entries[r]!.title} aria-current={r === here ? 'true' : undefined} style:padding-left="{12 + Math.min(book.entries[r]!.depth, 5) * 16}px" onclick={() => onentry(book.entries[r]!)}>
              <span class={{ first: !book.entries[r]!.depth }}>{book.entries[r]!.title}</span><b>{book.entries[r]!.leaf + 1}</b>
            </button>
          </li>
        {:else if shows === 'marks'}
          {const mark = $derived(book.marked[r]!)}
          <li style:top="{r * row}px">
            <button class="note" onclick={() => onmark(mark)}>
              <i class={mark.colour}></i><span>{mark.note || quoted(mark) || 'Marked words'}</span><b>{mark.index + 1}</b>
            </button>
          </li>
        {:else}
          <li class="pair" style:top="{r * row}px">
            {#each [r * 2, r * 2 + 1].filter((n) => n < book.leaves.length).map((n) => ({ n, ...sheet(n) })) as { n, width, height, turn } (book.leaves[n]!.page ?? n)}
              <button class="page" aria-label="Page {n + 1}" aria-current={n === book.page ? 'true' : undefined} onclick={() => onpage(n)}>
                <span>
                  <b style:width="{width}px" style:height="{height}px" style:transform="rotate({turn}deg)">
                    <canvas {@attach thumb(n, dark)}></canvas>
                    {#each book.leaves[n]!.marks as mark (mark.id)}
                      <i class="mark" style:left={share(mark.x)} style:top={share(mark.y)} style:width={share(mark.width)} style:height={share(mark.height)}></i>
                    {/each}
                  </b>
                </span>{n + 1}
              </button>
            {/each}
          </li>
        {/if}
      {/each}
    </ol>
  </div>
</nav>

<style>
  nav {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
    background: var(--ticket);
    border-radius: var(--corner-l);
    overflow: hidden;
  }
  .top {
    display: flex;
    align-items: center;
    padding: 8px 8px 4px;
  }
  .top .button {
    padding: 0 10px;
  }
  .top .button[aria-pressed='true'] {
    color: var(--word);
    text-decoration: underline 3px;
    text-underline-offset: 7px;
  }
  .top .shut {
    margin-left: auto;
  }
  h2 {
    margin: 0;
    padding: 0 12px;
    font-size: 16px;
  }
  .list {
    overflow: hidden auto;
    overscroll-behavior: contain;
    padding: 0 8px;
  }
  ol {
    position: relative;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: absolute;
    left: 0;
    right: 0;
  }
  .chapter {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 44px;
    padding: 0 12px;
    border-radius: var(--corner);
    text-align: left;
  }
  .chapter span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .first {
    font-weight: 600;
  }
  .chapter b {
    font-weight: 400;
    color: var(--ink-soft);
  }
  .note {
    display: grid;
    grid-template-columns: 8px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 60px;
    padding: 0 12px;
    border-radius: var(--corner);
    text-align: left;
  }
  .note i {
    height: 36px;
    border-radius: 4px;
    forced-color-adjust: none;
  }
  .note span {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    line-height: 1.25;
  }
  .note b {
    font-weight: 400;
    color: var(--ink-soft);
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
  .note:hover,
  .chapter:hover,
  .page:hover {
    background: var(--hover);
  }
  .chapter[aria-current] {
    background: var(--act);
    color: var(--on-act);
  }
  .chapter[aria-current]:focus-visible {
    outline-color: var(--on-act);
  }
  .chapter[aria-current] b {
    color: inherit;
  }
  :focus-visible {
    outline-offset: -3px;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .page {
    display: grid;
    grid-template-rows: 140px 24px;
    justify-items: center;
    align-items: end;
    gap: 4px;
    height: 180px;
    padding: 6px 0 4px;
    border-radius: var(--corner);
    font-weight: 600;
  }
  .page span {
    display: grid;
    place-items: center;
    width: 104px;
    height: 140px;
  }
  .page b {
    position: relative;
    outline: 1px solid var(--edge);
    background: var(--paper);
  }
  .page canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .mark {
    position: absolute;
    background: #000;
  }
  .page[aria-current] {
    color: var(--word);
  }
  .page[aria-current] b {
    outline: 3px solid var(--act);
  }
</style>
