<script lang="ts">
  import type { Desk } from './desk.svelte.ts';

  let { desk, asking }: { desk: Desk; asking: NonNullable<Desk['asking']> } = $props();
  let password = $state('');
  let field: HTMLInputElement;

  const show = (dialog: HTMLDialogElement) => {
    dialog.showModal();
    return () => dialog.close();
  };
  $effect(() => {
    if (asking.wrong && !asking.busy) field.select();
  });
</script>

<dialog {@attach show} aria-labelledby="locked" oncancel={(event) => (event.preventDefault(), desk.dropLocked())}>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      void desk.unlock(password);
    }}
  >
    <h2 id="locked">This file is locked</h2>
    <p>Type the password of <b>{asking.name}</b> to read it.</p>
    <!-- svelte-ignore a11y_autofocus (the dialog asks for nothing else) -->
    <input bind:this={field} bind:value={password} type="password" autocomplete="off" aria-label="Password" aria-invalid={asking.wrong} aria-describedby="wrong" autofocus />
    <p class="wrong" id="wrong" role="alert">{asking.wrong && !asking.busy ? 'That password does not open it.' : ''}</p>
    <div class="go">
      <button type="button" class="button" onclick={() => desk.dropLocked()}>Cancel</button>
      <button class="button act" aria-disabled={asking.busy}>Open</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(400px, calc(100vw - 24px));
    padding: 24px;
    border: 0;
    border-radius: var(--corner-l);
    background: var(--ticket);
    color: var(--ink);
    outline: 2px solid var(--edge);
  }
  dialog::backdrop {
    background: rgb(28 18 54 / 0.5);
  }
  h2 {
    margin: 0 0 6px;
    font-size: 24px;
    line-height: 1.2;
  }
  p {
    margin: 0 0 14px;
    overflow-wrap: anywhere;
  }
  input {
    width: 100%;
    height: 48px;
    padding: 0 14px;
    border: 2px solid var(--edge);
    border-radius: var(--corner);
    background: var(--ticket);
    color: inherit;
    font: inherit;
    font-size: 18px;
  }
  .wrong {
    min-height: 1.4em;
    margin: 6px 0 12px;
    font-weight: 600;
  }
  .go {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
