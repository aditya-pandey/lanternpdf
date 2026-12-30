<script lang="ts">
  /** Two ways to have the same pages: to read them, or to put them in order. */
  let { reading, busy = false, onread, onarrange }: { reading: boolean; busy?: boolean; onread?: () => void; onarrange?: () => void } = $props();
</script>

<div class="switch" role="group" aria-label="What to do with these pages">
  <button aria-pressed={reading} onclick={() => !reading && onread?.()}>Read</button>
  <button aria-pressed={!reading} aria-busy={busy} onclick={() => reading && onarrange?.()}>Arrange</button>
</div>

<style>
  .switch {
    isolation: isolate;
    display: flex;
    flex: none;
    gap: 2px;
    padding: 3px;
    background: var(--ticket);
    border-radius: var(--corner);
  }
  button {
    min-height: 38px;
    padding: 0 14px;
    font-weight: 600;
    position: relative;
  }
  /* The finger gets the full height, though the switch looks slimmer. */
  button::after {
    content: '';
    position: absolute;
    inset: -3px 0;
  }
  button:hover {
    background: var(--hover);
  }
  button[aria-pressed='true'] {
    background: none;
    color: var(--on-act);
  }
  /* It shoots over from what was chosen before. */
  button[aria-pressed='true']::before {
    content: '';
    position: absolute;
    z-index: -1;
    inset: 0;
    background: linear-gradient(225deg, transparent 5.9px, var(--act) 6.9px);
    animation: shoot var(--move);
  }
  button:first-child {
    --before: 100%;
  }
  @keyframes shoot {
    from {
      translate: var(--before, -100%);
    }
  }
  button[aria-busy='true'] {
    color: var(--ink-soft);
    cursor: progress;
  }
  @media (max-width: 400px) {
    button {
      padding: 0 11px;
    }
  }
  @media (max-width: 350px) {
    button {
      padding: 0 6px;
    }
  }
</style>
