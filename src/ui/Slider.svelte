<script lang="ts">
  import type { Book } from './book.svelte.ts';
  import { paint, type Thumbs } from './thumbs.ts';

  /** A handle at the edge that runs through the whole file, with a small picture of the page it is at. For fingers and the mouse; the page number does the same for the keyboard. */
  let { book, thumbs, dark, shown, at, onmove }: { book: Book; thumbs: Thumbs; dark: boolean; shown: boolean; at: number; onmove: (at: number) => void } = $props();

  let track: HTMLDivElement;
  let grab = $state<number | null>(null);
  const HANDLE = 48;
  const BOX = { width: 112, height: 150 };

  function down(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (event.button) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    grab = event.clientY - event.currentTarget.getBoundingClientRect().top;
  }
  function move(event: PointerEvent) {
    if (grab === null) return;
    const { top, height } = track.getBoundingClientRect();
    onmove(Math.min(Math.max((event.clientY - top - grab) / Math.max(height - HANDLE, 1), 0), 1));
  }
  const leaf = $derived(book.leaves[book.page]);
  const sheet = $derived.by(() => {
    if (!leaf) return { width: 1, height: 1 };
    const scale = Math.min(BOX.width / leaf.size.width, BOX.height / leaf.size.height);
    return { width: leaf.upright.width * scale, height: leaf.upright.height * scale };
  });
  function preview(canvas: HTMLCanvasElement) {
    const { source, index, upright, marks } = leaf!;
    const width = Math.max(1, Math.round(sheet.width * devicePixelRatio));
    // Before the pages under it, because this is what somebody looks at.
    void book.drawn;
    return thumbs.want(source, index, width, Math.max(1, Math.round((width * upright.height) / upright.width)), (picture) => paint(canvas, picture, marks), { dark, rank: () => -1 });
  }
</script>

<div class="track" bind:this={track} aria-hidden="true">
  <div class={['handle', { shown: shown || grab !== null }]} style:top="calc({at} * (100% - {HANDLE}px))" role="presentation" onpointerdown={down} onpointermove={move} onpointerup={() => (grab = null)} onpointercancel={() => (grab = null)}>
    <i></i>
    {#if grab !== null && leaf}
      <div class="peek">
        <span style:width="{BOX.width}px" style:height="{BOX.height}px">
          {#key book.page}<canvas {@attach preview} style:width="{sheet.width}px" style:height="{sheet.height}px" style:transform="rotate({leaf.turn}deg)"></canvas>{/key}
        </span>
        {book.page + 1}
      </div>
    {/if}
  </div>
</div>

<style>
  .track {
    position: absolute;
    z-index: 2;
    top: 64px;
    right: 0;
    bottom: 76px;
    width: 0;
  }
  .handle {
    position: absolute;
    right: 0;
    width: 44px;
    height: 48px;
    opacity: 0;
    pointer-events: none;
    touch-action: none;
    cursor: grab;
    transition: opacity var(--move);
  }
  .handle.shown {
    opacity: 1;
    pointer-events: auto;
  }
  .handle:active {
    cursor: grabbing;
  }
  i {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 8px;
    height: 40px;
    border-radius: var(--corner);
    background: var(--act);
    outline: 1.5px solid var(--ticket);
    transition: width var(--move);
  }
  .handle:hover i,
  .handle:active i {
    width: 12px;
  }
  .peek {
    position: absolute;
    top: 50%;
    right: 48px;
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: 10px 10px 8px;
    background: var(--bar);
    color: var(--bar-ink);
    border-radius: var(--corner);
    font-weight: 600;
    box-shadow: var(--lift);
    transform: translateY(-50%);
  }
  .peek span {
    display: grid;
    place-items: center;
  }
  canvas {
    background: var(--paper);
  }
</style>
