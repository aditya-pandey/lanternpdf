<script lang="ts">
  import { cubicIn } from 'svelte/easing';
  import type { Desk } from './desk.svelte.ts';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';

  let { desk }: { desk: Desk } = $props();

  /** Only what works today. Each one stands on the table as a page. */
  const CAN = [
    { art: 'read', name: 'Read', says: 'Open one PDF and scroll through it. Search it, copy from it, and come back to the page where you stopped.' },
    { art: 'merge', name: 'Merge', says: 'Add as many PDFs as you like. Their pages lie side by side and leave as one file.' },
    { art: 'order', name: 'Reorder', says: 'Lift a page and put it where it belongs, by mouse, by finger or by keyboard.' },
    { art: 'split', name: 'Split', says: 'Cut the table between any two pages. Each part is saved as a PDF of its own.' },
    { art: 'turn', name: 'Turn', says: 'Turn, copy or remove single pages. Your own files stay as they are.' },
    { art: 'scan', name: 'Scan', says: 'Photograph a paper, or choose a photo of it with Scan paper. It is laid flat and lit evenly, and lies next to the rest.' },
    { art: 'black', name: 'Black out', says: 'What lies under a black box stays out of the new file, and that is checked before it is saved.' },
    { art: 'size', name: 'Fit a size', says: 'Under 200 KB, 2 MB or a limit of your own. Only pictures get softer, and only as much as needed.' },
    { art: 'clean', name: 'Remove hidden data', says: 'Names on comments, camera location and old titles are taken out of the file you export.' },
  ] as const;

  /** Where one file did not fit, the last table that did is still on the device. */
  const UNDONE = {
    yes: 'kept on this device.',
    no: 'here, but this device could not keep everything.',
    'other window': 'here until you close this window.',
  };

  /** What was pressed stays. What the pointer or the keyboard is on goes before it. */
  let picked = $state<number | null>(null);
  let over = $state<number | null>(null);
  const shown = $derived(over ?? picked);
  /** With nothing chosen, the first page is up, so that people see what pages do here. */
  const up = $derived(shown ?? 0);

  /** What a page does is said where a problem stands, so asking for it also puts the problem away. */
  function press(i: number) {
    picked = picked === i && !desk.problems.length ? null : i;
    desk.problems = [];
  }

  /** The page of the logo, with its folded corner. */
  const SHEET = 'M0 0H58V28H86V120H0Z';
  const FOLD = 'M63 0 86 23H63Z';

  /** The whole screen is picked up like a page, and the table is under it. */
  const liftOff = (_: Element) => ({
    duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 460,
    easing: cubicIn,
    css: (_t: number, gone: number) => `transform: translate(${gone * 34}vw, calc(${gone * -100}vh - ${gone * 19}vw)) rotate(${gone * 15}deg)`,
  });
</script>

<main class="home on-violet" out:liftOff>
  <svg class="lantern" viewBox="35 12 186 230" aria-hidden="true">
    <path fill="#FFFFFF" d="M102 49 V38 A26 26 0 0 1 154 38 V49 H139 V38 A11 11 0 0 0 117 38 V49 Z" />
    <path fill="#FFC91F" d="M169.88 62.88 A1.24 1.24 0 0 1 169 65 L87 65 A1.24 1.24 0 0 1 86.12 62.88 L102 47 L154 47 Z" />
    <path class="left" fill="#FFC91F" d="M72.88 76.12 A1.24 1.24 0 0 1 75 77 L75 189 A1.24 1.24 0 0 1 72.88 189.88 L37.12 154.12 A7.24 7.24 0 0 1 35 149 L35 117 A7.24 7.24 0 0 1 37.12 111.88 Z" />
    <path class="right" fill="#FF8A1F" d="M181 77 A1.24 1.24 0 0 1 183.12 76.12 L218.88 111.88 A7.24 7.24 0 0 1 221 117 L221 149 A7.24 7.24 0 0 1 218.88 154.12 L183.12 189.88 A1.24 1.24 0 0 1 181 189 Z" />
    <path fill="#FFFFFF" d="M84 77 A3 3 0 0 1 87 74 L123 74 A3 3 0 0 1 126 77 L126 117 A3 3 0 0 0 129 120 L169 120 A3 3 0 0 1 172 123 L172 189 A3 3 0 0 1 169 192 L87 192 A3 3 0 0 1 84 189 Z" />
    <path fill="#FFC91F" d="M134 77 A1.24 1.24 0 0 1 136.12 76.12 L169.88 109.88 A1.24 1.24 0 0 1 169 112 L137 112 A3 3 0 0 1 134 109 Z" />
    <path fill="#FF8A1F" d="M86.12 203.12 A1.24 1.24 0 0 1 87 201 L169 201 A1.24 1.24 0 0 1 169.88 203.12 L156.12 216.88 A7.24 7.24 0 0 1 151 219 L105 219 A7.24 7.24 0 0 1 99.88 216.88 Z" />
    <path fill="#FFC91F" d="M102 231 A3 3 0 0 1 105 228 L151 228 A3 3 0 0 1 154 231 L154 239 A3 3 0 0 1 151 242 L105 242 A3 3 0 0 1 102 239 Z" />
    <path class="window" fill="none" d="M93 83H117V129H163V183H93Z" />
  </svg>

  <header>
    <h1><span class="spoken">Lantern PDF</span><Logo /></h1>
    <p>Free. No account. No upload.</p>
  </header>

  <div class="words">
    <h2>All your PDFs<br /> on one table.</h2>
    {#if desk.problems.length}
      <div class="about problems" role="alert">
        {#each desk.problems as problem}<p>{problem}</p>{/each}
        <button onclick={() => (desk.problems = [])}>Dismiss</button>
      </div>
    {:else}
      <p class="about">
        {#if shown === null}
          Read or scan, put pages in order, black out what is private, and export one file that fits. Nothing leaves this device.
        {:else}
          {CAN[shown]!.says}
        {/if}
      </p>
    {/if}
    <div class="go">
      <button class="button light" onclick={() => desk.pick()}>Choose files</button>
      <button class="button second" onclick={() => desk.scan()}><Icon name="scan" />Scan paper</button>
      {#if desk.opening || desk.fetching}
        <span class="busy opening" role="status">{desk.opening ? `Opening file ${desk.opening.done + 1} of ${desk.opening.of}` : 'Opening'}</span>
      {:else}
        <span class="or mouse">or drop PDFs and photos anywhere</span>
        <span class="or finger">PDF, JPEG and PNG</span>
      {/if}
    </div>
    {#if desk.canRedo}
      <p class="undone">
        <span>The files you undid are still {UNDONE[desk.kept]}</span>
        <button onclick={() => desk.bringBack()}>Bring them back</button>
        <button onclick={() => desk.clear()}>Forget them</button>
      </p>
    {/if}
  </div>

  <ul aria-label="What it does" onpointerleave={() => (over = null)}>
    {#each CAN as can, i (can.art)}
      <li>
        <span class="spoken" id="can-{can.art}">{can.says}</span>
        <button
          class={{ up: up === i }}
          aria-pressed={picked === i}
          aria-describedby="can-{can.art}"
          onclick={() => press(i)}
          onpointerenter={(e) => e.pointerType === 'mouse' && (over = i)}
          onfocus={(e) => e.currentTarget.matches(':focus-visible') && (over = i)}
          onblur={() => (over = null)}
        >
          <svg viewBox="0 0 104 120" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
            {#if can.art === 'read'}
              <path class="paper" d={SHEET} />
              <path class="light" d={FOLD} />
              <path class="light" d="M7 49h50v15H7z" />
              <path class="line" d="M11 32h34M11 56h42M61 56h13M11 72h62M11 88h55M11 104h62" />
            {:else if can.art === 'merge'}
              <path class="behind" d="M0 0H58V28H86V134H0Z" transform="translate(14 -14)" />
              <path class="paper" d={SHEET} />
              <path class="light" d={FOLD} />
              <path class="line" d="M11 32h52M11 44h62M11 56h58M11 80h62M11 92h40" />
            {:else if can.art === 'order'}
              <path class="light" d="M0-10h7v130H0z" />
              <path class="paper" d={SHEET} transform="translate(17)" />
              <path class="light" d={FOLD} transform="translate(17)" />
              <path class="figure" d="M54 38h12v58H54V54l-11 5V48z" />
            {:else if can.art === 'split'}
              <path class="paper" d="M0 0H58V28H86V54H0Z" />
              <path class="light" d={FOLD} />
              <path class="paper" d="M10 66H96V120H10Z" />
              <path class="line" d="M11 32h52M11 43h62M21 80h62M21 92h40" />
              <path class="snip" d="M-4 60H102" />
            {:else if can.art === 'turn'}
              <g transform="translate(103.2 46) rotate(90) scale(.86)">
                <path class="paper" d={SHEET} />
                <path class="light" d={FOLD} />
                <path class="line" d="M13 108V32M26 108V32M39 108V42M52 108V66" />
              </g>
            {:else if can.art === 'scan'}
              <path class="sky" d="M0 0H86V120H0Z" />
              <path class="paper" d="M17 24 66 15 76 98 11 104Z" />
              <path class="line" d="M25 42 60 36M25 57 63 52M24 72 65 68M23 87 52 84" />
              <path class="hold" d="M16 41 17 24 34 21M49 18 66 15 68 32M74 81 76 98 59 99.6M28 102.4 11 104 12.200 87" />
            {:else if can.art === 'black'}
              <path class="paper" d={SHEET} />
              <path class="light" d={FOLD} />
              <path class="line" d="M11 32h52M11 56h24M11 80h62M11 104h36" />
              <path class="bars" d="M43 50h30v12H43zM11 86h45v12H11z" />
            {:else if can.art === 'size'}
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
          <span class="called">{can.name}</span>
        </button>
      </li>
    {/each}
  </ul>
</main>

<style>
  .home {
    /* The lit edge that the pages stand on. */
    --beam: clamp(56px, 5.6vw, 84px);
    --side: clamp(32px, 6vw, 96px);
    --high: clamp(74px, 18vh, 172px);
    --head: 72px;
    position: absolute;
    inset: 0;
    z-index: 4;
    display: grid;
    grid-template-rows: auto minmax(min-content, 1fr) max-content;
    overflow: hidden auto;
    background: var(--violet);
    color: var(--on-violet);
    transform-origin: 0 100%;
  }
  /* The lantern of the logo, where the words leave room for it. */
  .lantern {
    position: absolute;
    grid-area: 2 / 1 / 3 / 2;
    align-self: center;
    right: clamp(40px, 8.5vw, 150px);
    height: min(100% - 24px, 34vw, 420px);
    margin: 0;
    pointer-events: none;
    animation: lit 420ms cubic-bezier(0.2, 0.8, 0.3, 1) backwards;
  }
  /* Its sides unfold from the page. */
  .left,
  .right {
    transform-box: fill-box;
    transform-origin: 100% 50%;
    animation: unfold 480ms 160ms cubic-bezier(0.2, 0.8, 0.3, 1) backwards;
  }
  .right {
    transform-origin: 0 50%;
  }
  @media (max-width: 1060px), (max-height: 480px) {
    .lantern {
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
    padding: 0 32px 0 var(--side);
    /* As in the logo on violet. */
    --second: var(--light);
  }
  h1,
  h2,
  p {
    margin: 0;
  }
  header p {
    font-weight: 600;
  }
  .words {
    align-self: center;
    padding: 12px 32px clamp(10px, 3vh, 28px) var(--side);
  }
  h2 {
    font-size: clamp(46px, min(8.4vw, 15.5vh), 128px);
    line-height: 0.93;
    font-weight: 600;
    letter-spacing: -0.028em;
    text-wrap: balance;
  }
  /* A low window keeps the names on the ledge whole. */
  @media (min-width: 761px) and (max-height: 740px) {
    h2 {
      font-size: clamp(46px, min(8.4vw, 11.5vh), 128px);
    }
  }
  .about {
    text-wrap: balance;
    max-width: 33em;
    min-height: 2.6em;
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
  .undone button {
    min-height: 44px;
    margin-right: 14px;
    color: var(--on-violet);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  ul {
    position: relative;
    display: flex;
    gap: clamp(4px, 1vw, 20px);
    margin: 0;
    padding: clamp(26px, 5vh, 44px) 24px 0 var(--side);
    list-style: none;
  }
  /* The lit edge of the table. Every page stands on it, and its name is written there. */
  ul {
    /* For Android, which paints the strip below in the same colour (`followColours`). */
    --ground: var(--light);
    background: linear-gradient(var(--light), var(--light)) 0 100% / 100% var(--beam) no-repeat;
    animation: reach 480ms 160ms cubic-bezier(0.2, 0.8, 0.3, 1) backwards;
  }
  li {
    flex: 1 1 0;
    min-width: 0;
  }
  .up {
    z-index: 1;
  }
  li button {
    position: relative;
    display: block;
    width: 100%;
    text-align: left;
  }
  svg {
    display: block;
    /* One pixel into the ledge, so no ground shows between the two. */
    height: calc(var(--high) + 1px);
    margin-bottom: -1px;
    max-width: 100%;
    overflow: visible;
    transform-origin: 40% 60%;
    transition: transform 320ms cubic-bezier(0.2, 0.9, 0.25, 1.15);
    animation: stand 380ms cubic-bezier(0.2, 0.8, 0.3, 1) backwards;
  }
  .up svg {
    transform: translate(-9%, -20%) rotate(var(--tilt));
    filter: drop-shadow(0 14px 14px rgb(30 0 104 / 0.4));
  }
  .called {
    display: flex;
    align-items: center;
    height: var(--beam);
    padding-right: 6px;
    color: var(--on-light);
    font-size: clamp(16px, 1.35vw, 20px);
    font-weight: 600;
    line-height: 1.05;
    animation: named 200ms backwards;
  }
  li button:focus-visible {
    outline: none;
  }
  li button:focus-visible .called {
    outline: 3px solid var(--on-light);
    outline-offset: -4px;
    margin: 0 -4px 0 -12px;
    padding-left: 12px;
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

  li:nth-child(1) :is(svg, .called) { animation-delay: 300ms; }
  li:nth-child(2) :is(svg, .called) { animation-delay: 340ms; }
  li:nth-child(3) :is(svg, .called) { animation-delay: 380ms; }
  li:nth-child(4) :is(svg, .called) { animation-delay: 420ms; }
  li:nth-child(5) :is(svg, .called) { animation-delay: 460ms; }
  li:nth-child(6) :is(svg, .called) { animation-delay: 500ms; }
  li:nth-child(7) :is(svg, .called) { animation-delay: 540ms; }
  li:nth-child(8) :is(svg, .called) { animation-delay: 580ms; }
  li:nth-child(9) :is(svg, .called) { animation-delay: 620ms; }
  @keyframes lit {
    from { opacity: 0; }
  }
  @keyframes unfold {
    from { transform: scaleX(0); }
  }
  @keyframes reach {
    from { background-size: 0 var(--beam); }
  }
  @keyframes stand {
    from { transform: translateY(-24%); opacity: 0; }
  }
  @keyframes named {
    from { opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    ul,
    svg,
    .lantern,
    .left,
    .right,
    .called {
      animation: none;
      transition: none;
    }
  }

  /* Both buttons side by side, or a small phone has to scroll. */
  @media (max-width: 480px) {
    .go {
      gap: 12px 10px;
    }
  }
  @media (max-width: 385px) {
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
      --beam: 52px;
      --side: 20px;
      --high: clamp(64px, 12vh, 100px);
      --head: 60px;
    }
    header {
      padding: 0 20px;
    }
    header p {
      font-size: 15px;
    }
    .words {
      padding-right: 20px;
      padding-bottom: 12px;
    }
    h2 {
      font-size: clamp(40px, min(15.4vw, 11vh), 84px);
    }
    .about {
      min-height: 3.9em;
    }
    ul {
      overflow-x: auto;
      overflow-y: hidden;
      gap: 6px;
      padding: 48px 20px 0;
      scroll-padding: 20px;
      scroll-snap-type: x proximity;
      scrollbar-width: none;
    }
    li {
      flex: none;
      width: 90px;
      min-width: min-content;
      scroll-snap-align: start;
    }
    .called {
      font-size: 16px;
    }
  }

  /* A phone held sideways. */
  @media (max-height: 480px) {
    .home {
      --beam: 44px;
      --high: 58px;
      --head: 48px;
    }
    .words {
      padding-top: 0;
      padding-bottom: 6px;
    }
    h2 {
      font-size: 42px;
    }
    br {
      display: none;
    }
    .about {
      min-height: 2.6em;
      margin: 8px 0 12px;
      font-size: 17px;
    }
    .go .button {
      min-height: 48px;
    }
    ul {
      padding-top: 30px;
    }
    /* The ledge has room for two lines. */
    .called {
      padding-right: 0;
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
    /* In one colour, as the logo is where there is no other. */
    .lantern path {
      fill: var(--ink);
    }
  }
  /* On a white ground the page is an outline, or it would be the darkest thing there. */
  @media (forced-colors: active) and (prefers-color-scheme: light) {
    .lantern .window {
      fill: var(--violet);
    }
  }
</style>
