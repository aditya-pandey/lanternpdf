<script lang="ts">
  import type { Watermark } from '../engine/draft.ts';
  import Icon from './Icon.svelte';
  import type { Pen } from './pen.svelte.ts';

  /** The watermarks of the file, each with a button that takes it off. */
  interface Props {
    pen: Pen;
    count: number;
    narrow: boolean;
  }
  let { pen, count, narrow }: Props = $props();

  const TOLD = 'lantern-pdf-rights';
  /** Said once on each device. */
  function toldBefore(): boolean {
    try {
      const told = localStorage.getItem(TOLD) === 'yes';
      localStorage.setItem(TOLD, 'yes');
      return told;
    } catch {
      return false;
    }
  }
  const told = toldBefore();
  let more = $state(false);
  const likely = $derived(pen.found.filter((mark) => mark.likely));
  const others = $derived(pen.found.filter((mark) => !mark.likely));
  const picked = $derived(pen.hunt?.picked);
  const nameOf = ({ text, kind }: Watermark) => (text ? `“${text.length > 34 ? `${text.slice(0, 32).trim()}…` : text}”` : kind === 'picture' ? 'Picture' : 'Drawing');
  const pagesOf = ({ pages }: Watermark) => (pages.length === 1 ? (count === 1 ? 'On this page' : `On page ${pages[0]! + 1}`) : pages.length === count ? `On all ${count} pages` : `On ${pages.length} of ${count} pages`);
</script>

{#snippet row(mark: Watermark)}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <li onpointerenter={() => pen.light(mark)} onpointerleave={() => pen.light(null)} onfocusin={() => pen.light(mark)} onfocusout={() => pen.light(null)}>
    <span class="what"><b>{nameOf(mark)}</b> <small>{pagesOf(mark)}</small></span>
    <button class="take" aria-label="Remove {nameOf(mark)}" disabled={!!pen.busy} onclick={() => void pen.lift(mark)}><Icon name="remove" />Remove</button>
  </li>
{/snippet}

<section aria-label="Watermarks">
  {#if !pen.hunt?.found}
    <p role="status">Looking for watermarks…</p>
  {:else if picked}
    <ul>{@render row(picked)}</ul>
    <button class="other" onclick={() => pen.drop()}>Not this one</button>
  {:else}
    {#if likely.length}
      <ul>{#each likely as mark (mark)}{@render row(mark)}{/each}</ul>
    {:else}
      <p>{pen.edits.done.some((s) => s.off) ? 'No other watermark found.' : 'No watermark found.'} {narrow ? 'Tap' : 'Click'} one on the page if you see it.</p>
    {/if}
    {#if others.length}
      <button class="other" aria-expanded={more} onclick={() => (more = !more)}><Icon name={more ? 'up' : 'drop'} />Also repeated on the pages: {others.length}</button>
      {#if more}<ul>{#each others as mark (mark)}{@render row(mark)}{/each}</ul>{/if}
    {/if}
  {/if}
  {#if !told}<p class="rights">For files you have the right to change.</p>{/if}
</section>

<style>
  section {
    box-sizing: border-box;
    width: min(420px, 100%);
    max-height: min(42vh, 340px);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 6px;
    background: var(--ticket);
    color: var(--ink);
    border-radius: var(--corner);
    outline: 2px solid var(--edge);
    pointer-events: auto;
    box-shadow: var(--lift);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 4px 4px 12px;
    border-radius: var(--corner-s);
  }
  .what {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    font-size: 13px;
    color: var(--ink-soft);
  }
  button {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    border-radius: 22px;
    font-weight: 600;
  }
  .take {
    padding: 0 16px 0 12px;
    background: var(--act);
    color: var(--on-act);
  }
  .take:disabled {
    opacity: 0.5;
  }
  .other {
    width: 100%;
    padding: 0 12px;
    font-weight: 400;
  }
  p {
    margin: 0;
    padding: 10px 12px;
  }
  .rights {
    padding-top: 4px;
    font-size: 13px;
    color: var(--ink-soft);
  }
</style>
