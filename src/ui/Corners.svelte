<script lang="ts">
  import type { Corners } from '../core/recipe.ts';
  import type { Size } from '../engine/pdfium.ts';

  interface Props {
    picture: ImageBitmap;
    size: Size;
    corners: Corners;
    /** Quarters to the right that the page was turned. */
    turned: number;
    onmove: (corners: Corners) => void;
    onsay: (text: string) => void;
    /** Whether a corner has the keyboard. */
    onkeys: (now: boolean) => void;
  }
  let { picture, size, corners, turned, onmove, onsay, onkeys }: Props = $props();

  const NAMES = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'];
  /** A corner is called by where it lies in the photo, also when the page is turned. */
  const placeOf = (nth: number) => `${NAMES[(nth - turned + 4) % 4]}, ${percent(corners[nth]!.x)} from the left, ${percent(corners[nth]!.y)} from the top`;
  /** The arms of the mark on a corner, and the glass that shows what a finger hides. */
  const [ARM, GLASS, CLOSER] = [30, 132, 2.6];

  let wide = $state(0);
  let tall = $state(0);
  let stage: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let glass = $state<HTMLCanvasElement>();

  /** Room around the photo, so that a mark at its very edge can be grabbed. */
  const margin = $derived(wide < 560 ? 22 : 36);
  const scale = $derived(Math.max(Math.min((wide - margin * 2) / size.width, (tall - margin * 2) / size.height), 0.001));
  const photo = $derived({ width: size.width * scale, height: size.height * scale, left: (wide - size.width * scale) / 2, top: (tall - size.height * scale) / 2 });
  const spots = $derived(corners.map(({ x, y }) => ({ x: photo.left + x * photo.width, y: photo.top + y * photo.height })));
  const outline = $derived(`M${spots.map(({ x, y }) => `${x} ${y}`).join('L')}Z`);
  const around = $derived(`M${photo.left} ${photo.top}h${photo.width}v${photo.height}h${-photo.width}Z${outline}`);
  /** An L on each corner that lies along the two edges of the paper. */
  const marks = $derived(
    spots.map((spot, i) => {
      const arm = (to: { x: number; y: number }) => {
        const far = Math.hypot(to.x - spot.x, to.y - spot.y) || 1;
        const by = Math.min(ARM, far * 0.4) / far;
        return `${spot.x + (to.x - spot.x) * by} ${spot.y + (to.y - spot.y) * by}`;
      };
      return `M${arm(spots[(i + 3) % 4]!)}L${spot.x} ${spot.y}L${arm(spots[(i + 1) % 4]!)}`;
    }),
  );

  $effect(() => {
    canvas.width = picture.width;
    canvas.height = picture.height;
    canvas.getContext('2d')!.drawImage(picture, 0, 0);
  });

  let held = $state<{ nth: number; pointer: number; x: number; y: number } | null>(null);
  const seen = $derived(held && { ...spots[held.nth]!, corner: corners[held.nth]! });
  $effect(() => {
    if (!glass || !seen) return;
    const dots = Math.round(GLASS * devicePixelRatio);
    glass.width = glass.height = dots;
    const each = (GLASS / CLOSER / photo.width) * picture.width;
    const context = glass.getContext('2d')!;
    context.drawImage(picture, seen.corner.x * picture.width - each / 2, seen.corner.y * picture.height - each / 2, each, each, 0, 0, dots, dots);
  });

  function put(nth: number, x: number, y: number) {
    const into = (n: number) => Math.min(Math.max(n, 0), 1);
    onmove(corners.map((c, i) => (i === nth ? { x: into((x - photo.left) / photo.width), y: into((y - photo.top) / photo.height) } : c)) as Corners);
  }
  const at = (event: PointerEvent) => {
    const box = stage.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  /** The corner keeps its distance to the finger, so it does not jump when it is touched. */
  function down(event: PointerEvent, nth: number) {
    if (event.button !== 0 || held) return;
    const from = at(event);
    held = { nth, pointer: event.pointerId, x: spots[nth]!.x - from.x, y: spots[nth]!.y - from.y };
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
  }
  function drag(event: PointerEvent) {
    if (!held || event.pointerId !== held.pointer) return;
    const to = at(event);
    put(held.nth, to.x + held.x, to.y + held.y);
  }
  const up = (event: PointerEvent) => event.pointerId === held?.pointer && (held = null);
  function key(event: KeyboardEvent, nth: number) {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[event.key as 'ArrowUp'];
    if (!way || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const by = event.shiftKey ? 12 : 1;
    put(nth, spots[nth]!.x + way[0] * by, spots[nth]!.y + way[1] * by);
    onsay(placeOf(nth));
  }
  const percent = (n: number) => `${Math.round(n * 100)}%`;
</script>

<div class="stage" bind:this={stage} bind:clientWidth={wide} bind:clientHeight={tall}>
  <canvas bind:this={canvas} aria-hidden="true" style:left="{photo.left}px" style:top="{photo.top}px" style:width="{photo.width}px" style:height="{photo.height}px"></canvas>
  <svg aria-hidden="true">
    <path class="around" d={around} />
    <path class="edge" d={outline} />
    {#each marks as mark}<path class="casing" d={mark} /><path class="mark" d={mark} />{/each}
  </svg>
  {#each spots as spot, i (i)}
    <button
      class={{ held: held?.nth === i }}
      aria-label={placeOf(i)}
      style:left="{spot.x}px"
      style:top="{spot.y}px"
      onpointerdown={(e) => down(e, i)}
      onpointermove={drag}
      onpointerup={up}
      onpointercancel={up}
      onkeydown={(e) => key(e, i)}
      onfocus={(e) => onkeys(e.currentTarget.matches(':focus-visible'))}
      onblur={() => onkeys(false)}
    ></button>
  {/each}
  {#if held && seen}
    <div class={['glass', { right: seen.x < GLASS + 60 && seen.y < GLASS + 60 }]} aria-hidden="true">
      <canvas bind:this={glass}></canvas>
      <svg viewBox="{seen.x - GLASS / CLOSER / 2} {seen.y - GLASS / CLOSER / 2} {GLASS / CLOSER} {GLASS / CLOSER}"><path class="fine" d={outline} /></svg>
    </div>
  {/if}
</div>

<style>
  .stage {
    position: absolute;
    inset: 0;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .stage > canvas {
    position: absolute;
  }
  .stage > svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  path {
    fill: none;
    stroke-linejoin: miter;
  }
  .around {
    fill: rgb(28 18 54 / 0.55);
    fill-rule: evenodd;
  }
  .edge {
    stroke: var(--land-edge);
    stroke-width: 2.5;
  }
  .casing {
    stroke: var(--land-edge);
    stroke-width: 13;
    stroke-linecap: square;
  }
  .mark {
    stroke: var(--land);
    stroke-width: 7;
    stroke-linecap: square;
  }
  button {
    position: absolute;
    width: 56px;
    height: 56px;
    margin: -28px;
    border-radius: var(--corner);
    cursor: grab;
    touch-action: none;
  }
  button.held {
    cursor: grabbing;
  }
  button:focus-visible {
    outline: 3px solid var(--land);
    outline-offset: -4px;
    box-shadow: inset 0 0 0 7px var(--land-edge);
  }
  .glass {
    position: absolute;
    top: 12px;
    left: 12px;
    width: 132px;
    height: 132px;
    overflow: hidden;
    background: var(--bar);
    border-radius: var(--corner-l);
    outline: 3px solid var(--land);
    pointer-events: none;
  }
  .glass.right {
    left: auto;
    right: 12px;
  }
  .glass :is(canvas, svg) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .fine {
    stroke: var(--land-edge);
    stroke-width: 1;
  }
</style>
