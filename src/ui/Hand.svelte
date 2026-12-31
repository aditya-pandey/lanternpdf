<script module lang="ts">
  // The bar can come up right under the pointer. The second click of a double click on a page must not press what is there.
  let [before, last] = [{ x: 0, y: 0, at: 0 }, { x: 0, y: 0, at: 0 }];
  window.addEventListener('pointerdown', ({ clientX: x, clientY: y }) => ([before, last] = [last, { x, y, at: performance.now() }]), true);
  const isSecond = () => last.at - before.at < 500 && Math.hypot(last.x - before.x, last.y - before.y) < 16;
</script>

<script lang="ts">
  import { count } from '../core/words.ts';
  import type { Desk } from './desk.svelte.ts';
  import Icon from './Icon.svelte';
  let { desk, narrow }: { desk: Desk; narrow: boolean } = $props();
  const only = $derived(desk.hand.size === 1 ? [...desk.hand][0]! : null);
  const picture = $derived(only && desk.canAdjust(desk.pageItems.find((p) => p.id === only)!));
  const came = performance.now();
  function click(event: MouseEvent) {
    if (!event.detail || before.at > came || !isSecond()) return;
    event.stopPropagation();
    if (only) desk.look(only, false);
  }
</script>

<div class={['hand on-bar', { narrow, one: only }]} role="toolbar" tabindex="-1" aria-label="Lifted pages" onclickcapture={click}>
  <p><strong>{count(desk.hand.size, 'page')} lifted</strong> <span>{desk.placing === null ? 'Choose a gap to place' : 'Arrows, then Enter'}</span></p>
  <div>
    {#if only}
      <button onclick={() => desk.look(only, false)}><Icon name="look" />Look closer</button>
      <button onclick={() => desk.look(only, true)}><Icon name="black" />Black out</button>
      {#if picture}<button onclick={() => desk.crop([only])}><Icon name="crop" />Crop</button>{/if}
    {/if}
    <button onclick={() => desk.turn(270)}><Icon name="left" />Turn left</button>
    <button onclick={() => desk.turn(90)}><Icon name="right" />Turn right</button>
    <button onclick={() => desk.copy()}><Icon name="copy" />Duplicate</button>
    <button onclick={() => desk.remove()}><Icon name="remove" />Remove</button>
    <button onclick={() => desk.putBack()}><Icon name="down" />Put back</button>
  </div>
  <button class="new" aria-label="New PDF with {count(desk.hand.size, 'page')}" title="Save only the lifted pages as a new PDF" aria-disabled={desk.work.state === 'working'} onclick={() => void desk.make(true)}><Icon name="out" />New PDF</button>
</div>

<style>
  .hand {
    position: absolute;
    /* Centred by its margins. Moved over by half, it would never get more than half the room. */
    inset: auto 8px 20px;
    z-index: 4;
    display: flex;
    align-items: center;
    width: fit-content;
    margin: 0 auto;
    padding: 5px;
    background: var(--bar);
    color: var(--bar-ink);
    border-radius: var(--corner);
    outline: 2px solid var(--table);
    box-shadow: var(--lift);
  }
  p {
    margin: 0;
    padding: 0 12px 0 13px;
    white-space: nowrap;
    line-height: 1.25;
  }
  strong {
    display: block;
    font-weight: 600;
  }
  span {
    font-size: 14px;
  }
  div div {
    display: flex;
    flex-wrap: wrap;
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-width: 64px;
    min-height: 60px;
    padding: 0 8px;
    font-size: 15px;
    line-height: 1.2;
    white-space: nowrap;
  }
  button:hover {
    background: var(--bar-hover);
  }
  .new {
    align-self: stretch;
    margin-left: 5px;
    padding: 0 14px;
    background: var(--light);
    color: var(--on-light);
    border-radius: var(--corner);
    font-weight: 600;
  }
  .new:hover {
    background: var(--light-hover);
  }
  .narrow {
    inset: auto 8px 8px;
    width: auto;
    flex-direction: column;
    align-items: stretch;
    padding: 4px;
  }
  .narrow .new {
    position: absolute;
    top: 4px;
    right: 4px;
    flex-direction: row;
    gap: 6px;
    margin: 0;
    padding: 0 14px;
  }
  .narrow p {
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 44px;
    padding: 3px 11px 0;
    line-height: 1.2;
  }
  .narrow div {
    justify-content: space-between;
  }
  .narrow button {
    flex: 1 0 25%;
    min-width: min-content;
    min-height: 44px;
    padding: 0 2px;
    gap: 0;
    font-size: 14px;
  }
  /* Five fit beside each other. One left over in a row of its own looks lost. */
  .narrow:not(.one) div button {
    flex-basis: 18%;
    padding: 0 1px;
    letter-spacing: -0.02em;
  }
  /* In a low window everything in one row, so the pages stay in view. The words give way, and a name may take two lines. */
  @media (min-width: 481px) and (max-height: 480px) {
    .narrow {
      flex-direction: row;
    }
    .narrow p {
      position: absolute;
      width: 1px;
      height: 1px;
      min-height: 0;
      padding: 0;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .narrow div {
      flex: 1;
      min-width: 0;
      flex-wrap: nowrap;
      container-type: inline-size;
    }
    .narrow button {
      flex: 1 0 44px;
      min-height: 62px;
      padding: 4px 1px;
      line-height: 1.1;
      white-space: normal;
      letter-spacing: -0.02em;
    }
    .narrow .new {
      position: static;
      flex: 0 0 54px;
      flex-direction: column;
      gap: 0;
      margin-left: 4px;
    }
  }
  /* Where some names take two lines, the signs above them still stand in one line. */
  @container (max-width: 539px) {
    .one button {
      justify-content: flex-start;
    }
  }
  /* On a small phone held upright the hint gives way. */
  @media (max-width: 480px) and (max-height: 480px) {
    .narrow span {
      display: none;
    }
  }
</style>
