<script module lang="ts">
  /** Drawn on 20 by 20: strokes of 2, square ends, one colour. */
  const PATHS = {
    home: 'M2.5 9.5 10 3l7.500 6.500M4.500 8.500V17h4v-5h3v5h4V8.500',
    add: 'M10 3v14M3 10h14',
    less: 'M4 10h12',
    more: 'M10 4v12M4 10h12',
    undo: 'M8 3 3 8l5 5M3 8h9a5 5 0 0 1 0 10H8',
    redo: 'M12 3l5 5-5 5M17 8H8a5 5 0 0 0 0 10h4',
    look: 'M8.5 3a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM12.5 12.5 18 18',
    black: 'M4 2h12v16H4zM7 6h6M7 14h4',
    left: 'M7 1.5 3.5 5 7 8.5M3.5 5H11a6 6 0 1 1-6 6v1',
    right: 'M13 1.5 16.5 5 13 8.5M16.5 5H9a6 6 0 1 0 6 6v1',
    copy: 'M3 3h9v11H3zM15 6h2v11H8v-1',
    remove: 'M3 5h14M7.5 5V2.5h5V5M5 5v12.5h10V5M8.5 8.5v5.5M11.5 8.5v5.5',
    down: 'M10 2v10M5.5 7.5 10 12l4.5-4.5M2 17h16',
    back: 'M12 4l-6 6 6 6',
    next: 'M8 4l6 6-6 6',
    done: 'M3 10.5 8 15.5 17 5',
    up: 'M4 12.5l6-6 6 6',
    drop: 'M4 7.5l6 6 6-6',
    list: 'M3 4h2M8 4h9M3 10h2M8 10h9M3 16h2M8 16h9',
    night: 'M8 2.5A7.5 7.5 0 1 0 17.5 12 6 6 0 0 1 8 2.5Z',
    share: 'M10 12V2M5.5 6.5 10 2l4.5 4.5M4 9.5v8h12v-8',
    shut: 'M4.5 4.5l11 11M15.5 4.5l-11 11',
    scan: 'M2.5 7V2.5H7M13 2.5h4.5V7M17.5 13v4.5H13M7 17.5H2.5V13M2.5 10h15',
    dots: 'M3.500 10h1M9.500 10h1M15.500 10h1',
    order: 'M3 3h5.500v5.500H3zM11.500 3H17v5.500h-5.500zM3 11.500h5.500V17H3zM11.500 11.500H17V17h-5.500z',
    print: 'M5.500 7V2.500h9V7M5.500 14H2.500V7h15v7h-3M5.500 11.500h9v6h-9z',
    pen: 'M4 12.500 12.500 4l3.500 3.500L7.500 16H4zM3 18.500h14',
    type: 'M2.5 6V3h9v3M7 3v14M5 17h4M13 7h4M15 7v10M13 17h4',
    note: 'M3 3h14v10.500H9.500L6 17v-3.500H3z',
    water: 'M10 2C7 6 4.500 9 4.500 12a5.500 5.500 0 0 0 11 0C15.500 9 13 6 10 2Z',
    crop: 'M5.5 1v13.500H19M1 5.500h13.500V19',
    out: 'M10.500 3H3v14.500h12V10M9 11l8-8M12.500 2.500h5V7.500',
    corners: 'M2.5 7V2.5H7M13 2.5h4.5V7M17.5 13v4.5H13M7 17.5H2.5V13',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props();
</script>

<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
  <path d={PATHS[name]} />
  {#if name === 'black'}<path class="solid" d="M6 8.5h8v3H6z" />{/if}
</svg>

<style>
  svg {
    flex: none;
  }
  path {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: square;
    stroke-linejoin: miter;
  }
  .solid {
    fill: currentColor;
    stroke: none;
  }
</style>
