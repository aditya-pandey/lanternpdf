<script lang="ts">
  import { files, isBlackedOut, willScrub } from '../core/recipe.ts';
  import { alsoPictures, changes, count, filesOn, losses, sentence, size, sizeNote, type Line } from '../core/words.ts';
  import type { Desk } from './desk.svelte.ts';
  import Chip from './Chip.svelte';
  import { still } from './motion.ts';
  import Icon from './Icon.svelte';
  import SizeChoice from './SizeChoice.svelte';

  let { desk, onlift, onpick }: { desk: Desk; onlift: (pages: string[]) => void; onpick: () => void } = $props();
  const main = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl';
  const KEYS = [
    ['Arrows', 'Move between pages'],
    ['Space', 'Lift a page'],
    ['P', 'Pick pages by number'],
    ['M, then Enter', 'Choose a gap, then place'],
    ['C', 'Cut before this page, or join'],
    ['R', 'Turn right'],
    ['L', 'Look closer'],
    ['B, up close', 'Black out with the arrows'],
    ['Delete', 'Remove'],
    [`${main} Z`, 'Undo'],
    [`${main} S`, 'Export, then save'],
  ] as const;

  let open = $state(false);
  let sure = $state(false);
  let pull: HTMLButtonElement;

  /** On a phone the open ticket covers the table, so it steps aside to show what was lifted. */
  const lift = (pages: string[]) => {
    desk.lift(pages);
    if (open) pull.focus();
    open = false;
    onlift(pages);
  };
  /** Puts the open ticket down on a phone. Returns false when it does not lie over the table. */
  export function shut(): boolean {
    if (!open || !pull.checkVisibility()) return false;
    pull.focus();
    open = false;
    return true;
  }

  /** A streak of light over the button that was pressed. Another button takes its place at once, so there it goes on from where it was. */
  let lit = -Infinity;
  function streak(node: HTMLElement) {
    const gone = performance.now() - lit;
    if (gone > 240 || still.matches) return;
    node.animate([{ backgroundPosition: '-150% 0' }, { backgroundPosition: '250% 0' }], { duration: 240, pseudoElement: '::after' }).currentTime = gone;
  }
  function make(node: HTMLElement) {
    lit = performance.now();
    streak(node);
    void desk.make();
  }
  const lines = $derived(changes(desk.table));
  const outputs = $derived(files(desk.table).length);
  /** Next to the button for the lifted pages, this one has to say that it means all of them. */
  const all = $derived(desk.hand.size > 0 && desk.hand.size < desk.pageItems.length);
  const warnings = $derived(losses(desk.table));
  const forced = $derived(isBlackedOut(desk.table));
  const work = $derived(desk.work);
  const blackouts = $derived(work.state === 'ready' ? work.files.reduce((sum, f) => sum + f.blackouts, 0) : 0);
  const also = $derived(work.state === 'ready' ? alsoPictures(desk.table, work.files.flatMap((f) => f.pictures)) : '');
  const total = $derived(work.state === 'ready' ? work.files.reduce((sum, f) => sum + f.size, 0) : 0);
  const notes = $derived(work.state === 'ready' ? sizeNote(work.files, desk.table.job.limit) : []);
  const missed = $derived(work.state === 'ready' && work.files.some((f) => !f.fits));
  const stage = $derived.by(() => {
    if (work.state !== 'working') return '';
    if (work.what === 'Checking') return 'Checking the result';
    if (work.what === 'Shrinking') return `Making the pictures smaller${work.of > 1 ? `, file ${Math.floor(work.done) + 1} of ${work.of}` : ''}`;
    return `Building page ${Math.min(work.done + 1, work.of)} of ${work.of}`;
  });
</script>

{#snippet row(line: Line)}
  <li>
    {#if line.pages.length}<button onclick={() => lift(line.pages)} title="Lift these pages">{line.text}</button>{:else}{line.text}{/if}
  </li>
{/snippet}

<aside class={['nick', { open, under: desk.hand.size }]} aria-label="Job ticket" inert={!!desk.book || !!desk.scanning || desk.atHome}>
  <button class="pull" bind:this={pull} aria-expanded={open} onclick={() => (open = !open)}>{#if open}Close ticket{:else if warnings.length}<span class="words"><span class="words">{'Job ticket, '}</span>{count(warnings.length, 'warning')}</span>{:else}<span class="words">Job ticket</span>{/if}<Icon name={open ? 'drop' : 'up'} /></button>

  <div class="body">
    <!-- First, because a long list of files would push it out of sight. -->
    {#if warnings.length}
      <section class="heed">
        <h2>Before you export</h2>
        <ul class="lines">{#each warnings as line}{@render row(line)}{/each}</ul>
      </section>
    {/if}

    <section>
      <h2>Your files</h2>
      <ul class="sources">
        {#each filesOn(desk.table) as { place, name, pages } (place)}
          <li>
            <button disabled={!pages.length} onclick={() => lift(pages)} title="Lift these pages">
              <Chip {place} />
              <span class="name">{name}</span>
              <span class="number">{pages.length}</span>
            </button>
          </li>
        {/each}
      </ul>
      {#if desk.pageItems.length > 1}<button class="by-number" onclick={() => ((open = false), onpick())}>Pick pages by number</button>{/if}
    </section>

    <section>
      <h2>Changes</h2>
      <ul class="lines">
        {#each lines as line (line.text)}
          {@render row(line)}
        {:else}
          <li class="quiet">None yet</li>
        {/each}
      </ul>
      <div class="steps">
        <button class={['button', { off: !desk.canUndo }]} aria-disabled={!desk.canUndo} onclick={() => desk.undo()}><Icon name="undo" />Undo</button>
        <button class={['button', { off: !desk.canRedo }]} aria-disabled={!desk.canRedo} onclick={() => desk.redo()}><Icon name="redo" />Redo</button>
      </div>
    </section>

    <SizeChoice {desk} />

    <section>
      <label class="scrub">
        <input type="checkbox" checked={willScrub(desk.table)} disabled={forced} onchange={(e) => desk.setJob({ scrub: e.currentTarget.checked })} />
        <span>
          Remove hidden data
          <small>{forced ? 'Always on when something is blacked out' : 'Names on comments, camera location, files pinned to a page'}</small>
          <small>Title and author never carry over</small>
        </span>
      </label>
    </section>

    <details class="keys">
      <summary>Keys</summary>
      <dl>
        {#each KEYS as [key, does] (key)}<dt>{key}</dt><dd>{does}</dd>{/each}
      </dl>
    </details>

    <section class="clear">
      {#if sure}
        <p>This also clears undo.</p>
        <button onclick={() => (sure = false)}>Keep it</button>
        <button onclick={() => (desk.clear(), (sure = false))}>Clear all pages</button>
      {:else}
        <button onclick={() => ((sure = true), (desk.said = 'This also clears undo.'))}>Clear all pages</button>
      {/if}
    </section>
  </div>

  <footer class="on-violet nick">
    {#if work.state === 'working'}
      <p>{stage}</p>
      {#if work.done}<progress max={work.of} value={work.done}></progress>{:else}<progress></progress>{/if}
      <button class="button main nick" {@attach streak} onclick={() => desk.cancel()}>Stop</button>
    {:else if work.state === 'ready'}
      <p class={['result', { missed }]}>
        <strong>{size(total)}{#if work.files.length > 1}{' '}<small>in {count(work.files.length, 'file')}</small>{/if}</strong>
        {work.saved ?? (missed ? notes[0] : desk.apart ? `New PDF with ${count(work.files[0]!.pages, 'page')}, built and checked.` : `${count(work.files.length, 'file')} built and checked.`)}
        {#each missed && !work.saved ? notes.slice(1) : notes as note}<span>{note}</span>{/each}
        {#if blackouts}<span>{count(blackouts, 'black-out')} checked: solid black, no text behind {blackouts === 1 ? 'it' : 'them'}.</span>{/if}
        {#if also}<span>{also}</span>{/if}
      </p>
      <button class={['button', 'main', 'nick', { missed }]} {@attach streak} onclick={() => desk.save()}>{desk.saving && desk.host.share ? 'One moment' : work.saved ? 'Save again' : missed ? 'Save anyway' : 'Save'}</button>
      {#if desk.host.share}<button class="button share" onclick={() => desk.share()}><Icon name="share" />Share</button>{/if}
    {:else}
      <p>{outputs ? sentence(desk.table) : 'No pages left. Undo brings them back.'}</p>
      <button class={['button', 'main', 'nick', { off: !outputs }]} aria-disabled={!outputs} onclick={(e) => make(e.currentTarget)}>Export {outputs > 1 ? `${outputs} PDFs` : all ? 'all pages' : 'PDF'}</button>
    {/if}
    <small>{work.state === 'ready' && desk.host.share ? 'It leaves this device only when you share it' : 'Nothing leaves this device'}</small>
    {#if desk.kept !== 'yes'}<small>These pages are not kept when you close</small>{/if}
  </footer>
</aside>

<style>
  aside {
    display: flex;
    flex-direction: column;
    width: 316px;
    height: calc(100% - 24px);
    margin: 12px 12px 12px 0;
    overflow: hidden;
    --cut: 0px;
    --fill: var(--ticket);
    border-radius: var(--corner);
  }
  .pull {
    display: none;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 20px 16px;
  }
  section {
    padding: 14px 0;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 600;
    color: var(--ink-soft);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .sources button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 0 8px;
    min-height: 48px;
    text-align: left;
  }
  .sources button:hover:not(:disabled),
  .by-number:hover,
  .lines button:hover {
    background: var(--hover);
  }
  .sources button:disabled {
    color: var(--ink-soft);
    cursor: default;
  }
  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .number {
    color: var(--ink-soft);
  }
  .lines li {
    min-height: 32px;
    line-height: 1.3;
    padding: 5px 0;
    overflow-wrap: anywhere;
  }
  .by-number,
  .lines button {
    min-height: 44px;
    margin: -5px -8px;
    padding: 0 8px;
    text-align: left;
    text-decoration: underline;
    text-decoration-color: var(--edge);
    text-underline-offset: 4px;
  }
  .quiet {
    color: var(--ink-soft);
  }
  .steps {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
  .steps button {
    flex: 1;
    background: var(--table);
  }
  .steps button:hover:not(.off) {
    background: var(--hover);
  }
  .steps .off {
    background: none;
  }
  .scrub {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    min-height: 44px;
    cursor: pointer;
  }
  .scrub input {
    flex: none;
    width: 22px;
    height: 22px;
    margin: 0;
    accent-color: var(--act);
  }
  small {
    display: block;
    font-size: 14px;
    color: var(--ink-soft);
  }
  .keys summary {
    min-height: 44px;
    line-height: 44px;
    cursor: pointer;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 16px;
    margin: 0 0 8px;
  }
  dt {
    font-weight: 600;
  }
  dd {
    margin: 0;
    color: var(--ink-soft);
  }
  @media (hover: none) {
    .keys {
      display: none;
    }
  }
  .clear {
    padding-bottom: 0;
  }
  .clear p {
    margin: 0 0 6px;
  }
  .clear button {
    min-width: 44px;
    min-height: 44px;
    margin-right: 16px;
    text-decoration: underline;
    text-decoration-color: var(--edge);
    text-underline-offset: 4px;
  }

  /* The tile of the logo: what goes out, and the one button that does it. */
  footer {
    margin: 8px;
    padding: 18px 16px 14px;
    --cut: 18px;
    --fill: var(--violet);
    color: var(--on-violet);
    border-radius: var(--corner);
  }
  footer p {
    margin: 0 0 14px;
    font-size: 19px;
    line-height: 1.25;
    text-wrap: pretty;
  }
  .result span {
    display: block;
    margin-top: 4px;
    font-size: 15px;
  }
  .result strong {
    display: block;
    margin-bottom: 4px;
    font-size: 52px;
    line-height: 1;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--light);
  }
  .missed strong {
    color: var(--on-violet);
  }
  .result strong small {
    display: inline;
    font-size: 19px;
    letter-spacing: 0;
    color: inherit;
  }
  footer small {
    color: var(--on-violet-soft);
  }
  .main {
    width: 100%;
    min-height: 54px;
    margin-bottom: 10px;
    --cut: 14px;
    --fill: var(--light);
    position: relative;
    color: var(--on-light);
    font-size: 19px;
  }
  .main:hover {
    --fill: var(--light-hover);
  }
  .main::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(115deg, transparent 35%, rgb(255 255 255 / 0.85) 50%, transparent 65%) -150% 0 / 60% 100% no-repeat;
    clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, 0 100%);
    pointer-events: none;
  }
  .main.missed {
    background: none;
    border: 2px solid var(--on-violet);
    color: var(--on-violet);
  }
  .main.missed:hover {
    background: var(--violet-deep);
  }
  .share {
    width: 100%;
    min-height: 54px;
    margin-bottom: 10px;
    border: 2px solid var(--on-violet);
    color: var(--on-violet);
    font-size: 19px;
  }
  .share:hover {
    background: var(--violet-deep);
  }
  .main.off,
  .main.off:hover {
    background: none;
    border: 2px dashed var(--on-violet-soft);
    color: var(--on-violet);
  }
  progress {
    appearance: none;
    display: block;
    width: 100%;
    height: 8px;
    margin-bottom: 16px;
    overflow: hidden;
    border: 0;
    border-radius: 2px;
    background: var(--violet-deep);
  }
  progress::-webkit-progress-bar {
    background: var(--violet-deep);
  }
  progress::-webkit-progress-value {
    background: var(--light);
  }
  progress::-moz-progress-bar {
    background: var(--light);
  }
  /* Nothing is counted yet: the originals are being read. A piece on its way says that the work goes on. */
  progress:indeterminate {
    background: linear-gradient(var(--light) 0 0) -50% 0 / 30% 100% no-repeat var(--violet-deep);
    animation: read 1.4s linear infinite;
  }
  progress:indeterminate::-webkit-progress-bar {
    background: none;
  }
  progress:indeterminate::-moz-progress-bar {
    background: none;
  }
  @keyframes read {
    to {
      background-position-x: 150%;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    progress:indeterminate {
      animation: none;
    }
  }
  @media (forced-colors: active) {
    aside,
    footer,
    progress {
      outline: 1px solid var(--ink);
    }
  }

  @media (max-width: 760px) {
    aside {
      width: 100%;
      height: auto;
      min-height: 0;
      max-height: 82vh;
      margin: 0;
      --cut: 18px;
      --fill: var(--violet);
      border-radius: 0;
    }
    .pull {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: 100%;
      min-height: 44px;
      color: var(--on-violet);
      font-weight: 600;
    }
    .pull:focus-visible {
      outline-color: var(--light);
      outline-offset: -4px;
    }
    .body {
      display: none;
    }
    .open .body {
      display: block;
      background: var(--ticket);
    }
    footer {
      display: grid;
      grid-template-columns: 1fr auto;
      align-items: center;
      gap: 0 16px;
      margin: 0;
      padding: 2px 16px calc(14px + env(safe-area-inset-bottom));
      --cut: 0px;
      border-radius: 0;
    }
    .open footer {
      padding-top: 14px;
    }
    footer p {
      margin: 0;
      font-size: 17px;
    }
    .result strong {
      font-size: 32px;
    }
    footer progress {
      grid-column: 1;
      margin: 8px 0 0;
    }
    .main {
      width: auto;
      grid-column: 2;
      grid-row: 1 / span 2;
      margin: 0;
      padding: 0 22px;
    }
    .result,
    .result + .main {
      grid-column: 1 / -1;
      grid-row: auto;
    }
    .result + .main {
      margin: 10px 0 6px;
    }
    footer:has(.share) {
      grid-template-columns: 1fr 1fr;
      gap: 0 12px;
    }
    .result + .main:has(+ .share) {
      grid-column: 1;
    }
    .share {
      margin: 10px 0 6px;
    }
    .share + small {
      grid-column: 1 / -1;
    }
  }

  /* The bar for lifted pages stands on it, and needs its room below the header. */
  @media (max-width: 760px) and (min-height: 481px) {
    .under {
      max-height: min(82vh, 100vh - 212px);
    }
  }

  /* A phone held sideways, or a large zoom: the closed ticket is one row, the open one takes all there is. */
  @media (max-width: 760px) and (max-height: 480px) {
    aside:not(.open) {
      flex-direction: row;
      align-items: center;
    }
    aside:not(.open) .pull {
      width: auto;
      flex: none;
      padding: 0 4px 0 16px;
    }
    aside:not(.open) footer {
      flex: 1;
      min-width: 0;
      padding: 6px 12px calc(6px + env(safe-area-inset-bottom));
    }
    aside:not(.open) footer > small {
      display: none;
    }
    aside:not(.open) footer p:not(.result) {
      overflow: hidden;
      font-size: 15px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .main {
      min-height: 46px;
    }
    /* What came out, beside the button. The notes are in reach by moving this part up. */
    .result + .main {
      grid-column: 2;
      grid-row: 1 / span 2;
      margin: 0;
    }
    aside:not(.open) p + .main {
      grid-row: 1;
    }
    footer:has(.share) {
      grid-template-columns: 1fr auto auto;
    }
    .result + .main:has(+ .share) {
      grid-column: 2;
    }
    .share {
      grid-column: 3;
      grid-row: 1 / span 2;
      width: auto;
      min-height: 46px;
      margin: 0;
      padding: 0 22px;
    }
    .result {
      grid-column: 1;
      max-height: 25vh;
      overflow-y: auto;
      font-size: 15px;
    }
    .result strong {
      font-size: 26px;
    }
    .open {
      max-height: none;
    }
  }

  /* Narrow as well: the count and what came out do not fit beside each other. With room for a second row, each gets its own. */
  @media (max-width: 500px) and (min-height: 331px) and (max-height: 480px) {
    aside:not(.open) {
      flex-wrap: wrap;
    }
    aside:not(.open) .pull {
      width: 100%;
    }
    aside:not(.open) footer {
      flex-basis: 100%;
    }
  }
  /* Without that room the words give way: first the name, and once there is a result the count too. A screen reader still says both. */
  @media (max-width: 500px) and (max-height: 330px) {
    aside:not(.open) .words .words,
    aside:not(.open):has(.result) .words {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    aside:not(.open):has(.result) .pull {
      min-width: 44px;
      padding: 0 0 0 12px;
    }
    .result + .main {
      padding: 0 14px;
      font-size: 16px;
    }
  }
</style>
