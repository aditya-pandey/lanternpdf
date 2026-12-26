<script lang="ts">
  import { count } from '../core/words.ts';
  import type { Book } from './book.svelte.ts';
  import Icon from './Icon.svelte';

  let { book, onwords, onstep, onclose }: { book: Book; onwords: (words: string) => void; onstep: (by: 1 | -1) => void; onclose: () => void } = $props();
  let field: HTMLInputElement;
  // svelte-ignore state_referenced_locally (typing goes on from what was looked for last)
  let typed = $state(book.query);

  /** Again pressed: what stands there is ready to be typed over. */
  export function take() {
    field.focus();
    field.select();
  }
  let wait = 0;
  function type() {
    clearTimeout(wait);
    wait = window.setTimeout(() => onwords(typed), book.leaves.length > 40 ? 180 : 60);
  }
  $effect(() => {
    take();
    return () => clearTimeout(wait);
  });
  function key(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      clearTimeout(wait);
      if (typed !== book.query) onwords(typed);
      else onstep(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }

  const all = $derived(book.leaves.length);
  const found = $derived(book.hits.length);
  const note = $derived.by(() => {
    if (!book.query.trim() || book.searching) return '';
    if (book.blank === all) return `${all === 1 ? 'This page is a picture' : 'These pages are pictures'}, as in a scan. There are no words to find.`;
    if (book.blank) return `${count(book.blank, 'page')} ${book.blank === 1 ? 'is a picture' : 'are pictures'} and cannot be searched.`;
    return '';
  });
  const result = $derived.by(() => {
    if (!book.query.trim()) return '';
    if (found) return `${book.nth + 1} of ${found.toLocaleString('en')}${book.many ? '+' : ''}`;
    return book.searching ? `Page ${book.searched + 1}…` : book.blank === all ? '' : 'Not found';
  });
</script>

<div class="find" role="search">
  <div class="row">
    <input bind:this={field} bind:value={typed} oninput={type} onkeydown={key} type="text" inputmode="search" enterkeyhint="search" aria-label="Find in this file" placeholder="Find words" spellcheck="false" autocomplete="off" autocapitalize="off" />
    <span class="result" role="status">{result}</span>
    <button class="button" aria-label="The one before" aria-disabled={!found} onclick={() => onstep(-1)}><Icon name="up" /></button>
    <button class="button" aria-label="The next one" aria-disabled={!found} onclick={() => onstep(1)}><Icon name="drop" /></button>
    <button class="button" aria-label="Close search" onclick={onclose}><Icon name="shut" /></button>
  </div>
  {#if note}<p role="status">{note}</p>{/if}
</div>

<style>
  .find {
    background: var(--ticket);
    border-radius: var(--corner);
    outline: 2px solid var(--act);
    overflow: hidden;
  }
  .row {
    display: flex;
    align-items: center;
  }
  input {
    flex: 1;
    min-width: 0;
    height: 44px;
    padding: 0 8px 0 14px;
    border: 0;
    outline: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 17px;
  }
  input::placeholder {
    color: var(--ink-soft);
    opacity: 1;
  }
  .result {
    white-space: nowrap;
    padding-right: 6px;
    color: var(--ink-soft);
  }
  .button {
    padding: 0;
    min-width: 40px;
  }
  .button:focus-visible {
    outline-offset: -3px;
  }
  p {
    margin: 0;
    padding: 2px 14px 10px;
    text-wrap: balance;
  }
</style>
