<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Look } from '../core/recipe.ts';
  import { count } from '../core/words.ts';
  import Corners from './Corners.svelte';
  import Crop from './Crop.svelte';
  import type { Desk } from './desk.svelte.ts';
  import Icon from './Icon.svelte';
  import type { Sitting } from './scan.svelte.ts';

  let { desk, sitting, notices }: { desk: Desk; sitting: Sitting; notices: Snippet } = $props();

  const LOOKS: [look: Look, name: string, spoken: string][] = [
    ['colour', 'Colour', 'Colour'],
    ['grey', 'Grey', 'Grey'],
    ['black', 'B&W', 'Black and white'],
    ['photo', 'Original', 'Original light and colours'],
  ];

  let wide = $state(0);
  let tall = $state(0);
  /** A corner has the keyboard. */
  let keys = $state(false);
  const hand = $derived(sitting.hand);
  const camera = $derived(desk.host.camera);
  const face = $derived(sitting.face);
  const fits = $derived(face ? Math.max(Math.min((wide - 40) / face.width, (tall - 40) / face.height), 0.01) : 1);

  let canvas = $state<HTMLCanvasElement>();
  $effect(() => {
    if (!canvas || !face) return;
    canvas.width = face.width;
    canvas.height = face.height;
    canvas.getContext('2d')!.drawImage(face, 0, 0);
  });

  /** The button that goes on has the keyboard, so that Enter leads through the whole scan. */
  const first = (node: HTMLElement) => node.focus({ preventScroll: true });

  /** Returns true when the key was used. */
  export function key(event: KeyboardEvent): boolean {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'o') void (sitting.once || sitting.finishing || sitting.photograph('files'));
    else if (event.key !== 'Escape') return false;
    else if (sitting.leaving) sitting.stay();
    else if (hand && sitting.step === 'look') sitting.back();
    else if (hand && sitting.step === 'crop' && !sitting.direct) sitting.framed(false);
    else sitting.leave();
    return true;
  }
</script>

<main class="scan" aria-labelledby="scan">
  <header>
    <h1 id="scan">{hand && sitting.step === 'crop' ? 'Crop' : sitting.once ? 'Lay flat' : 'Scan'}</h1>
    <p>{#if sitting.of > 1 && (hand || sitting.reading)}{sitting.once ? 'Picture' : 'Photo'} {sitting.nth} of {sitting.of}{:else if sitting.laid}{count(sitting.laid, 'page')} added{/if}</p>
    <button class="button" aria-disabled={sitting.finishing} onclick={() => sitting.leave()}><Icon name="shut" />Close</button>
  </header>

  <div class="stage" bind:clientWidth={wide} bind:clientHeight={tall}>
    {#if hand && sitting.step === 'corners'}
      <Corners picture={hand.picture} size={hand.size} corners={hand.corners} turned={hand.turned} onmove={(corners) => sitting.move(corners)} onsay={(text) => (desk.said = text)} onkeys={(now) => (keys = now)} />
    {:else if hand && sitting.step === 'crop' && face}
      <Crop picture={face} crop={hand.crop} onframe={(crop) => sitting.keepOnly(crop)} onsay={(text) => (desk.said = text)} onkeys={(now) => (keys = now)} />
      {#if sitting.finishing}<p class="busy over" role="status">Cropping</p>{/if}
    {:else if hand}
      {#if face}
        <canvas class="page" bind:this={canvas} style:width="{face.width * fits}px" style:height="{face.height * fits}px">The page laid flat</canvas>
      {/if}
      {#if sitting.drawing || sitting.finishing}<p class="busy" role="status">{sitting.finishing ? 'Adding it' : face ? 'Drawing' : sitting.step === 'crop' ? 'Opening it' : 'Laying it flat'}</p>{/if}
    {:else if sitting.reading || sitting.finishing}
      <p class="busy" role="status">{!sitting.reading ? 'Adding it' : sitting.around.among ? 'Opening it' : 'Looking for the paper'}</p>
    {:else}
      <div class="empty">
        <svg viewBox="-16 -16 118 152" aria-hidden="true">
          <path class="paper" d="M0 0H58V28H86V120H0Z" />
          <path class="fold" d="M63 0 86 23H63Z" />
          <path class="line" d="M11 32h52M11 48h62M11 64h58M11 80h62M11 96h40" />
          <path class="mark" d="M-10 14V-10H14M72-10H96V14M96 106V130H72M14 130H-10V106" />
        </svg>
        <h2>{sitting.laid ? `${count(sitting.laid, 'page')} added` : camera ? 'Photograph a page' : 'Turn photos of paper into pages'}</h2>
        <p>{camera ? 'Put it on something darker, and keep all four corners in view.' : 'Choose photos of papers, or drop them here. They stay on this device.'}</p>
        <div class="go">
          {#if camera}
            <button class="button act" {@attach first} onclick={() => void sitting.photograph()}>{sitting.laid ? 'Next page' : 'Take photo'}</button>
            <button class="button plain" onclick={() => void sitting.photograph('files')}>Choose photos</button>
          {:else}
            <button class="button act" {@attach first} onclick={() => void sitting.photograph('files')}>Choose photos</button>
          {/if}
          {#if sitting.failed}<button class="button plain" onclick={() => sitting.again()}>Try again</button>{/if}
          {#if sitting.laid}<button class="button plain" onclick={() => void sitting.finish()}>Done</button>{/if}
        </div>
      </div>
    {/if}
    {@render notices()}
  </div>

  <footer>
    {#if sitting.leaving}
      <p class="ask">{sitting.left > 1 ? 'These photos are' : 'This photo is'} not added yet.</p>
      <div class="row">
        <button class="button plain" onclick={() => sitting.leave(true)}>Leave without {sitting.left > 1 ? 'them' : 'it'}</button>
        <button class="button act" {@attach first} onclick={() => sitting.stay()}>Keep scanning</button>
      </div>
    {:else if hand && sitting.step === 'corners'}
      <p class={{ ask: !hand.sure || !sitting.usable }}>
        {#if !sitting.usable}The corners cross. Move them apart.{:else if keys}Arrow keys move this corner. Shift moves it faster.{:else if hand.sure}Move a corner if it is not on the paper.{:else}The edges are not clear. Move the corners onto the paper.{/if}
      </p>
      <div class="row">
        {#if !sitting.once}
          {#if camera && sitting.of === 1}<button class="button plain" onclick={() => void sitting.retake()}>Retake</button>{:else}<button class="button plain" onclick={() => sitting.skip()}>Leave out</button>{/if}
        {/if}
        <button class="button plain" onclick={() => sitting.whole()}>Whole photo</button>
        <span class="gap"></span>
        <button class="button act" aria-disabled={!sitting.usable} {@attach first} onclick={() => sitting.straighten()}>Straighten</button>
      </div>
    {:else if hand && sitting.step === 'crop'}
      <p>{keys ? 'Arrow keys move this part of the frame. Shift moves it faster.' : 'Drag the frame to what you want to keep.'}{#if sitting.around.copies}{' '}{sitting.around.copies > 1 ? `Its ${sitting.around.copies} copies are` : 'Its copy is'} cropped too.{/if}</p>
      <div class="row many">
        <div class="tools">
          {#if sitting.direct}<button class="button plain" onclick={() => sitting.back()}><Icon name="corners" />Straighten</button>{/if}
          <button class="button plain" aria-label="Turn right" onclick={() => sitting.turn()}><Icon name="right" />Turn</button>
          <button class="button plain" aria-disabled={!hand.crop} onclick={() => sitting.keepOnly(null)}>Keep all</button>
        </div>
        <span class="gap"></span>
        <div class="tools">
          {#if sitting.direct}
            <button class="button act" {@attach first} aria-disabled={sitting.finishing} onclick={() => void sitting.finish()}>{sitting.nth < sitting.of ? 'Next picture' : 'Done'}</button>
          {:else}
            <button class="button plain" onclick={() => sitting.framed(false)}>Cancel</button>
            <button class="button act" {@attach first} onclick={() => sitting.framed()}>Crop</button>
          {/if}
        </div>
      </div>
    {:else if hand}
      <div class="looks" role="radiogroup" aria-label="Look">
        {#each LOOKS as [look, name, spoken] (look)}
          <label class={{ on: hand.look === look }}><input type="radio" name="look" checked={hand.look === look} aria-label={spoken} onchange={() => sitting.choose(look)} /><span>{name}</span></label>
        {/each}
      </div>
      <div class="row many">
        <div class="tools">
          <button class="button plain" aria-label="Back to the corners" onclick={() => sitting.back()}><Icon name="corners" />Corners</button>
          <button class="button plain" aria-label="Turn right" onclick={() => sitting.turn()}><Icon name="right" />Turn</button>
          <button class="button plain" onclick={() => sitting.frame()}><Icon name="crop" />Crop</button>
        </div>
        <span class="gap"></span>
        <div class="tools">
        {#if sitting.once}
          <button class="button act" {@attach first} aria-disabled={sitting.finishing} onclick={() => void sitting.finish()}>{sitting.nth < sitting.of ? 'Next picture' : 'Done'}</button>
        {:else if sitting.more}
          <button class="button act" {@attach first} onclick={() => sitting.next()}>Next photo</button>
        {:else}
          <button class="button plain" aria-disabled={sitting.finishing} onclick={() => sitting.next()}>Next page</button>
          <button class="button act" {@attach first} aria-disabled={sitting.finishing} onclick={() => void sitting.finish()}>Done</button>
        {/if}
        </div>
      </div>
    {/if}
  </footer>
</main>

<style>
  .scan {
    position: absolute;
    inset: 0;
    z-index: 3;
    display: grid;
    grid-template: 68px minmax(0, 1fr) auto / minmax(0, 1fr);
    background: var(--table);
    color: var(--ink);
  }
  header {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 20px 0 32px;
  }
  h1,
  h2,
  p {
    margin: 0;
  }
  h1 {
    font-size: 24px;
    line-height: 1.2;
  }
  header p {
    flex: 1;
    color: var(--ink-soft);
    font-weight: 600;
  }
  .stage {
    position: relative;
    display: grid;
    place-items: center;
    min-height: 0;
  }
  .page {
    display: block;
    background: var(--paper);
    box-shadow: var(--lift);
  }
  .busy {
    padding: 10px 18px;
    background: var(--bar);
    color: var(--bar-ink);
    border-radius: var(--corner);
    font-weight: 600;
  }
  .tools {
    display: flex;
    gap: 8px;
  }
  .page ~ .busy,
  .over {
    position: absolute;
    bottom: 28px;
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: 10px;
    max-width: 480px;
    padding: 0 24px;
    text-align: center;
  }
  .empty svg {
    width: clamp(90px, 22vh, 150px);
    margin-bottom: 14px;
    overflow: visible;
  }
  .paper {
    fill: var(--paper);
  }
  .fold {
    fill: var(--light);
  }
  .line {
    fill: none;
    stroke: var(--hover);
    stroke-width: 5;
  }
  .mark {
    fill: none;
    stroke: var(--act);
    stroke-width: 7;
  }
  .empty h2 {
    font-size: clamp(26px, 5vw, 34px);
    line-height: 1.1;
    text-wrap: balance;
  }
  .empty p {
    color: var(--ink-soft);
    font-size: 18px;
    text-wrap: balance;
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 14px;
  }
  .plain {
    background: var(--ticket);
  }
  .go .button,
  .row .act {
    min-height: 52px;
    padding: 0 24px;
    font-size: 18px;
  }
  footer {
    display: grid;
    justify-items: center;
    gap: 12px;
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
    padding: 12px 24px 24px;
  }
  footer:empty {
    padding: 0 0 24px;
  }
  footer p {
    color: var(--ink-soft);
    text-align: center;
  }
  footer .ask {
    color: var(--ink);
    font-weight: 600;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
  }
  .row .button {
    min-height: 52px;
  }
  .gap {
    flex: 1;
  }
  .looks {
    display: flex;
    gap: 2px;
    padding: 3px;
    background: var(--ticket);
    border-radius: var(--corner);
  }
  .looks label {
    position: relative;
    display: grid;
    place-items: center;
    min-width: 84px;
    min-height: 44px;
    padding: 0 14px;
    border-radius: var(--corner);
    font-weight: 600;
    cursor: pointer;
  }
  .looks label:hover {
    background: var(--hover);
  }
  .looks .on,
  .looks .on:hover {
    background: linear-gradient(225deg, transparent 5.9px, var(--act) 6.9px);
    color: var(--on-act);
  }
  .looks input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .looks label:has(:focus-visible) {
    outline: 3px solid var(--act);
    outline-offset: 2px;
  }
  @media (max-width: 760px) {
    .scan {
      grid-template-rows: 56px minmax(0, 1fr) auto;
    }
    header {
      padding: 0 8px 0 16px;
    }
    footer {
      gap: 10px;
      padding: 8px 12px max(14px, env(safe-area-inset-bottom));
    }
    .looks {
      width: 100%;
    }
    .looks label {
      flex: 1;
      min-width: 0;
      padding: 0 4px;
    }
  }
  @media (max-width: 480px) {
    /* Where only one of them fits, the word says more than its icon. */
    .row :global(svg) {
      display: none;
    }
    .go .button,
    .row .button {
      padding: 0 14px;
    }
    .row .act {
      padding: 0 18px;
    }
  }
  /* Two rows on a phone held upright: what changes the page, then what goes on. */
  @media (max-width: 560px) and (min-height: 481px) {
    .many {
      flex-wrap: wrap;
    }
    .many .gap {
      display: none;
    }
    .many .tools {
      width: 100%;
    }
    .many .button {
      flex: 1;
    }
  }
  @media (max-width: 370px) {
    .row,
    .tools {
      gap: 5px;
    }
    .row .button.button {
      padding: 0 9px;
      font-size: 16px;
    }
  }
  /* A phone held sideways: the photo needs the height. */
  @media (max-height: 480px) {
    .scan {
      grid-template-rows: 48px minmax(0, 1fr) auto;
    }
    footer {
      display: flex;
      max-width: none;
      justify-content: center;
      padding: 4px 12px 8px;
    }
    footer > p {
      flex: 1;
      text-align: left;
    }
    .row,
    .looks {
      width: auto;
    }
    .looks label {
      flex: none;
      padding: 0 10px;
    }
    .row :global(svg) {
      display: none;
    }
    .gap {
      display: none;
    }
    .empty svg {
      display: none;
    }
  }
  @media (max-height: 480px) and (max-width: 640px) {
    footer {
      flex-wrap: wrap;
      gap: 4px 12px;
    }
    .row,
    .tools {
      gap: 5px;
    }
    .row .button.button {
      padding: 0 9px;
    }
    .looks label {
      padding: 0 8px;
    }
  }
  @media (forced-colors: active) {
    .paper,
    .line {
      stroke: var(--ink);
      stroke-width: 2;
    }
    /* Paper is white in every scheme. */
    .line {
      stroke: #000;
    }
  }
</style>
