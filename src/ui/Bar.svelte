<script lang="ts">
  import Found from './Found.svelte';
  import Icon from './Icon.svelte';
  import { called } from './lender.ts';
  import type { Pen } from './pen.svelte.ts';

  /** The bar under the pages while their text is changed. Afterwards it reminds that the finished file is not downloaded yet. */
  interface Props {
    pen: Pen;
    narrow: boolean;
    ondone: () => void;
    onsave: () => void;
    /** Something changed there, and the person should see it. */
    onshow: (page: number) => void;
  }
  let { pen, narrow, ondone, onsave, onshow }: Props = $props();

  const go = (step: Promise<number | null>) => void step.then((page) => page !== null && onshow(page));
  const line = $derived(pen.open && (pen.shown ?? pen.open.line));
  const font = $derived(line && `${called(line.font)}, ${Math.round(line.size * 10) / 10}`);
  $effect(() => {
    const { note } = pen;
    if (!note || note.does) return;
    const wait = setTimeout(() => (pen.note = null), 7000);
    return () => clearTimeout(wait);
  });
  /** The line stays open while a button is pressed. */
  const stay = (event: MouseEvent) => event.preventDefault();
</script>

{#if pen.note}
  <p class="note" role="status">
    {pen.note.text}
    {#if pen.note.does}<button class="does" onmousedown={stay} onclick={() => pen.note?.does?.run()}>{pen.note.does.label}</button>{/if}
  </p>
{/if}
{#if pen.on && pen.hunt}<Found {pen} count={pen.count} {narrow} />{/if}
{#if pen.on}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="bar" onmousedown={stay}>
    <button class="button" aria-label="Undo" title="Undo" disabled={!pen.canUndo} onclick={() => go(pen.undo())}><Icon name="undo" /></button>
    <button class="button" aria-label="Redo" title="Redo" disabled={!pen.canRedo} onclick={() => go(pen.redo())}><Icon name="redo" /></button>
    {#if pen.hunt}<span class="font" role="status">{pen.busy || 'Watermarks'}</span>
    {:else if font}
      {#if !narrow}<span class="font">{font}</span>{/if}
      <button class="button" aria-label="Delete this line" title="Delete this line" onclick={() => pen.clear()}><Icon name="remove" />{#if narrow}Line{/if}</button>
    {:else}<span class="font">{narrow ? 'Tap text to change it' : 'Click the text you want to change'}</span>{/if}
    <button class="button done" onclick={ondone}><Icon name="done" />Done</button>
  </div>
{:else if !pen.edits.out}
  <button class="bar save" onclick={onsave}><Icon name="down" />Download edited PDF</button>
{/if}

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: 2px;
    min-height: 48px;
    padding: 2px;
    border-radius: 24px;
    background: var(--bar);
    color: var(--bar-ink);
    font-weight: 600;
    pointer-events: auto;
    box-shadow: var(--lift);
    animation: come var(--move);
  }
  @keyframes come {
    from {
      opacity: 0;
      transform: translateY(16px);
    }
  }
  .bar.save {
    gap: 6px;
    padding: 0 20px 0 14px;
  }
  .bar .button {
    border-radius: 22px;
  }
  .bar .button:disabled {
    opacity: 0.4;
  }
  .bar .button:hover:enabled,
  .bar.save:hover {
    background: var(--bar-hover);
  }
  .bar .done {
    background: var(--light);
    color: var(--on-light);
  }
  .bar .done:hover:enabled {
    background: var(--light-hover);
  }
  .font {
    padding: 0 10px;
    white-space: nowrap;
    font-weight: 400;
  }
  .note {
    margin: 0;
    padding: 9px 16px;
    max-width: 100%;
    background: var(--ticket);
    border-radius: var(--corner);
    outline: 2px solid var(--edge);
    text-align: center;
    text-wrap: balance;
    pointer-events: auto;
  }
  .does {
    min-height: 32px;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  @media (forced-colors: active) {
    .bar {
      outline: 2px solid Canvas;
    }
  }
</style>
