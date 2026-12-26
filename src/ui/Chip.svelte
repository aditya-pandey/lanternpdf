<script lang="ts">
  import { letter } from '../core/recipe.ts';
  /** A sheet as the sign of one source: its letter, its colour, and one to four notches in its edge. */
  let { place }: { place: number } = $props();
  const outline = $derived(
    `M0 34V0${Array.from({ length: (place % 4) + 1 }, (_, i) => 22.9 - i * 5.3).reverse().map((x) => `H${(x - 3.2).toFixed(1)}V5H${x.toFixed(1)}V0`).join('')}H26V34Z`,
  );
</script>

<span class="tag" style:color="var(--source-{place % 8})">
  <svg viewBox="0 0 26 34" aria-hidden="true"><path d={outline} /></svg>
  <b>{letter(place)}</b>
</span>

<style>
  .tag {
    position: relative;
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 34px;
  }
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  path {
    fill: currentColor;
  }
  b {
    position: relative;
    padding-top: 6px;
    color: var(--on-source);
    font-size: 17px;
    line-height: 1;
  }
</style>
