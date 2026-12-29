<script lang="ts">
  import type { Watermark } from '../engine/draft.ts';
  import type { Book } from './book.svelte.ts';
  import type { Pen } from './pen.svelte.ts';

  /** Lies over the pages while watermarks are taken off. It lights up what was found, and a press picks whatever lies there. */
  interface Props {
    pen: Pen;
    book: Book;
    /** The pages near the view, and where each lies. */
    shown: number[];
    place: (n: number) => { left: number; top: number; width: number; height: number };
    dark: boolean;
  }
  let { pen, book, shown, place, dark }: Props = $props();

  /** What is lit: what somebody picked or points at, or else all likely ones. */
  const marks = $derived(pen.hunt?.lit ? [pen.hunt.lit] : pen.hunt?.picked ? [pen.hunt.picked] : pen.found.filter((mark) => mark.likely));
  const scaleOf = (n: number) => place(n).width / book.leaves[n]!.upright.width;
  /** Where the parts of a watermark lie on a page. On one of another size they lie at the same share of it. */
  function shapesOf({ pages, area, bits }: Watermark, n: number): string[] {
    if (!pages.includes(n)) return [];
    const { width, height } = book.leaves[n]!.upright;
    return area.slice(0, 500).map((corners, i) => {
      const { x, y, width: wide, height: high } = bits[i]!;
      const [dx, dy] = [(x / wide) * width - x, (y / high) * height - y];
      return corners.map(([cx, cy]) => `${cx + dx},${cy + dy}`).join(' ');
    });
  }
  function press(event: MouseEvent, n: number) {
    event.stopPropagation();
    const { left, top } = (event.currentTarget as Element).getBoundingClientRect();
    void pen.pick(n, (event.clientX - left) / scaleOf(n), (event.clientY - top) / scaleOf(n), 6 / scaleOf(n));
  }
</script>

{#each shown as n (n)}
  {const { left, top, width, height } = $derived(place(n))}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the list has a button for each of them) -->
  <div class={['sheet', { dark, picked: pen.hunt?.picked || pen.hunt?.lit }]} data-spots={n} style:left="{left}px" style:top="{top}px" style:width="{width}px" style:height="{height}px" onclick={(e) => press(e, n)}>
    <svg viewBox="0 0 {book.leaves[n]!.upright.width} {book.leaves[n]!.upright.height}" aria-hidden="true">
      {#each marks as mark}
        {#each shapesOf(mark, n) as points}<polygon {points} />{/each}
      {/each}
    </svg>
  </div>
{/each}

<style>
  .sheet {
    position: absolute;
    z-index: 1;
    overflow: clip;
    cursor: crosshair;
    user-select: none;
    -webkit-user-select: none;
  }
  /* Parts that lie on each other are one patch. */
  svg {
    display: block;
    width: 100%;
    height: 100%;
    opacity: 0.22;
    pointer-events: none;
  }
  .picked svg {
    opacity: 0.4;
  }
  polygon {
    fill: var(--violet-ring);
    stroke: var(--violet-ring);
    stroke-width: 4;
    stroke-linejoin: round;
  }
</style>
