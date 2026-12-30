<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { files } from '../core/recipe.ts';
  import { inUnits, limitName, readSize, type Unit } from '../core/words.ts';
  import type { Desk } from './desk.svelte.ts';

  let { desk }: { desk: Desk } = $props();
  const PRESETS = [null, 200_000, 2_000_000];
  /** What Custom starts from, so there is never a choice without a size. */
  const START = 500_000;

  const limit = $derived(desk.table.job.limit);
  const several = $derived(files(desk.table).length > 1);
  /** The last size of someone's own. It may well be the same as a preset. */
  let typed = $state<number | null>(null);
  const own = $derived(limit !== null && (limit === typed || !PRESETS.includes(limit)));
  const shown = $derived(inUnits(limit ?? START));
  /** A unit that was chosen before the number makes sense with it. */
  let picked = $state<Unit | null>(null);
  const unit = $derived(picked ?? shown.unit);
  let field = $state<HTMLInputElement>();
  let list = $state<HTMLSelectElement>();

  /** Shows the limit as it is, whatever was typed. */
  function settle() {
    desk.sizeUnclear = false;
    picked = null;
    if (field) field.value = shown.number;
    // The menu may be back at the unit it was drawn with, and then nothing draws it again.
    if (list) list.value = shown.unit;
  }
  $effect(() => {
    void limit;
    untrack(settle);
  });

  function choose(to: number | null) {
    typed = null;
    desk.keepUnder(to);
    settle();
  }
  function custom() {
    typed = START;
    if (PRESETS.includes(limit)) desk.keepUnder(START);
    // The field opens below the choices, where the end of the ticket may hide it.
    void tick().then(() => field?.closest('fieldset')?.scrollIntoView({ block: 'nearest' }));
  }
  function commit() {
    if (!field) return;
    const size = readSize(field.value, unit);
    if (size === null) return void (desk.sizeUnclear = true);
    typed = size;
    if (size !== limit) desk.keepUnder(size);
    settle();
  }
  /** On the way from the number to its unit, 5 is not a mistake yet. */
  function leave(event: FocusEvent & { currentTarget: HTMLElement }) {
    const inside = event.currentTarget.contains(event.relatedTarget as Node | null);
    if (!inside || (field && readSize(field.value, unit) !== null)) commit();
  }
</script>

<fieldset>
  <legend>{several ? 'Largest size of each PDF' : 'Largest size'}</legend>
  <div class="choices">
    {#each PRESETS as preset (preset)}
      <label class={{ on: !own && limit === preset }}>
        <input type="radio" name="size" checked={!own && limit === preset} onchange={() => choose(preset)} /><span>{preset ? limitName(preset) : 'Any'}</span>
      </label>
    {/each}
    <label class={{ on: own }}><input type="radio" name="size" checked={own} onchange={custom} /><span>Custom</span></label>
  </div>
  {#if own}
    <div class="own" onfocusout={leave}>
      <input
        type="text"
        inputmode="decimal"
        autocomplete="off"
        aria-label="Largest size"
        aria-invalid={desk.sizeUnclear}
        aria-describedby={desk.sizeUnclear ? 'size-unclear' : undefined}
        bind:this={field}
        value={shown.number}
        onfocus={(e) => e.currentTarget.select()}
        oninput={() => desk.outdate()}
        onkeydown={(e) => e.key === 'Enter' && commit()}
      />
      <select aria-label="Unit" bind:this={list} value={unit} onchange={(e) => ((picked = e.currentTarget.value as Unit), desk.outdate(), commit())}>
        <option>KB</option>
        <option>MB</option>
      </select>
    </div>
  {/if}
  <!-- One takes the place of the other, so nothing below moves away from under a finger. -->
  {#if own && desk.sizeUnclear}
    <p id="size-unclear" role="alert">Type a number of 10 KB or more, like 500. It is still {limitName(limit!)}.</p>
  {:else if limit}
    <small>Only pictures and scans get softer, and only as much as needed.</small>
  {/if}
</fieldset>

<style>
  fieldset {
    margin: 0;
    padding: 14px 0;
    border: 0;
    min-width: 0;
  }
  legend {
    float: left;
    margin: 0 0 6px;
    padding: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--ink-soft);
  }
  .choices {
    clear: both;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 3px;
    background: var(--table);
    border-radius: var(--corner);
  }
  label {
    position: relative;
    display: grid;
    flex: 1 0 auto;
    min-width: 44px;
    min-height: 44px;
    cursor: pointer;
    white-space: nowrap;
    border-radius: var(--corner);
  }
  label span {
    display: grid;
    place-items: center;
    padding: 0 8px;
  }
  label:hover {
    background: var(--hover);
  }
  label.on,
  label.on:hover {
    background: linear-gradient(225deg, transparent 5.9px, var(--act) 6.9px);
    color: var(--on-act);
    font-weight: 600;
  }
  /* The whole field is the target. */
  label input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  label input:focus-visible + span {
    position: relative;
    z-index: 1;
    border-radius: var(--corner);
    outline: 3px solid var(--ink);
    outline-offset: 1px;
  }
  .own {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
  .own input,
  .own select {
    min-width: 0;
    min-height: 44px;
    padding: 0 10px;
    font: inherit;
    font-size: 17px;
    color: inherit;
    background: var(--ticket);
    border: 1px solid var(--edge);
    border-radius: var(--corner);
  }
  .own input {
    flex: 1;
    text-align: right;
  }
  .own input[aria-invalid='true'] {
    border-color: var(--ink);
    border-width: 2px;
  }
  /* Safari draws round corners on its own list button. */
  .own select {
    appearance: none;
    padding-right: 28px;
    background:
      linear-gradient(45deg, transparent 50%, var(--ink) 50%) right 15px center / 5px 5px no-repeat,
      linear-gradient(-45deg, transparent 50%, var(--ink) 50%) right 10px center / 5px 5px no-repeat,
      var(--ticket);
  }
  p,
  small {
    display: block;
    margin: 6px 0 0;
    font-size: 14px;
    line-height: 1.3;
  }
  small {
    color: var(--ink-soft);
  }
</style>
