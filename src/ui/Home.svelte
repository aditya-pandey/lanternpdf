<script lang="ts">
  import { cubicIn } from 'svelte/easing';
  import { dayOf } from '../core/recent.ts';
  import { APPS, DEV_SITE, FIRST_START, SOURCE } from '../core/links.ts';
  import { count, filesOn } from '../core/words.ts';
  import type { Desk } from './desk.svelte.ts';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';
  import Scene from './Scene.svelte';

  let { desk }: { desk: Desk } = $props();

  /** Only what works today. Each with a drawing of what it does to a page. */
  const CAN = [
    ['read', 'Read', 'Scroll, search and copy. It opens again on the page where you stopped.'],
    ['edit', 'Edit text', 'Press a line and type. The new words take the font, size and colour of the old ones.'],
    ['mark', 'Highlight', 'Mark words and write notes beside them.'],
    ['merge', 'Merge', 'Pages of many PDFs and photos, joined into one file.'],
    ['order', 'Reorder', 'Lift a page and put it where it belongs, by mouse, finger or keyboard.'],
    ['split', 'Split', 'Cut between any two pages. Each part is saved as its own PDF.'],
    ['turn', 'Turn', 'Turn, copy or remove single pages. Your own files stay as they are.'],
    ['scan', 'Scan', 'Photograph a paper. It is laid flat and lit evenly.'],
    ['black', 'Black out', 'What lies under a black box is not in the new file. That is checked before it is saved.'],
    ['water', 'Remove watermark', 'It comes off every page at once, and what lies under it stays.'],
    ['size', 'Fit a size', 'Under 200 KB, 2 MB or a limit of your own.'],
    ['clean', 'Remove hidden data', 'Names on comments, camera location and old titles stay out of the export.'],
  ] as const;

  /** An app without a browser around it hands the address over. */
  function follow(e: MouseEvent & { currentTarget: HTMLAnchorElement }) {
    if (!desk.host.openLink) return;
    e.preventDefault();
    desk.host.openLink(e.currentTarget.href).catch(() => (desk.problems = ['The link could not be opened.']));
  }

  const opener = $derived(desk.host.opener);
  /** Null until the device has answered, so that the button never comes and goes. */
  let ours: boolean | null = $state(null);
  /** The person is on the way to choosing. What is left for them to do stands here. */
  let choosing = $state(false);
  let next = $state('');
  async function look() {
    const now = await opener?.isOurs().catch(() => null);
    if (now === undefined || now === null) return;
    if (now && choosing) [choosing, next] = [false, 'PDFs open with Lantern PDF now.'];
    ours = now;
  }
  async function become() {
    [choosing, next] = [true, ''];
    try {
      next = (await opener!.make()) ?? '';
    } catch (error) {
      choosing = false;
      next = error instanceof Error ? error.message : String(error);
    }
    await look();
  }
  /** The choice is made in another window, so it is looked at again when this one is back. */
  const seen = () => void (document.visibilityState === 'visible' && look());
  $effect(() => void look());

  /** Where one file did not fit, the last table that did is still on the device. */
  const UNDONE = {
    yes: 'kept on this device.',
    no: 'here, but this device could not keep everything.',
    'other window': 'here until you close this window.',
  };

  /** The table that lies under this screen, when it was left with pages on it. */
  const below = $derived(desk.pageItems.length);
  /** Also when every page was removed: Undo is there, and nowhere else. */
  const left = $derived(!!desk.table.sources.length);
  /** Whoever has an app already needs no other. */
  const apps = $derived(desk.host.kind === 'web' ? APPS : []);
  /** Something to go on with. It takes the place of the lantern. */
  const again = $derived(left || !!desk.recent.length);
  const FEW = 4;
  let all = $state(false);
  const listed = $derived(all ? desk.recent : desk.recent.slice(0, FEW));

  /** The page of the logo, with its folded corner. */
  const SHEET = 'M0 0H58V28H86V120H0Z';
  const FOLD = 'M63 0 86 23H63Z';

  /** The whole screen is picked up like a page, and the table is under it. A file to read grows over it instead, so there it stays where it is until it is covered. */
  const liftOff = (node: HTMLElement) => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (desk.book) {
      node.style.zIndex = '2';
      return { duration: still ? 0 : 280 };
    }
    return {
      duration: still ? 0 : 460,
      easing: cubicIn,
      css: (_t: number, gone: number) => `transform: translate(${gone * 34}vw, calc(${gone * -100}vh - ${gone * 19}vw)) rotate(${gone * 15}deg)`,
    };
  };
</script>

<svelte:window onfocus={seen} />
<svelte:document onvisibilitychange={seen} />

<main class={['home on-violet', { again }]} tabindex="-1" out:liftOff>
  <header>
    <h1><span class="spoken">Lantern PDF</span><Logo tile={again} /></h1>
    {#if apps.length || DEV_SITE || ours === false}<nav aria-label="More">
      {#if ours === false}<button onclick={become}>Set as default<span class="wide">{' PDF app'}</span></button>{/if}
      {#if apps.length}<a href="#apps">Download</a>{/if}
      {#if DEV_SITE}<a href={DEV_SITE} target="_blank" rel="noopener" onclick={follow}>Developers</a>{/if}
    </nav>{/if}
  </header>

  <div class="words">
    {#if !again}<div class="scene"><Scene /></div>{/if}
    <h2>Everything your<br /> PDFs need.</h2>
    {#if desk.problems.length}
      <div class="about problems" role="alert">
        {#each desk.problems as problem}<p>{problem}</p>{/each}
        <button onclick={() => (desk.problems = [])}>Dismiss</button>
      </div>
    {:else}
      <p class="about">Read, edit, scan, arrange, black out and shrink them. Free, no account, and nothing leaves this device.</p>
    {/if}
    <div class="go">
      <button class="button light" onclick={() => desk.pick()}>Choose files</button>
      <button class="button second" onclick={() => desk.scan()}><Icon name="scan" />Scan paper</button>
      {#if desk.opening || desk.fetching}
        <span class="busy opening" role="status">{desk.opening ? `Opening file ${desk.opening.done + 1} of ${desk.opening.of}` : 'Opening'}</span>
      {:else}
        <span class="or mouse">{below ? 'One PDF opens to be read. Several join your pages.' : 'or drop PDFs and photos anywhere'}</span>
        <span class="or finger">PDF, JPEG and PNG</span>
      {/if}
    </div>
    <p class="next" role="status">{next}</p>
    {#if desk.canRedo && !desk.table.sources.length}
      <p class="undone">
        <span>The files you undid are still {UNDONE[desk.kept]}</span>
        <button onclick={() => desk.bringBack()}>Bring them back</button>
        <button onclick={() => desk.clear()}>Forget them</button>
      </p>
    {/if}
  </div>

  {#if again}
    <section class="open-again" aria-label="Go on">
      {#if left}
        <button class="table-below" onclick={() => desk.backToTable()}>
          <span class="name">Back to your pages</span>
          <span class="more">{below ? `${count(below, 'page')} from ${count(filesOn(desk.table).filter((f) => f.pages.length).length, 'file')}` : 'All were removed. Undo is there.'}</span>
        </button>
      {/if}
      {#if desk.recent.length}
        <h3 id="recent">Recent files</h3>
        <div class="recent" role="list" aria-labelledby="recent">
          {#each listed as one (one.print)}
            <div role="listitem">
              <button class="file" title={one.name} onclick={(event) => desk.openRecent(one, event.currentTarget.getBoundingClientRect())}>
                <span class="name">{one.name}</span>
                <span class="more">{dayOf(one.at)}, {count(one.pages, 'page')}</span>
              </button>
              <button class="drop" aria-label="Take {one.name} off the list" onclick={() => desk.forgetRecent(one.print)}><Icon name="shut" /></button>
            </div>
          {/each}
        </div>
        <p class="kept">
          <span>Kept on this device only.</span>
          {#if desk.recent.length > FEW}<button onclick={() => (all = !all)}>{all ? 'Show fewer' : `Show all ${desk.recent.length}`}</button>{/if}
          <button onclick={() => desk.forgetRecent()}>Clear list</button>
        </p>
      {/if}
    </section>
  {/if}

  <section class="can" aria-labelledby="can">
    <h3 id="can">What it does</h3>
    <ul aria-labelledby="can">
      {#each CAN as [art, name, says] (art)}
        <li>
          <svg viewBox="-4 -16 112 138" aria-hidden="true">
          {#if art === 'read'}
            <path class="paper" d={SHEET} />
            <path class="light" d={FOLD} />
            <path class="light" d="M7 49h50v15H7z" />
            <path class="line" d="M11 32h34M11 56h42M61 56h13M11 72h62M11 88h55M11 104h62" />
          {:else if art === 'edit'}
            <path class="paper" d={SHEET} />
            <path class="light" d={FOLD} />
            <path class="line" d="M11 32h34M11 56h30M11 80h62M11 96h48" />
            <path class="figure" d="M44 44h12v4h-4v16h4v4H44v-4h4V48h-4z" />
          {:else if art === 'mark'}
            <path class="paper" d={SHEET} />
            <path class="light" d={FOLD} />
            <path class="light" d="M7 41h62v15H7zM7 57h34v15H7z" />
            <path class="line" d="M11 32h34M11 48h54M11 64h26M11 88h62M11 104h40" />
          {:else if art === 'water'}
            <path class="paper" d={SHEET} />
            <path class="light" d={FOLD} />
            <path class="line" d="M11 32h34M11 48h62M11 64h62M11 80h62M11 96h40" />
            <path class="snip" d="M8 106 78 36" />
          {:else if art === 'merge'}
            <path class="behind" d="M0 0H58V28H86V134H0Z" transform="translate(14 -14)" />
            <path class="paper" d={SHEET} />
            <path class="light" d={FOLD} />
            <path class="line" d="M11 32h52M11 44h62M11 56h58M11 80h62M11 92h40" />
          {:else if art === 'order'}
            <path class="light" d="M0-10h7v130H0z" />
            <path class="paper" d={SHEET} transform="translate(17)" />
            <path class="light" d={FOLD} transform="translate(17)" />
            <path class="figure" d="M54 38h12v58H54V54l-11 5V48z" />
          {:else if art === 'split'}
            <path class="paper" d="M0 0H58V28H86V54H0Z" />
            <path class="light" d={FOLD} />
            <path class="paper" d="M10 66H96V120H10Z" />
            <path class="line" d="M11 32h52M11 43h62M21 80h62M21 92h40" />
            <path class="snip" d="M-4 60H102" />
          {:else if art === 'turn'}
            <g transform="translate(103.2 46) rotate(90) scale(.86)">
              <path class="paper" d={SHEET} />
              <path class="light" d={FOLD} />
              <path class="line" d="M13 108V32M26 108V32M39 108V42M52 108V66" />
            </g>
          {:else if art === 'scan'}
            <path class="sky" d="M0 0H86V120H0Z" />
            <path class="paper" d="M17 24 66 15 76 98 11 104Z" />
            <path class="line" d="M25 42 60 36M25 57 63 52M24 72 65 68M23 87 52 84" />
            <path class="hold" d="M16 41 17 24 34 21M49 18 66 15 68 32M74 81 76 98 59 99.6M28 102.4 11 104 12.200 87" />
          {:else if art === 'black'}
            <path class="paper" d={SHEET} />
            <path class="light" d={FOLD} />
            <path class="line" d="M11 32h52M11 56h24M11 80h62M11 104h36" />
            <path class="bars" d="M43 50h30v12H43zM11 86h45v12H11z" />
          {:else if art === 'size'}
            <path class="was" d="M1.2 1.2H56.8V29.2H84.8V120" />
            <g transform="translate(0 52.8) scale(.56)">
              <path class="paper" d={SHEET} />
              <path class="light" d={FOLD} />
              <path class="line" d="M11 34h52M11 52h62M11 70h62M11 88h40" />
            </g>
          {:else}
            <path class="paper" fill-rule="evenodd" d="{SHEET}M12 86v18h34l8-9-8-9zM12 28v9h27v-9z" />
            <path class="light" d={FOLD} />
            <path class="line" d="M11 52h62M11 64h52" />
          {/if}
          </svg>
          <div><strong>{name}</strong> {says}</div>
        </li>
      {/each}
    </ul>
  </section>

  {#if apps.length}
    <section class="apps" aria-labelledby="apps">
      <h3 id="apps" tabindex="-1">Take it with you</h3>
      <p>The same tools as an app, for work without a browser or the internet.</p>
      <ul>
        {#each apps as { id, name, needs, href } (id)}
          <li>
            <svg viewBox="-4 -16 112 138" aria-hidden="true">
            {#if id === 'mac'}
              <path class="paper" d="M10 18H94V84H10Z" />
              <path class="sky" d="M17 25H87V77H17Z" />
              <path class="light" d="M-2 90H106V100H-2Z" />
            {:else if id === 'windows'}
              <path class="paper" d="M0 6H104V80H0Z" />
              <path class="sky" d="M7 13H97V73H7Z" />
              <path class="light" d="M42 80H62V96H78V106H26V96H42Z" />
            {:else}
              <path class="paper" d="M22 -8H82V116H22Z" />
              <path class="sky" d="M29 0H75V96H29Z" />
              <path class="light" d="M44 102H60V109H44Z" />
            {/if}
              <path class="paper" d={SHEET} transform={id === 'android' ? 'translate(38 25) scale(.32)' : id === 'mac' ? 'translate(39 32) scale(.32)' : 'translate(38 24) scale(.32)'} />
            </svg>
            <div>
              <strong>{name}</strong> {needs}
              <a {href} download>Download<span class="spoken"> for {name}</span></a>
            </div>
          </li>
        {/each}
      </ul>
      <p class="first"><a href={FIRST_START} target="_blank" rel="noopener">How to open it the first time</a></p>
    </section>
  {/if}

  {#if DEV_SITE}
    <section class="build" aria-labelledby="build">
      <svg viewBox="-4 -16 112 138" aria-hidden="true">
        <path class="paper" d={SHEET} />
        <path class="light" d={FOLD} />
        <path class="code" d="M34 50 16 68 34 86M52 50 70 68 52 86" />
      </svg>
      <div>
        <h3 id="build">Make PDFs from your own code</h3>
        <p>Lantern PDF SDK turns HTML and Word into PDFs, fills forms and signs, from Node, .NET, Python and Java.</p>
        <a href={DEV_SITE} target="_blank" rel="noopener" onclick={follow}>See it for developers</a>
      </div>
    </section>
  {/if}

  <footer>
    <span>Lantern PDF is free and open source.</span>
    {#if DEV_SITE}<a href={DEV_SITE} target="_blank" rel="noopener" onclick={follow}>Lantern PDF SDK for developers</a>{/if}
    <a href={SOURCE} target="_blank" rel="noopener" onclick={follow}>Source code</a>
  </footer>
</main>

<style>
  .home {
    --side: clamp(32px, 6vw, 96px);
    --head: 72px;
    position: absolute;
    inset: 0;
    z-index: 4;
    display: grid;
    grid-template-rows: repeat(4, max-content);
    /* Never wider than the window, however long the name of a file is. */
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    overflow: hidden auto;
    background: var(--violet);
    color: var(--on-violet);
    transform-origin: 0 100%;
  }
  /* The lantern of the logo, beside the words where there is room. */
  .scene {
    position: absolute;
    top: 50%;
    right: clamp(12px, 4.5vw, 90px);
    height: min(100% - 20px, 37vw, 580px);
    aspect-ratio: 46 / 40;
    transform: translateY(-50%);
  }
  .scene > :global(svg) {
    width: 100%;
    height: 100%;
  }
  /* On a narrow screen it hangs above them, and takes the height that they leave. */
  @media (max-width: 1060px) and (min-height: 481px) {
    .scene {
      position: static;
      flex: 1 1 0;
      min-height: 120px;
      max-height: 460px;
      aspect-ratio: auto;
      margin: 0 0 18px;
      transform: none;
    }
    .home:not(.again) .words {
      justify-content: flex-end;
    }
  }
  @media (max-width: 620px) and (max-height: 480px) {
    .scene {
      display: none;
    }
  }
  /* Beside the lantern the hint has a line of its own. */
  @media (min-width: 1061px) {
    .home:not(.again) .or {
      flex-basis: 100%;
    }
  }
  @media (max-width: 960px) and (max-height: 480px) {
    .home:not(.again) .or {
      display: none;
    }
  }
  header {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
    align-items: center;
    justify-content: space-between;
    min-height: var(--head);
    padding: 0 var(--side);
    /* As in the logo on violet. */
    --second: var(--light);
  }
  h1,
  h2,
  p {
    margin: 0;
  }
  a {
    color: inherit;
    text-underline-offset: 3px;
  }
  nav {
    --pad: 12px;
    display: flex;
    gap: 8px;
    margin-right: calc(-1 * var(--pad));
  }
  nav > * {
    display: flex;
    align-items: center;
    min-height: 44px;
    padding: 0 var(--pad);
    border-radius: var(--corner);
    font-size: 17px;
    font-weight: 600;
    text-decoration: none;
  }
  nav > *:hover {
    background: var(--violet-deep);
  }
  /* One row beside the logo on phones too. The narrowest keep the second link in the footer only. */
  @media (max-width: 460px) {
    nav {
      --pad: 7px;
      gap: 0;
    }
    nav > * {
      font-size: 16px;
    }
  }
  @media (max-width: 389px) {
    h1 :global(.word) {
      height: 17px;
    }
  }
  /* Many Android phones are 360 wide. */
  @media (max-width: 374px) {
    nav {
      --pad: 6px;
    }
    nav > * {
      font-size: 15px;
    }
    h1 :global(.word) {
      height: 16px;
    }
  }
  @media (max-width: 359px) {
    nav a + a {
      display: none;
    }
  }
  .wide {
    white-space: pre;
  }
  @media (max-width: 580px) {
    .wide,
    nav button + a {
      display: none;
    }
  }
  /* The first screen is the headline. The heading below it looks in, so that people see there is more. */
  .words {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: calc(100dvh - var(--head) - 104px);
    padding: 12px 32px clamp(10px, 3vh, 28px) var(--side);
  }
  h2 {
    font-size: clamp(40px, min(6.5vw, 14vh), 108px);
    line-height: 0.98;
    font-weight: 700;
    letter-spacing: -0.028em;
    text-wrap: balance;
  }
  .about {
    text-wrap: balance;
    max-width: 33em;
    margin: clamp(14px, 2.6vh, 28px) 0 clamp(16px, 3vh, 32px);
    font-size: clamp(18px, 1.65vw, 24px);
    line-height: 1.3;
  }
  /* The name of a file can be one long word. */
  .problems p {
    overflow-wrap: anywhere;
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 20px;
  }
  .go .button {
    min-height: 60px;
    padding: 0 30px;
    border-radius: 13px;
    font-size: 21px;
  }
  .go .second {
    gap: 12px;
    padding: 0 26px 0 22px;
    outline: 2px solid var(--on-violet);
    outline-offset: -2px;
  }
  .go .second:hover {
    background: var(--violet-deep);
  }
  .go .second:focus-visible {
    outline: 3px solid var(--light);
    outline-offset: 2px;
  }
  .or,
  .undone {
    color: var(--on-violet-soft);
    font-size: 17px;
  }
  .finger {
    display: none;
  }
  @media (hover: none) {
    .mouse {
      display: none;
    }
    .finger {
      display: inline;
    }
  }
  .next {
    max-width: 32em;
    margin-top: 14px;
    font-size: 17px;
  }
  .next:empty {
    margin: 0;
  }
  .undone {
    max-width: 32em;
    margin-top: 14px;
  }
  .undone span {
    margin-right: 14px;
  }
  .busy {
    font-size: 19px;
    font-weight: 600;
  }
  .about button,
  .undone button,
  .kept button {
    min-height: 44px;
    margin-right: 14px;
    color: var(--on-violet);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .home:focus {
    outline: none;
  }
  .open-again {
    --width: clamp(320px, 31vw, 460px);
    --away: clamp(28px, 5vw, 80px);
    position: relative;
    grid-area: 2 / 1 / 3 / 2;
    align-self: center;
    justify-self: end;
    box-sizing: border-box;
    width: var(--width);
    margin: 12px var(--away) 12px 0;
    padding: 12px;
    background: var(--violet-deep);
    border-radius: var(--corner-l);
  }
  .again .words {
    grid-area: 2 / 1 / 3 / 2;
    padding-right: calc(clamp(320px, 31vw, 460px) + clamp(28px, 5vw, 80px) + 28px);
  }
  .again h2 {
    font-size: clamp(40px, min(5.6vw, 11vh), 92px);
  }
  h3 {
    margin: 0;
    padding: 6px 12px 4px;
    font-size: 17px;
    font-weight: 600;
  }
  .table-below {
    display: block;
    width: 100%;
    margin-bottom: 8px;
    padding: 12px 14px;
    background: var(--light);
    color: var(--on-light);
    border-radius: 13px;
    text-align: left;
  }
  .table-below:hover {
    background: var(--light-hover);
  }
  .name,
  .more {
    display: block;
  }
  .name {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    font-size: 15px;
  }
  .recent > div {
    display: flex;
    align-items: center;
  }
  .file {
    flex: 1;
    min-width: 0;
    min-height: 54px;
    padding: 5px 12px;
    border-radius: var(--corner);
    text-align: left;
  }
  .file .more {
    color: var(--on-violet-soft);
  }
  .drop {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--corner);
    color: var(--on-violet-soft);
  }
  .file:hover,
  .drop:hover {
    background: var(--violet);
  }
  .open-again button:focus-visible {
    outline: 3px solid var(--on-violet);
    outline-offset: -3px;
  }
  .open-again .table-below:focus-visible {
    outline-color: var(--on-light);
  }
  .kept {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 14px;
    padding: 2px 12px 0;
    color: var(--on-violet-soft);
    font-size: 15px;
  }
  .kept span {
    flex: 1 0 auto;
  }
  .kept button {
    margin: 0;
  }
  @media (forced-colors: active) {
    .open-again {
      border: 1px solid;
    }
  }
  /* In a low window each file takes one line, so the heading below stays in view. */
  @media (min-width: 1001px) and (max-height: 800px) {
    .table-below {
      margin-bottom: 2px;
      padding: 8px 14px;
    }
    .file {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 44px;
      padding-block: 0;
    }
    .file .name {
      flex: 1;
    }
    .again .about {
      margin: 12px 0 16px;
    }
    .open-again {
      margin-block: 0;
      padding-block: 8px 4px;
    }
  }
  /* Below the words, where there is no room beside them. */
  @media (max-width: 1000px) {
    .again {
      grid-template-rows: repeat(5, max-content);
    }
    .again .words {
      grid-area: auto;
      min-height: 0;
      padding-right: 32px;
    }
    .open-again {
      grid-area: auto;
      align-self: start;
      justify-self: stretch;
      width: auto;
      margin: 0 32px 0 var(--side);
    }
  }

  .can {
    padding: 34px var(--side) 72px;
  }
  .can h3 {
    padding: 0;
    font-size: 24px;
  }
  .apps {
    padding: 0 var(--side) 72px;
  }
  .apps h3 {
    padding: 0;
    font-size: 24px;
    outline: none;
  }
  .apps > p {
    margin: 6px 0 0;
    color: var(--on-violet-soft);
    font-size: 17px;
  }
  .apps li a,
  .first a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    color: var(--on-violet);
    font-weight: 600;
  }
  .apps li a {
    display: flex;
    width: fit-content;
    margin-top: 10px;
    padding: 0 18px;
    border-radius: 10px;
    background: var(--light);
    color: #14181b;
    text-decoration: none;
  }
  .build {
    display: flex;
    align-items: flex-start;
    gap: 24px;
    margin: 0 var(--side) 72px;
    padding: clamp(22px, 3vw, 36px);
    background: var(--violet-deep);
    border-radius: var(--corner-l);
  }
  .build svg {
    flex: none;
    width: 92px;
  }
  @media (max-width: 480px) {
    .build {
      flex-direction: column;
      gap: 8px;
      margin-bottom: 48px;
    }
    .build svg {
      width: 76px;
      margin-left: -4px;
    }
  }
  .build h3 {
    padding: 0;
    font-size: 24px;
    line-height: 1.2;
  }
  .build p {
    max-width: 38em;
    margin: 6px 0 0;
    color: var(--on-violet-soft);
    font-size: 17px;
    text-wrap: pretty;
  }
  .build a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    margin-top: 6px;
    font-weight: 600;
  }
  .code {
    fill: none;
    stroke: var(--violet);
    stroke-width: 9;
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
    gap: 34px clamp(28px, 4vw, 64px);
    margin: 24px 0 0;
    padding: 0;
    list-style: none;
  }
  /* A page of its own beside the words, small, so that the words lead. */
  li {
    display: flex;
    align-items: flex-start;
    gap: 18px;
    color: var(--on-violet-soft);
    font-size: 17px;
    text-wrap: pretty;
  }
  strong {
    display: block;
    color: var(--on-violet);
    font-size: 19px;
    font-weight: 600;
  }
  li svg {
    flex: none;
    width: 76px;
  }
  .paper {
    fill: var(--paper);
  }
  .behind {
    fill: #c6afff;
  }
  .light {
    fill: var(--light);
  }
  .line {
    fill: none;
    stroke: #d9cbff;
    stroke-width: 5;
  }
  .figure,
  .sky {
    fill: var(--violet);
  }
  .sky {
    fill: #a27bff;
  }
  .hold {
    fill: none;
    stroke: var(--light);
    stroke-width: 6;
  }
  .bars {
    fill: #14181b;
  }
  .snip {
    fill: none;
    stroke: #ff8a7a;
    stroke-width: 4;
  }
  .was {
    fill: none;
    stroke: #fff;
    stroke-width: 2.4;
    stroke-dasharray: 6 5;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    gap: 0 28px;
    padding: 10px var(--side) max(18px, env(safe-area-inset-bottom));
    background: var(--violet-deep);
    line-height: 44px;
  }
  footer span {
    flex: 1 0 auto;
    color: var(--on-violet-soft);
  }
  footer a:hover {
    text-decoration-thickness: 2px;
  }

  /* Both buttons side by side, or a small phone has to scroll. */
  @media (max-width: 480px) {
    .go {
      gap: 12px 10px;
    }
  }
  @media (max-width: 405px) {
    .go .button.button {
      min-height: 54px;
      padding: 0 18px;
      font-size: 19px;
    }
    .second :global(svg) {
      display: none;
    }
  }

  /* On a phone the pages pass by under the finger. */
  @media (max-width: 760px) {
    .home {
      --side: 20px;
      --head: 60px;
    }
    /* Room above of its own, as the two can stand below each other here. */
    header {
      row-gap: 6px;
      padding: max(24px, env(safe-area-inset-top) + 12px) 20px 8px;
    }
    .words {
      padding-right: 20px;
      padding-bottom: 12px;
    }
    h2 {
      font-size: clamp(32px, min(12.4vw, 10vh), 76px);
    }
    .open-again {
      margin: 4px 12px 0;
    }
    .again .words {
      padding-right: 20px;
    }
    .again h2 {
      font-size: clamp(32px, min(10vw, 8vh), 60px);
    }
    .can {
      padding-bottom: 48px;
    }
    footer span {
      flex-basis: 100%;
    }
  }

  /* A phone held sideways. */
  @media (max-height: 480px) {
    .home {
      --head: 48px;
    }
    header {
      padding-block: max(10px, env(safe-area-inset-top)) 0;
    }
    .words {
      padding-top: 0;
      padding-bottom: 6px;
    }
    h2 {
      font-size: 38px;
    }
    br {
      display: none;
    }
    .about {
      margin: 6px 0 10px;
      font-size: 17px;
    }
    .go .button {
      min-height: 48px;
    }
  }
  /* White pages on a white ground need an outline. */
  @media (forced-colors: active) {
    .paper,
    .behind {
      stroke: var(--ink);
      stroke-width: 2;
    }
    .was {
      stroke: var(--ink);
    }
    /* Paper is white in every scheme. */
    .figure {
      fill: #000;
    }
  }
</style>
