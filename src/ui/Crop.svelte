<script lang="ts">
  import type { Crop } from '../core/recipe.ts';

  interface Props {
    /** The whole flat page. */
    picture: ImageBitmap;
    /** Null is all of it. */
    crop: Crop | null;
    onframe: (crop: Crop) => void;
    onsay: (text: string) => void;
    /** Whether a part of the frame has the keyboard. */
    onkeys: (now: boolean) => void;
  }
  let { picture, crop, onframe, onsay, onkeys }: Props = $props();

  /** Which sides each part moves: -1 is left or top, 1 is right or bottom. The first one moves the frame as it is. */
  const PARTS = [
    ['Frame', 0, 0],
    ['Top edge', 0, -1], ['Right edge', 1, 0], ['Bottom edge', 0, 1], ['Left edge', -1, 0],
    ['Top left corner', -1, -1], ['Top right corner', 1, -1], ['Bottom right corner', 1, 1], ['Bottom left corner', -1, 1],
  ] as const;
  type Part = (typeof PARTS)[number];
  const [ARM, GRIP] = [26, 48];

  let wide = $state(0);
  let tall = $state(0);
  let canvas: HTMLCanvasElement;
  $effect(() => {
    canvas.width = picture.width;
    canvas.height = picture.height;
    canvas.getContext('2d')!.drawImage(picture, 0, 0);
  });

  const now = $derived(crop ?? { x: 0, y: 0, width: 1, height: 1 });
  /** Room around the page, so that a frame at its very edge can be grabbed. */
  const margin = $derived(wide < 560 ? 26 : 36);
  const scale = $derived(Math.max(Math.min((wide - margin * 2) / picture.width, (tall - margin * 2) / picture.height), 0.001));
  const page = $derived({ width: picture.width * scale, height: picture.height * scale, left: (wide - picture.width * scale) / 2, top: (tall - picture.height * scale) / 2 });
  const box = $derived({ x: page.left + now.x * page.width, y: page.top + now.y * page.height, width: now.width * page.width, height: now.height * page.height });
  const right = $derived(box.x + box.width);
  const bottom = $derived(box.y + box.height);
  const outline = $derived(`M${box.x} ${box.y}h${box.width}v${box.height}h${-box.width}Z`);
  const around = $derived(`M${page.left} ${page.top}h${page.width}v${page.height}h${-page.width}Z${outline}`);
  const thirds = $derived([1, 2].map((n) => `M${box.x + (box.width * n) / 3} ${box.y}v${box.height}M${box.x} ${box.y + (box.height * n) / 3}h${box.width}`).join(''));
  const marks = $derived.by(() => {
    const [a, b] = [Math.min(ARM, box.width * 0.3), Math.min(ARM, box.height * 0.3)];
    const [middle, centre] = [box.x + box.width / 2, box.y + box.height / 2];
    return [
      `M${box.x} ${box.y + b}V${box.y}H${box.x + a}`, `M${right - a} ${box.y}H${right}V${box.y + b}`,
      `M${right} ${bottom - b}V${bottom}H${right - a}`, `M${box.x + a} ${bottom}H${box.x}V${bottom - b}`,
      ...(box.width > 110 ? [`M${middle - 12} ${box.y}h24`, `M${middle - 12} ${bottom}h24`] : []),
      ...(box.height > 110 ? [`M${box.x} ${centre - 12}v24`, `M${right} ${centre - 12}v24`] : []),
    ].join('');
  });

  /** Where each part can be grabbed: a corner as a square, an edge all the way between two of them. */
  const place = ([, across, down]: Part) => {
    if (!across && !down) return { x: box.x, y: box.y, width: box.width, height: box.height };
    const along = (from: number, length: number, side: number) => (side ? { at: from + (side > 0 ? length : 0) - GRIP / 2, long: GRIP } : { at: from + GRIP / 2, long: Math.max(length - GRIP, 0) });
    const [x, y] = [along(box.x, box.width, across), along(box.y, box.height, down)];
    return { x: x.at, y: y.at, width: x.long, height: y.long };
  };

  /** Moves the sides that belong to a part. A frame never gets too small to be seen. */
  function moved(from: Crop, [, across, down]: Part, x: number, y: number): Crop {
    const side = (start: number, length: number, which: number, by: number, room: number): [number, number] => {
      const least = Math.min(Math.max(0.02, 28 / room), 1);
      if (!which) return [start, length];
      if (which > 0) return [start, Math.min(Math.max(length + by, least), 1 - start)];
      const to = Math.max(Math.min(start + by, start + length - least), 0);
      return [to, start + length - to];
    };
    if (!across && !down) {
      const into = (n: number, most: number) => Math.min(Math.max(n, 0), most);
      return { ...from, x: into(from.x + x, 1 - from.width), y: into(from.y + y, 1 - from.height) };
    }
    const [left, width] = side(from.x, from.width, across, x, page.width);
    const [top, height] = side(from.y, from.height, down, y, page.height);
    return { x: left, y: top, width, height };
  }

  let held = $state<{ part: Part; pointer: number; x: number; y: number; from: Crop } | null>(null);
  function down(event: PointerEvent, part: Part) {
    if (event.button !== 0 || held) return;
    held = { part, pointer: event.pointerId, x: event.clientX, y: event.clientY, from: now };
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
  }
  function drag(event: PointerEvent) {
    if (held && event.pointerId === held.pointer) onframe(moved(held.from, held.part, (event.clientX - held.x) / page.width, (event.clientY - held.y) / page.height));
  }
  const up = (event: PointerEvent) => event.pointerId === held?.pointer && (held = null);
  const percent = (n: number) => `${Math.round(n * 100)}%`;
  function key(event: KeyboardEvent, part: Part) {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const)[event.key as 'ArrowUp'];
    if (!way || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    const by = event.shiftKey ? 12 : 1;
    const to = moved(now, part, (way[0] * by) / page.width, (way[1] * by) / page.height);
    onframe(to);
    onsay(`${part[0]}. Keeps ${percent(to.width)} of the width and ${percent(to.height)} of the height, from ${percent(to.x)} on the left and ${percent(to.y)} at the top.`);
  }
</script>

<div class="stage" bind:clientWidth={wide} bind:clientHeight={tall}>
  <canvas bind:this={canvas} aria-hidden="true" style:left="{page.left}px" style:top="{page.top}px" style:width="{page.width}px" style:height="{page.height}px"></canvas>
  <svg aria-hidden="true">
    <path class="around" d={around} />
    {#if held}<path class="thirds" d={thirds} />{/if}
    <path class="edge" d={outline} />
    <path class="casing" d={marks} /><path class="mark" d={marks} />
  </svg>
  {#each PARTS as part (part[0])}
    {const at = $derived(place(part))}
    <button
      class={{ held: held?.part === part }}
      aria-label={part[0]}
      style:left="{at.x}px"
      style:top="{at.y}px"
      style:width="{at.width}px"
      style:height="{at.height}px"
      style:cursor={part[1] && part[2] ? (part[1] === part[2] ? 'nwse-resize' : 'nesw-resize') : part[1] ? 'ew-resize' : part[2] ? 'ns-resize' : 'move'}
      onpointerdown={(e) => down(e, part)}
      onpointermove={drag}
      onpointerup={up}
      onpointercancel={up}
      onkeydown={(e) => key(e, part)}
      onfocus={(e) => onkeys(e.currentTarget.matches(':focus-visible'))}
      onblur={() => onkeys(false)}
    ></button>
  {/each}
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
  canvas {
    position: absolute;
    background: var(--paper);
  }
  svg {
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
    fill: rgb(28 18 54 / 0.62);
    fill-rule: evenodd;
  }
  .thirds {
    stroke: rgb(255 255 255 / 0.75);
    stroke-width: 1;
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
  /* It is where a part can be grabbed, not a button that gives way under the finger. */
  button,
  button:active {
    position: absolute;
    scale: none;
    transform: none;
    transition: none;
    touch-action: none;
  }
  button:focus-visible {
    outline: 3px solid var(--land);
    outline-offset: -4px;
    box-shadow: inset 0 0 0 7px var(--land-edge);
  }
</style>
