<script lang="ts">
  import { letter, numberOf, type PageItem } from '../core/recipe.ts';
  import { count } from '../core/words.ts';
  import type { Desk } from './desk.svelte.ts';
  import { fit, LABEL, type Cell } from './layout.ts';
  import { paint } from './thumbs.ts';

  interface Props {
    desk: Desk;
    cell: Cell;
    page: PageItem;
    side: number;
    total: number;
    /** The one page Tab stops at. */
    stop: boolean;
    carried: boolean;
  }
  let { desk, cell, page, side, total, stop, carried }: Props = $props();

  const source = $derived(desk.sources.get(page.source)!);
  const lifted = $derived(desk.hand.has(page.id));
  const upright = $derived(fit(source.pages[page.index]!, 0, side));
  const seen = $derived(fit(source.pages[page.index]!, page.turn, side));
  const colour = $derived(`var(--source-${source.place % 8})`);

  /** Steps of 32 so small changes in page size do not redraw everything. */
  const sharp = $derived(Math.ceil((upright.width * Math.min(devicePixelRatio, 2)) / 32) * 32);

  let canvas: HTMLCanvasElement;
  let drawn = $state(false);
  const marks = $derived(page.marks);
  $effect(() => {
    const boxes = marks;
    const width = Math.min(sharp, 1024);
    const height = Math.max(1, Math.round((width * upright.height) / upright.width));
    return desk.thumbs.want(page.source, page.index, width, height, (picture) => {
      paint(canvas, picture, boxes);
      drawn = true;
    });
  });

  /** Counts turns up and down, so four right turns never spin back the long way. */
  let spin = $state(0);
  let last = 0;
  $effect.pre(() => {
    spin += ((page.turn - last + 540) % 360) - 180;
    last = page.turn;
  });

  const label = $derived(
    [
      `Page ${cell.nth + 1} of ${total}`,
      `${source.name}, page ${numberOf(source, page.index)}`,
      page.turn ? `turned ${page.turn} degrees` : '',
      page.marks.length ? count(page.marks.length, 'black-out') : '',
    ]
      .filter(Boolean)
      .join('. '),
  );
</script>

<div
  class={['cell', { lifted, carried }]}
  role="listitem"
  style:transform="translate({cell.x}px, {cell.y}px)"
  style:width="{cell.width}px"
  style:height="{side + LABEL}px"
>
  <button
    data-page={page.id}
    aria-pressed={lifted}
    aria-label={label}
    tabindex={stop ? 0 : -1}
    onfocus={() => (desk.focus = page.id)}
  >
    <span class="stand" style:height="{side}px">
      <span class="sheet" style:width="{seen.width}px" style:height="{seen.height}px">
        <span class="notches" aria-hidden="true">
          {#each { length: (source.place % 4) + 1 } as _}<i style:background={colour}></i>{/each}
        </span>
        <span class="face" style:width="{upright.width}px" style:height="{upright.height}px" style:transform="translate(-50%, -50%) rotate({spin}deg)">
          <canvas bind:this={canvas} class={{ drawn }}></canvas>
          {#each page.marks as mark (mark.id)}
            <span class="mark" style:left="{mark.x * 100}%" style:top="{mark.y * 100}%" style:width="{mark.width * 100}%" style:height="{mark.height * 100}%"></span>
          {/each}
        </span>
      </span>
    </span>
    <span class="label"><span><b style:color={colour}>{letter(source.place)}</b> {numberOf(source, page.index)}</span></span>
  </button>
</div>

<style>
  .cell {
    position: absolute;
    top: 0;
    left: 0;
    transition: transform var(--slide);
    contain: layout style;
  }
  .carried {
    opacity: 0.28;
  }
  button {
    display: block;
    width: 100%;
    height: 100%;
    text-align: center;
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  button:focus-visible {
    outline: none;
  }
  button:focus-visible .label span {
    background: var(--act);
    color: var(--on-act);
  }
  button:focus-visible .label b {
    color: inherit !important;
  }
  .stand {
    display: flex;
    align-items: flex-end;
    justify-content: center;
  }
  .sheet {
    position: relative;
    display: block;
    background: var(--paper);
    transition: transform var(--move), box-shadow var(--move), width var(--slide), height var(--slide);
  }
  @media (forced-colors: active) {
    .sheet {
      outline: 2px solid var(--ink);
    }
  }
  .lifted .sheet {
    transform: translateY(-9px) rotate(2.5deg);
    /* The first layer keeps the shadow out of the space between the page and its ring. */
    box-shadow: 0 0 0 3px var(--table), var(--lift);
    outline: 3px solid var(--act);
    outline-offset: 3px;
  }
  .face {
    position: absolute;
    top: 50%;
    left: 50%;
    display: block;
    transition: transform var(--move);
  }
  canvas {
    width: 100%;
    height: 100%;
    display: block;
    opacity: 0;
    transition: opacity 120ms;
  }
  canvas.drawn {
    opacity: 1;
  }
  .mark {
    position: absolute;
    background: #000;
  }
  .notches {
    position: absolute;
    right: 8px;
    top: -5px;
    display: flex;
    gap: 3px;
  }
  .notches i {
    width: 8px;
    height: 5px;
  }
  .label {
    display: block;
    height: 26px;
    padding-top: 5px;
    font-size: 14px;
    line-height: 20px;
    color: var(--ink-soft);
    white-space: nowrap;
  }
  .label span {
    display: inline-block;
    padding: 0 9px;
    border-radius: var(--corner);
  }
  .label b {
    font-weight: 700;
  }
  @media (prefers-reduced-motion: reduce) {
    .lifted .sheet {
      transform: none;
      outline-width: 5px;
    }
  }
</style>
