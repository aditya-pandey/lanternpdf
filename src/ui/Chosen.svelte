<script lang="ts">
  import { COLOURS, LONGEST_NOTE, type Colour, type Marked } from '../core/marker.ts';
  import Icon from './Icon.svelte';

  /** What can be done with chosen words, or with a mark. It stands beside them. */
  interface Props {
    /** The place it belongs to, in the measure of the view, and how large that view is. */
    spot: { x: number; top: number; bottom: number };
    room: { width: number; height: number };
    /** Fingers have handles under the words, and the phone's own menu above them. */
    finger: boolean;
    mark: Marked | null;
    canMark: boolean;
    canSearch: boolean;
    canSend: boolean;
    /** Left out where nothing can be changed. */
    onedit?: () => void;
    oncopy: () => void;
    onmark: (note: boolean) => void;
    onsearch: () => void;
    onsend: () => void;
    onchange: (change: Partial<Marked>) => void;
    onremove: () => void;
    onclose: () => void;
    /** The note is to be written at once. */
    writing: boolean;
  }
  let { spot, room, finger, mark, canMark, canSearch, canSend, onedit, oncopy, onmark, onsearch, onsend, onchange, onremove, onclose, writing }: Props = $props();

  let [wide, high] = $state([0, 0]);
  const left = $derived(Math.max(8, Math.min(spot.x - wide / 2, room.width - wide - 8)));
  const top = $derived.by(() => {
    const away = finger ? 30 : 10;
    const below = spot.bottom + away;
    if (below + high <= room.height - 8) return Math.max(below, 64);
    const above = spot.top - high - 10;
    return above >= 64 ? above : Math.max(8, room.height - high - 76);
  });
  const NAMES: Record<Colour, string> = { yellow: 'Yellow', green: 'Green', pink: 'Pink', blue: 'Blue' };
  const now = (field: HTMLTextAreaElement) => {
    if (writing) field.focus({ preventScroll: true });
  };
</script>

<div class={['chosen-menu', { wait: !wide }]} role="group" aria-label={mark ? 'This mark' : 'The chosen words'} style:left="{left}px" style:top="{top}px" bind:offsetWidth={wide} bind:offsetHeight={high}>
  {#if mark}
    <div class="row">
      {#each COLOURS as colour}
        <button class="ink" aria-label={NAMES[colour]} aria-pressed={mark.colour === colour} onclick={() => onchange({ colour })}><i class={colour}></i></button>
      {/each}
      <button class="button end" aria-label="Remove the mark" title="Remove" onclick={onremove}><Icon name="remove" /></button>
      <button class="button" aria-label="Close the mark" title="Close" onclick={onclose}><Icon name="done" /></button>
    </div>
    <textarea {@attach now} rows="3" maxlength={LONGEST_NOTE} aria-label="Note" placeholder="Add a note" value={mark.note} oninput={(event) => onchange({ note: event.currentTarget.value })}></textarea>
  {:else}
    <!-- The words have to stay chosen while a button is pressed. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="row" onmousedown={(event) => event.preventDefault()}>
      <button class="button" onclick={oncopy}><Icon name="copy" />Copy</button>
      {#if onedit}<button class="button" aria-label="Change this text" title="Change this text" onclick={onedit}><Icon name="type" />{#if room.width > 480}Edit{/if}</button>{/if}
      {#if canMark}
        <button class="button" aria-label="Highlight" title="Highlight" onclick={() => onmark(false)}><Icon name="pen" />{#if room.width > 480}Highlight{/if}</button>
        <button class="button" aria-label="Add a note" title="Add a note" onclick={() => onmark(true)}><Icon name="note" /></button>
      {/if}
      {#if canSearch}<button class="button" aria-label="Find these words" title="Find in this file" onclick={onsearch}><Icon name="look" /></button>{/if}
      {#if canSend}<button class="button" aria-label="Share these words" title="Share" onclick={onsend}><Icon name="share" /></button>{/if}
    </div>
  {/if}
</div>

<style>
  .chosen-menu {
    position: absolute;
    z-index: 3;
    max-width: calc(100% - 16px);
    padding: 4px;
    background: var(--ticket);
    border-radius: var(--corner-l);
    box-shadow: var(--lift);
    animation: come var(--move);
  }
  /* Until its size is known. It can take the keyboard already. */
  .wait {
    opacity: 0;
    animation: none;
  }
  @keyframes come {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.97);
    }
  }
  .row {
    display: flex;
    align-items: center;
  }
  .button {
    padding: 0 11px;
    border-radius: 16px;
  }
  .ink {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 16px;
  }
  .ink:hover {
    background: var(--hover);
  }
  i {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: 1px solid var(--edge);
    forced-color-adjust: none;
  }
  .ink[aria-pressed='true'] i {
    outline: 3px solid var(--act);
    outline-offset: 2px;
  }
  .yellow {
    background: var(--mark-yellow);
  }
  .green {
    background: var(--mark-green);
  }
  .pink {
    background: var(--mark-pink);
  }
  .blue {
    background: var(--mark-blue);
  }
  .end {
    margin-left: 12px;
  }
  textarea {
    display: block;
    width: 100%;
    margin-top: 4px;
    padding: 8px 12px;
    border: 1px solid var(--edge);
    border-radius: 16px;
    background: var(--ticket);
    color: var(--ink);
    font: inherit;
    resize: none;
  }
  textarea::placeholder {
    color: var(--ink-soft);
    opacity: 1;
  }
</style>
