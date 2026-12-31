<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { Id } from '../core/recipe.ts';
  import { count } from '../core/words.ts';
  import { isPhoto, type Arrived, type HostBridge } from '../host/bridge.ts';
  import { Desk } from './desk.svelte.ts';
  import Hand from './Hand.svelte';
  import Home from './Home.svelte';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';
  import type Loupe from './Loupe.svelte';
  import Pick from './Pick.svelte';
  import Reader from './Reader.svelte';
  import type Scan from './Scan.svelte';
  import Switch from './Switch.svelte';
  import Table from './Table.svelte';
  import Ticket from './Ticket.svelte';

  let { host }: { host: HostBridge } = $props();
  // svelte-ignore state_referenced_locally (the host never changes while the app runs)
  const desk = new Desk(host);

  let over = $state(false);
  let ready = $state(false);
  let zoom = $state(1);
  let table = $state<ReturnType<typeof Table>>();
  let loupe = $state<ReturnType<typeof Loupe>>();
  let reader = $state<ReturnType<typeof Reader>>();
  let scan = $state<ReturnType<typeof Scan>>();
  /** Few files have one, so its window comes when it is needed. */
  const passwords = () => import('./Password.svelte').catch((error: unknown) => {
    desk.dropLocked();
    desk.problems = ['The window for the password could not be loaded. Check the connection and open the file again.'];
    throw error;
  });
  /** What lies over the table when a page is looked at closely. It is fetched as soon as the app stands, so nobody waits for it. */
  const up = () => import('./Loupe.svelte').catch((error: unknown) => {
    desk.look(null);
    desk.problems = ['The close-up could not be loaded. Check the connection and try again.'];
    throw error;
  });
  let ticket = $state<ReturnType<typeof Ticket>>();
  let room = $state(0);
  /** Judged by the table itself, because the ticket beside it takes a share of the window. */
  const narrow = $derived(room < 560);
  const empty = $derived(!desk.table.sources.length);
  // Full screen stays from one file to the next, and ends with the last one.
  $effect(() => {
    if (!desk.book && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  });
  const home = $derived(ready && (empty || desk.atHome) && !desk.book && !desk.scanning);
  /** Something lies over the table and takes the whole window. */
  const covered = $derived(!!desk.book || !!desk.scanning || (home && !empty));
  const closeUp = $derived(desk.pageItems.find((p) => p.id === desk.looking));

  let started: Promise<void>;
  onMount(async () => {
    started = desk.start().then(() => void (ready = true));
    host.onBack?.(goBack);
    host.onNews?.((said) => desk.tell(said));
    // A file that was opened from outside does not wait for the last table.
    await host.listen(take, (now) => (over = now));
    await started;
    void import('./Loupe.svelte').catch(() => {});
  });

  /**
   * The way back of a phone. It closes what lies on top, as Escape does. Returns false when it should leave the app:
   * from the empty table, or from a file that another app handed over.
   */
  function goBack(): boolean {
    const { asking, guest } = desk;
    if (asking) return desk.dropLocked(), !guest;
    // Under the home screen or a file it is out of sight, and closing it would look like nothing.
    if (!covered && ticket?.shut()) return true;
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && !/^(checkbox|radio)$/.test(field.type) && !field.closest('.find')) return field.blur(), true;
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(escape);
    if (escape.defaultPrevented) return true;
    if (!desk.book) return false;
    if (!desk.book.file) return void arrange(), true;
    desk.stopReading();
    return !guest;
  }

  /** Someone who opens a file from outside wants to see it. What is dropped in by hand leaves the view alone. */
  async function take(files: Arrived[], opened: boolean) {
    if (desk.scanning && !desk.scanning.once) {
      const photos = files.filter((f) => isPhoto(f.name) && !f.refused);
      desk.scanning.take(photos);
      files = files.filter((f) => !photos.includes(f));
      if (!files.length) return;
    }
    // The phone closed the app before these photos were accepted. The last table and the last scan have to be back first.
    const photos = files.filter((f) => f.scan);
    if (photos.length) {
      await started;
      if (desk.scanning) desk.scanning.take(photos);
      else desk.scan([], photos);
      files = files.filter((f) => !f.scan);
      if (!files.length) return;
    }
    if (desk.toRead(files, opened)) return desk.read(files[0]!, opened);
    const first = await desk.lay(files, null, opened);
    // A half-drawn box looks like a black-out, so nothing may take that page away.
    if (opened && first && !desk.unfinished && !desk.book) await present(first);
  }
  async function present(page: Id) {
    if (desk.looking) desk.look(null);
    desk.visit(page);
    await tick();
    table?.present(page);
  }
  async function arrange(choosing = false) {
    const page = await desk.arrange();
    if (!page) return;
    await present(page);
    // On a phone the keyboard would cover the pages, and many people come to tap them.
    if (choosing) await choose(!matchMedia('(pointer: coarse)').matches);
  }
  /** Asks which pages, by their numbers or by pressing them. */
  async function choose(typing = true) {
    if (desk.looking) desk.look(null);
    desk.placing = null;
    desk.choosing = true;
    await tick();
    if (typing) document.querySelector<HTMLElement>('.pick input')?.focus();
  }
  async function picked(pages: Id[]) {
    // While the field still has the keyboard, or the table would take it for its page.
    desk.visit(pages[0]!);
    await tick();
    desk.lift(pages);
    desk.choosing = false;
    void table?.bring(pages);
    await tick();
    document.querySelector<HTMLElement>('.hand .new')?.focus();
  }
  function stopChoosing() {
    desk.choosing = false;
    void tick().then(() => table?.back());
  }

  /** The frame that a phone or a browser draws around the app takes the colour of the view inside it. */
  $effect(() => {
    if (!ready && !desk.book) return;
    const paint = () => document.querySelector('meta[name=theme-color]')!.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue(home ? '--violet' : '--table').trim());
    paint();
    const dark = matchMedia('(prefers-color-scheme: dark)');
    dark.addEventListener('change', paint);
    return () => dark.removeEventListener('change', paint);
  });

  /** Says once what a page can do. The bar for lifted pages shows the rest. */
  let knows = $state(false);
  $effect(() => {
    if (empty) knows = false;
    else if (desk.hand.size || closeUp || desk.changed) knows = true;
  });

  /** Coming back from the loupe, the table shows the page that was under it, unless page numbers are asked for. */
  let was = false;
  $effect(() => {
    if (was && !closeUp && !untrack(() => desk.choosing)) table?.back();
    was = !!closeUp;
  });

  /** Coming back from the scanner, the table shows the first page that was scanned. */
  let scanned = false;
  $effect(() => {
    if (scanned && !desk.scanning && !closeUp && !desk.book && !desk.atHome && desk.focus) void present(desk.focus);
    scanned = !!desk.scanning;
  });

  /** The keyboard goes along to the home screen, and back to the page it was on. */
  let away = false;
  $effect(() => {
    const now = home && !empty;
    if (now && !away) void tick().then(() => document.querySelector<HTMLElement>('.home')?.focus());
    if (!now && away && !empty && !covered && !closeUp) void tick().then(() => table?.back());
    away = now;
  });

  /** The element with the keyboard, and everything around it. */
  let path: Element[] = [];
  /** A button that goes away hands the keyboard to whatever took its place, or to the page last worked on. */
  function keepFocus(node: HTMLElement) {
    const watch = new MutationObserver(() => {
      if (document.activeElement !== document.body || !path[0] || path[0].isConnected) return;
      const find = (home: Element) => (desk.book ? home.querySelector<HTMLElement>('.scroll') : desk.scanning ? home.querySelector<HTMLElement>('.scan footer .row > button:last-child, .scan .go button') : closeUp ? home.querySelector<HTMLElement>('.view-close') : home.querySelector<HTMLElement>('[data-page][tabindex="0"]')) ?? (desk.scanning && !desk.book ? null : home.querySelector<HTMLElement>('button:enabled'));
      for (const home of path) {
        const next = home.isConnected && !home.closest('[inert]') && find(home);
        if (next) return next.focus({ preventScroll: true });
      }
    });
    watch.observe(node, { childList: true, subtree: true });
    return () => watch.disconnect();
  }

  function key(event: KeyboardEvent) {
    const target = event.target as Element;
    const main = event.metaKey || event.ctrlKey;
    if (desk.asking) return;
    if (desk.book) {
      if (main && event.key.toLowerCase() === 'o') void desk.pick();
      else if (!reader?.key(event)) return;
      return event.preventDefault();
    }
    // Nothing on the table may change unseen.
    if (desk.scanning) {
      // Holding Enter must not press the button that takes this one's place, or pages would go by unseen.
      if ((event.repeat && /^(Enter|Escape)$/.test(event.key)) || scan?.key(event)) event.preventDefault();
      return;
    }
    if (home && !empty) {
      if (main && event.key.toLowerCase() === 'o') void desk.pick();
      else if (event.key === 'Escape') desk.backToTable();
      else return;
      return event.preventDefault();
    }
    if (target.matches('textarea, select, input:not([type=checkbox], [type=radio])')) {
      if (!main || !(target.matches('select') ? /^[sezy]$/i : /^[se]$/i).test(event.key)) return;
      // What was typed counts once the field is left, and it has to count before the export starts.
      (target as HTMLElement).blur();
      (target as HTMLElement).focus();
    }
    // Holding Enter must not press the button that takes this one's place, and holding Delete must not empty the table.
    if (table?.carrying(event) || (event.repeat && (main ? /^[se]$/i : /^(enter|delete|backspace|[crml])$/i).test(event.key))) return event.preventDefault();
    const letter = event.key.toLowerCase();
    let used = true;
    if (main && letter === 'z') event.shiftKey ? desk.redo() : desk.undo();
    else if (main && letter === 'y') desk.redo();
    else if (main && letter === 'o') void desk.pick();
    else if (main && (letter === 's' || letter === 'e')) void (desk.work.state === 'ready' ? desk.save() : desk.make());
    else if (main && letter === 'a' && closeUp) used = true;
    else if (main && letter === 'a') desk.lift(desk.pageItems.map((p) => p.id));
    else if (main || event.altKey) used = false;
    // The table already lies under the home screen while that goes away. Nothing may change there unseen.
    else if (document.querySelector('.home[inert]')) used = event.key !== 'Tab';
    else if (closeUp) used = event.key === 'Escape' || target === document.body || target.closest('.loupe') ? (loupe?.key(event) ?? false) : false;
    else if (event.key === 'Escape' && desk.choosing) stopChoosing();
    // Plain keys act on pages, so they only count while the keyboard is on the table and not on some other button.
    else if (event.key !== 'Escape' && target !== document.body && (!target.closest('.view') || target.closest('.menu') || (target.closest('.cut') && !/^(Arrow|Home|End)/.test(event.key)))) used = false;
    else if (letter === 'p' && desk.pageItems.length) void choose();
    else used = table?.key(event) ?? false;
    if (used) event.preventDefault();
  }
</script>

<svelte:window onkeydown={key} onfocusin={(e) => (path = e.composedPath().filter((n) => n instanceof Element))} />

{#snippet notices()}
  {#if (desk.opening || desk.fetching) && !home}
    <p class="opening" role="status">{desk.opening ? `Opening file ${desk.opening.done + 1} of ${desk.opening.of}` : `Opening ${desk.fetching}`}</p>
  {/if}
  {#if desk.problems.length && !home}
    <div class="problems" role="alert">
      <div>{#each desk.problems as problem}<p>{problem}</p>{/each}</div>
      <button class="button" onclick={() => (desk.problems = [])}>Dismiss</button>
    </div>
  {/if}
{/snippet}

<div class="app" {@attach keepFocus}>
  {#if !empty}
    <header class={{ tight: room > 0 && room < 820, small: room > 0 && room < 490, tiny: room > 0 && room < 350 }} inert={covered}>
      <button class="button home-way" aria-label="Home" onclick={() => desk.goHome()}><Icon name="home" /><span class="label">Home</span></button>
      <h1><span class="spoken">Lantern PDF</span><button class="logo-way" tabindex="-1" aria-hidden="true" title="Home" onclick={() => desk.goHome()}><Logo tile /></button></h1>
      {#if desk.pageItems.length}<Switch reading={!!desk.book} onread={() => desk.readTable()} />{/if}
      <div class="tools">
        {#if !narrow && !closeUp}
          <span class="zoom">
            <button class="button" aria-label="Smaller pages" onclick={() => (zoom = Math.max(0, zoom - 1))}><Icon name="less" /></button>
            <button class="button" aria-label="Larger pages" onclick={() => (zoom = Math.min(3, zoom + 1))}><Icon name="more" /></button>
          </span>
        {/if}
        <button class="button undo" aria-label="Undo" aria-disabled={!desk.canUndo} onclick={() => desk.undo()}><Icon name="undo" /></button>
        <button class="button add scans" aria-label="Scan" onclick={() => desk.scan()}><Icon name="scan" /><span class="label">Scan</span></button>
        <button class="button add" aria-label="Add files" onclick={() => desk.pick()}><Icon name="add" /><span class="label">Add files</span></button>
      </div>
    </header>
  {/if}

  <div class="middle" role={home || covered ? undefined : 'main'} inert={covered} bind:clientWidth={room}>
    {#if !empty}
      <div class="under" inert={!!closeUp}><Table bind:this={table} {desk} {zoom} {narrow} /></div>
      {#if closeUp}{#await up() then { default: Loupe }}{#if closeUp}<Loupe bind:this={loupe} {desk} page={closeUp} {narrow} />{/if}{/await}{:else if desk.choosing}<Pick {desk} {narrow} onpicked={picked} onclose={stopChoosing} />{:else if desk.hand.size}<Hand {desk} narrow={room < 860} />{:else if desk.fresh.length}
        <div class="tip offer"><span>{desk.fresh.length > 1 ? `${count(desk.fresh.length, 'picture')} added` : 'Picture added'}</span><button class="button act" onclick={() => desk.crop(desk.fresh)}><Icon name="crop" />{desk.fresh.length > 1 ? 'Crop them' : 'Crop it'}</button><button class="button" aria-label="Not now" onclick={() => (desk.fresh = [])}><Icon name="shut" /></button></div>
      {:else if !knows && desk.pageItems.length}
        <p class="tip">{narrow ? 'Tap a page to turn, move, copy or black it out.' : 'Click a page to turn, move, copy or black it out. Click between two pages to cut or add.'}</p>
      {/if}
    {/if}

    {#if !covered}{@render notices()}{/if}
  </div>

  {#if !empty}<Ticket bind:this={ticket} {desk} onlift={(pages) => table?.bring(pages)} onpick={() => void choose()} />{/if}
  {#if desk.scanning}
    <div class="scanner" inert={!!desk.book}>{#await import('./Scan.svelte') then { default: Scan }}{#key desk.scanning}<Scan bind:this={scan} {desk} sitting={desk.scanning} {notices} />{/key}{:catch}<div class="problems" role="alert"><p>The scanner could not be loaded. Check your connection, then load this page again.</p><button class="button" onclick={() => (desk.scanning = null)}>Close</button></div>{/await}</div>
  {/if}
  {#if desk.book}
    {#key desk.book}<Reader bind:this={reader} {desk} book={desk.book} {notices} onarrange={(choosing) => void arrange(choosing)} />{/key}
  {/if}
  {#if home}<Home {desk} />{/if}
  {#if desk.asking}{#await passwords() then { default: Password }}{#if desk.asking}<Password {desk} asking={desk.asking} />{/if}{/await}{/if}
  {#if over}<div class="over"><span>{desk.scanning && !desk.scanning.once ? 'Drop to scan or add' : desk.book || empty || desk.atHome ? 'Drop to open' : 'Drop to add at the end'}</span></div>{/if}
  <div class="spoken" aria-live="polite">{#key desk.news}<span>{desk.news.said}</span>{/key}</div>
</div>

<style>
  .app {
    position: relative;
    display: grid;
    height: 100%;
    overflow: hidden;
    grid-template: 68px minmax(0, 1fr) / minmax(0, 1fr) auto;
    grid-template-areas: 'top side' 'main side';
  }
  header {
    grid-area: top;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 20px 0 32px;
  }
  h1 {
    margin: 0 12px 0 0;
  }
  .tools {
    margin-left: auto;
  }
  .home-way {
    margin-left: -12px;
  }
  .tools,
  .zoom {
    display: flex;
    align-items: center;
  }
  .tools {
    gap: 8px;
  }
  .undo {
    display: none;
  }
  /* The buttons need the whole width. The logo is on the home screen. */
  .tight h1 {
    display: none;
  }
  .tight .home-way {
    width: 44px;
    margin: 0 0 0 -4px;
    padding: 0 12px;
  }
  .tight .home-way .label {
    display: none;
  }
  /* Signs instead of words, so that everything keeps its size under a finger. */
  .small .label {
    display: none;
  }
  .small .add {
    width: 44px;
    padding: 0 12px;
  }
  .small .scans :global(svg) {
    display: block;
  }
  .add,
  .zoom {
    background: var(--ticket);
    border-radius: var(--corner);
  }
  .middle {
    grid-area: main;
    position: relative;
    min-height: 0;
  }
  /* While somebody reads, nothing of the table rises above the reader. */
  .middle[inert] {
    z-index: 0;
  }
  .under {
    height: 100%;
  }
  .scanner {
    display: contents;
  }
  /* A file that is read is on top, and can be used from its first moment. */
  .app:has(> :global(.home[inert])) > :global(:not(.home, .reader)) {
    pointer-events: none;
  }
  .app > :global(aside) {
    grid-area: side;
  }
  .tip {
    position: absolute;
    inset: auto 12px 20px;
    width: fit-content;
    margin: 0 auto;
    padding: 9px 16px;
    background: var(--ticket);
    border-radius: var(--corner);
    text-align: center;
    text-wrap: balance;
    pointer-events: none;
    /* Keeps it apart from the pages under it. */
    outline: 2px solid var(--edge);
  }
  .offer {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px 3px 3px 16px;
    pointer-events: auto;
  }
  .offer span {
    margin-right: 8px;
  }
  .opening,
  .problems {
    position: absolute;
    z-index: 5;
    top: 8px;
    left: 24px;
    right: 24px;
    margin: 0;
    padding: 14px 18px;
    background: var(--ticket);
    color: var(--ink);
    border-radius: var(--corner);
  }
  .opening {
    right: auto;
    font-weight: 600;
    outline: 2px solid var(--edge);
  }
  .problems {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    border: 2px solid var(--ink);
  }
  .problems p {
    overflow-wrap: anywhere;
    margin: 0 0 4px;
  }
  .problems .button {
    margin: -8px -8px;
  }
  /* The whole window lights up, and the lit edge is where the files land. */
  .over {
    --beam: clamp(44px, 7vw, 104px);
    position: absolute;
    inset: 0;
    z-index: 9;
    display: grid;
    place-items: center;
    padding-bottom: var(--beam);
    border-bottom: var(--beam) solid var(--light);
    background: var(--violet);
    color: var(--on-violet);
    font-size: clamp(38px, 6vw, 84px);
    line-height: 1;
    font-weight: 600;
    letter-spacing: -0.02em;
    text-align: center;
    pointer-events: none;
  }
  @media (max-width: 760px) {
    .app {
      /* However tall the open ticket, the table keeps room for the lifted bar. */
      grid-template: 56px minmax(132px, 1fr) auto / minmax(0, 1fr);
      grid-template-areas: 'top' 'main' 'side';
    }
    @media (max-height: 480px) {
      .app:has(> :global(aside.open)) {
        grid-template-rows: 56px 0 minmax(0, 1fr);
      }
      /* The table has no height now. What hangs from its lower edge would lie over the header. */
      .app:has(> :global(aside.open)) > .middle > :global(:not(.problems, .opening)) {
        visibility: hidden;
      }
      /* Below 'Close ticket'. */
      .app:has(> :global(aside.open)) > .middle > :is(.problems, .opening) {
        top: 52px;
      }
    }
    header {
      padding: 0 12px 0 16px;
      gap: 6px;
    }
    .tools {
      gap: 0;
      margin-left: auto;
    }
    .undo {
      display: inline-flex;
    }
    .tight {
      padding: 0 8px;
    }
    .tight:not(.small) .add {
      padding: 0 10px;
    }
    .add + .add {
      margin-left: 6px;
    }
    .tight:not(.small) .scans :global(svg) {
      display: none;
    }
    .tiny {
      gap: 2px;
      padding: 0 6px;
    }
    .tiny .home-way {
      margin: 0;
    }
    .tiny .undo {
      padding: 0 12px;
    }
    .tiny .add + .add {
      margin-left: 2px;
    }
    .opening,
    .problems {
      left: 12px;
      right: 12px;
    }
  }
</style>
