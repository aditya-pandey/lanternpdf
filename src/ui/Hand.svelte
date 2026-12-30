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
  const came = performance.now();
  function click(event: MouseEvent) {
    if (!event.detail || before.at > came || !isSecond()) return;
    event.stopPropagation();
    if (only) desk.look(only, false);
  }
</script>

<div class={['hand on-bar', { narrow }]} role="toolbar" tabindex="-1" aria-label="Lifted pages" onclickcapture={click}>
  <p><strong>{count(desk.hand.size, 'page')} lifted</strong> <span>{desk.placing === null ? 'Choose a gap to place' : 'Arrows, then Enter'}</span></p>
  <div>
    {#if only}
      <button onclick={() => desk.look(only, false)}><Icon name="look" />Look closer</button>
      <button onclick={() => desk.look(only, true)}><Icon name="black" />Black out</button>
    {/if}
    <button onclick={() => desk.turn(270)}><Icon name="left" />Turn left</button>
    <button onclick={() => desk.turn(90)}><Icon name="right" />Turn right</button>
    <button onclick={() => desk.copy()}><Icon name="copy" />Copy</button>
    <button onclick={() => desk.remove()}><Icon name="remove" />Remove</button>
    <button onclick={() => desk.putBack()}><Icon name="down" />Put back</button>
  </div>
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
  .narrow {
    inset: auto 8px 8px;
    width: auto;
    flex-direction: column;
    align-items: stretch;
    padding: 4px;
  }
  .narrow p {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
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
  /* In a low window one row of buttons, so the pages stay in view. Where they do not fit beside the words, those go above. */
  @media (max-height: 480px) {
    .narrow {
      flex-flow: row wrap;
      align-items: center;
    }
    .narrow p {
      flex: 1 0 min-content;
      justify-content: flex-start;
      gap: 0 10px;
      padding: 0 6px;
      font-size: 15px;
    }
    .narrow div {
      flex: 99 1 auto;
      min-width: 0;
      flex-wrap: nowrap;
      justify-content: flex-start;
      overflow-x: auto;
      scrollbar-width: none;
    }
    .narrow button {
      flex: 1 0 auto;
      min-width: 44px;
      letter-spacing: -0.02em;
    }
  }
  /* Seven words do not fit beside each other on a phone held upright. */
  @media (max-width: 480px) and (max-height: 480px) {
    .narrow div {
      flex-wrap: wrap;
    }
    .narrow button {
      flex-basis: 25%;
    }
  }
</style>
