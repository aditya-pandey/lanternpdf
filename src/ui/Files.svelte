<script lang="ts">
  import { dayOf, type Recent } from '../core/recent.ts';
  import { count } from '../core/words.ts';
  import Icon from './Icon.svelte';

  /** The files opened last, to go from one to the next without leaving. */
  let { all, onfile, onpick }: { all: Recent[]; onfile: (one: Recent, at: DOMRect) => void; onpick: () => void } = $props();
</script>

<div class="files" role="group" aria-label="Go to another file">
  {#each all as one (one.print)}
    <button title={one.name} onclick={(event) => onfile(one, event.currentTarget.getBoundingClientRect())}>
      <span class="name">{one.name}</span><span class="more">{dayOf(one.at)}, {count(one.pages, 'page')}</span>
    </button>
  {/each}
  <button class="pick" onclick={onpick}><Icon name="add" />Open another file</button>
</div>

<style>
  button {
    display: grid;
    width: 100%;
    min-height: 54px;
    align-content: center;
    padding: 6px 12px;
    border-radius: var(--corner);
    text-align: left;
  }
  button:hover {
    background: var(--hover);
  }
  .name {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    color: var(--ink-soft);
    font-size: 15px;
  }
  .pick {
    grid-template-columns: 20px 1fr;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    font-weight: 600;
  }
</style>
