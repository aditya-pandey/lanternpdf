<script lang="ts">
  import { untrack } from 'svelte';
  import { example, pick, spelled } from '../core/pick.ts';
  import type { Desk } from './desk.svelte.ts';
  import Icon from './Icon.svelte';

  let { desk, narrow, onpicked, onclose }: { desk: Desk; narrow: boolean; onpicked: (pages: string[]) => void; onclose: () => void } = $props();
  /** What is lifted already is there to be changed. */
  const lifted = untrack(() => spelled(desk.table, desk.hand));
  let text = $state(lifted);
  let problem = $state('');
  let field: HTMLInputElement;

  function submit(event: Event) {
    event.preventDefault();
    // One of two copies has the number of both. Untouched, the field means what is lifted.
    if (lifted && text === lifted && desk.hand.size) return onpicked([...desk.hand]);
    const found = pick(desk.table, text);
    if ('ids' in found) return onpicked(found.ids);
    problem = found.problem;
    field.focus();
  }
  function key(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onclose();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape closes it from any of its parts) -->
<form class={['pick', { narrow }]} aria-label="Pick pages" onsubmit={submit} onkeydown={key}>
  <label for="pick-pages">{narrow ? 'Tap pages or type numbers' : 'Click pages, or type their numbers'}</label>
  <input
    id="pick-pages"
    type="text"
    autocomplete="off"
    autocapitalize="characters"
    autocorrect="off"
    spellcheck="false"
    enterkeyhint="done"
    placeholder={example(desk.table)}
    aria-invalid={!!problem}
    aria-describedby={problem ? 'pick-problem' : undefined}
    bind:this={field}
    bind:value={text}
    oninput={() => (problem = '')}
    onfocus={(e) => e.currentTarget.select()}
  />
  <button class="button act">Pick</button>
  <button class="button shut" type="button" aria-label="Close" onclick={onclose}><Icon name="shut" /></button>
  {#if problem}<p id="pick-problem" role="alert">{problem}</p>{/if}
</form>

<style>
  .pick {
    position: absolute;
    inset: auto 12px 20px;
    z-index: 4;
    display: grid;
    grid-template-columns: auto minmax(0, 240px) auto auto;
    align-items: center;
    gap: 4px 8px;
    width: fit-content;
    margin: 0 auto;
    padding: 6px 6px 6px 16px;
    background: var(--ticket);
    color: var(--ink);
    border-radius: var(--corner);
    outline: 2px solid var(--edge);
    box-shadow: var(--lift);
  }
  label {
    margin-right: 4px;
  }
  input {
    width: 100%;
    min-width: 0;
    height: 44px;
    padding: 0 12px;
    border: 2px solid var(--edge);
    border-radius: var(--corner);
    background: var(--ticket);
    color: var(--ink);
    /* Smaller, and a phone zooms in on it. */
    font: inherit;
    font-size: 16px;
  }
  input::placeholder {
    color: var(--ink-soft);
    opacity: 1;
  }
  input[aria-invalid='true'] {
    border-color: var(--ink);
  }
  .shut {
    width: 44px;
    padding: 0 12px;
  }
  p {
    grid-column: 1 / -1;
    margin: 0;
    padding: 2px 0 6px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .narrow {
    inset: auto 8px 8px;
    grid-template-columns: minmax(0, 1fr) auto;
    width: auto;
    padding: 4px 8px 8px 12px;
  }
  .narrow .shut {
    grid-area: 1 / 2;
    justify-self: end;
  }
  /* A low window has no room for a second row. The field shows an example. */
  @media (max-height: 480px) {
    .pick {
      grid-template-columns: minmax(0, 1fr) auto auto;
      width: auto;
      max-width: 440px;
      padding: 6px;
    }
    .narrow .shut {
      grid-area: auto;
    }
    label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    p {
      padding: 0 6px 2px;
    }
  }
</style>
