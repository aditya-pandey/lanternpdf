<script lang="ts">
  import { flushSync, onMount, type Snippet, untrack } from 'svelte';
  import { count } from '../core/words.ts';
  import type { Link } from '../engine/pdfium.ts';
  import type { Book, Hit } from './book.svelte.ts';
  import Contents from './Contents.svelte';
  import type { Desk } from './desk.svelte.ts';
  import Find from './Find.svelte';
  import Icon from './Icon.svelte';
  import Leaf from './Leaf.svelte';
  import Logo from './Logo.svelte';
  import { toPage, toScreen } from './loupe.ts';
  import { calm, copied, fits, flow, GAP, letterAt, near, placeAt, rectsOf, usual, wordAt, yOf, type Entry, type InFlow } from './reading.ts';
  import Switch from './Switch.svelte';

  let { desk, book, notices, onarrange }: { desk: Desk; book: Book; notices: Snippet; onarrange: () => void } = $props();

  let scroll: HTMLDivElement;
  let long: HTMLDivElement;
  let find = $state<ReturnType<typeof Find>>();
  let whole = $state(0);
  let wide = $state(0);
  let tall = $state(0);
  const narrow = $derived(whole > 0 && whole < 760);
  const margin = $derived(narrow ? 8 : 28);
  const room = $derived(Math.max(wide - margin * 2, 1));

  /** Small choices about how to read, kept on this device. */
  const kept = (name: string) => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  };
  const keep = (name: string, value: string) => {
    try {
      localStorage.setItem(name, value);
    } catch {
      // Then it is asked again next time.
    }
  };
  let dark = $state(kept('lantern-pdf-dark') === 'yes');
  let finding = $state(false);

  // The scroll. Only the pages near the view exist.

  const sizes = $derived(book.leaves.map((l) => l.size));
  /** The usual page, which decides how large all are shown. It is settled at the start, so that pages which come in later leave the others as they are. */
  let normal = $state.raw(untrack(() => usual(sizes)));
  /** Pixels for each point, or as wide as the view. Until somebody chooses, pages start at a calm width. */
  let asked = $state<number | 'fit' | null>(null);
  const [least, most] = $derived([Math.min(calm(normal, room), fits(normal, room)) * 0.4, Math.max(fits(normal, room), 96 / 72) * 6]);
  const scale = $derived(asked === 'fit' ? fits(normal, room) : (asked ?? calm(normal, room)));
  const plan = $derived(flow(sizes, normal, room, scale));
  let range = $state.raw<[number, number]>([0, -1]);
  let resting = $state(true);
  /** The page somebody asked for. It counts as the one being read as long as it can be seen, even when the end of the file stops the scroll before it. */
  let aimed: number | null = null;

  function look() {
    const top = scroll.scrollTop;
    book.at = placeAt(plan, top + GAP);
    const seen = near(plan, top + 1, top + tall - 1);
    if (aimed !== null && (aimed < seen[0] || aimed > seen[1])) aimed = null;
    const last = top > 0 && top + tall >= plan.height - 2 ? sizes.length - 1 : null;
    book.page = aimed ?? last ?? placeAt(plan, top + tall * 0.35).page;
    const [from, to] = near(plan, top - tall, top + tall * 2);
    if (from !== range[0] || to !== range[1]) range = [from, to];
    if (back && Math.abs(book.page - back.landed) > 2) back = null;
  }
  let rest = 0;
  let idle = 0;
  function scrolled() {
    look();
    if (resting) resting = false;
    clearTimeout(rest);
    rest = window.setTimeout(() => (resting = true), 110);
    clearTimeout(idle);
    idle = window.setTimeout(() => desk.keepPlace(), 700);
  }
  /** Another width or another size: the same line stays at the top. */
  $effect(() => {
    if (!wide || !tall || !plan) return;
    // The height comes first. A sheet that is still short stops the scroll at 0, and that would become the place.
    long.style.width = `${plan.width + margin * 2}px`;
    long.style.height = `${plan.height}px`;
    untrack(() => {
      scroll.scrollTop = yOf(plan, book.at) - GAP;
      look();
    });
  });
  /** Pages came in between. What points at a page by its number points at another one now. */
  $effect(() => {
    if (!book.moves) return;
    untrack(() => {
      [aimed, grip, back, drag] = [null, null, null, null];
      unhold();
    });
  });
  onMount(() => () => (clearTimeout(rest), clearTimeout(idle), clearTimeout(tipping)));

  function jump(to: InFlow) {
    grip = null;
    aimed = to.page;
    scroll.scrollTop = yOf(plan, to) - (to.down ? 60 : GAP);
    look();
  }
  const toPageNumber = (n: number) => jump({ page: Math.min(Math.max(n, 0), sizes.length - 1), down: 0 });
  const inView = (n: number) => () => {
    const [x, y] = [scroll.scrollLeft - margin - plan.lefts[n]!, scroll.scrollTop - plan.tops[n]!];
    const inside = (v: number) => Math.min(Math.max(v, 0), 1);
    return { left: inside(x / plan.widths[n]!), top: inside(y / plan.heights[n]!), right: inside((x + wide) / plan.widths[n]!), bottom: inside((y + tall) / plan.heights[n]!) };
  };

  // Zooming keeps the point under the fingers, or the middle of the view, where it is.

  /** What the fingers are on. As long as they go on zooming there it stays the same, or rounding would let it creep away. */
  let grip: { x: number; y: number; place: InFlow; over: number; across: number; until: number } | null = null;
  function zoomTo(next: number | 'fit', at?: { x: number; y: number }) {
    const box = scroll.getBoundingClientRect();
    const [x, y] = at ? [at.x - box.left, at.y - box.top] : [wide / 2, tall / 2];
    if (!grip || performance.now() > grip.until || Math.hypot(grip.x - x, grip.y - y) > 2) {
      const place = placeAt(plan, scroll.scrollTop + y);
      const across = (scroll.scrollLeft + x - margin - plan.lefts[place.page]!) / plan.widths[place.page]!;
      grip = { x, y, place, over: scroll.scrollTop + y - yOf(plan, place), across, until: 0 };
    }
    const { place, over, across } = grip;
    grip.until = performance.now() + 300;
    // Only now, because the place was told by the old plan.
    flushSync(() => {
      if (next === 'fit') normal = usual(sizes);
      asked = next === 'fit' ? next : Math.min(Math.max(next, least), most);
    });
    scroll.scrollTop = yOf(plan, place) + over - y;
    scroll.scrollLeft = margin + plan.lefts[place.page]! + across * plan.widths[place.page]! - x;
    look();
  }
  const zoomBy = (by: 1 | -1) => {
    zoomTo(scale * (by > 0 ? 1.25 : 0.8));
    desk.said = `${Math.round((scale * 7200) / 96)} percent.`;
  };
  let pinch: { apart: number; scale: number; x: number; y: number } | null = null;
  function gestures(node: HTMLElement) {
    const wheel = (event: WheelEvent) => {
      aimed = null;
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(scale * Math.exp(-Math.min(Math.max(event.deltaY, -40), 40) * 0.01), { x: event.clientX, y: event.clientY });
    };
    const two = (event: TouchEvent) => {
      aimed = null;
      if (event.touches.length !== 2) return;
      if (event.cancelable) event.preventDefault();
      const [a, b] = [event.touches[0]!, event.touches[1]!];
      const apart = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const at = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      pinch ??= { apart, scale, ...at };
      node.scrollBy(pinch.x - at.x, pinch.y - at.y);
      pinch = { ...pinch, ...at };
      zoomTo((pinch.scale * apart) / Math.max(pinch.apart, 1), at);
    };
    const end = (event: TouchEvent) => event.touches.length < 2 && (pinch = null);
    // Only Apple's own engine has these, for two fingers on a trackpad.
    let began = 1;
    const spread = (event: Event) => {
      event.preventDefault();
      const { scale: by, clientX: x, clientY: y } = event as Event & { scale: number; clientX: number; clientY: number };
      if (event.type === 'gesturestart') began = scale;
      else if (!pinch) zoomTo(began * by, { x, y });
    };
    node.addEventListener('wheel', wheel, { passive: false });
    node.addEventListener('touchstart', two, { passive: false });
    node.addEventListener('touchmove', two, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    node.addEventListener('gesturestart', spread);
    node.addEventListener('gesturechange', spread);
    node.focus({ preventScroll: true });
    // Apple's engine asks this first, and offers no Copy when the chosen lines have left the screen.
    const offer = (event: Event) => held && !(event.target as Element).closest?.('input') && event.preventDefault();
    document.addEventListener('beforecopy', offer);
    return () => document.removeEventListener('beforecopy', offer);
  }

  // Choosing words. What is chosen is kept here, because pages that leave the view leave the document too.

  interface Point {
    leaf: number;
    at: number;
  }
  type Span = [Point, Point];
  const before = (a: Point, b: Point) => a.leaf < b.leaf || (a.leaf === b.leaf && a.at <= b.at);
  const ordered = (a: Point, b: Point): Span => (before(a, b) ? [a, b] : [b, a]);
  let ends = $state.raw<Span | null>(null);
  const held = $derived.by(() => {
    if (!ends) return null;
    const [a, b] = ordered(...ends);
    return a.leaf === b.leaf && a.at === b.at ? null : ([a, b] as Span);
  });
  /** A finger chooses with the browser's own handles and colours. */
  let finger = $state(false);
  const heldOn = (n: number): [number, number] | null => (!held || finger || n < held[0].leaf || n > held[1].leaf ? null : [n === held[0].leaf ? held[0].at : 0, n === held[1].leaf ? held[1].at : Infinity]);
  const shown = $derived.by(() => {
    const list = Array.from({ length: Math.max(0, range[1] - range[0] + 1) }, (_, i) => range[0] + i);
    // The browser's own selection ends when one of its two ends leaves the document.
    if (finger && held) for (const { leaf } of held) if (!list.includes(leaf)) list.push(leaf);
    return list;
  });

  function pointAt(x: number, y: number, itself = false): Point | null {
    const box = scroll.getBoundingClientRect();
    const [right, down] = [x - box.left + scroll.scrollLeft - margin, y - box.top + scroll.scrollTop];
    const { page: n } = placeAt(plan, down);
    const words = book.readNow(n);
    if (!words) return null;
    const { upright, turn } = book.leaves[n]!;
    const spot = toPage({ x: (right - plan.lefts[n]!) / plan.widths[n]!, y: (down - plan.tops[n]!) / plan.heights[n]! }, turn);
    return { leaf: n, at: letterAt(words, spot.x * upright.width, spot.y * upright.height, itself) ?? 0 };
  }
  /** What one, two or three clicks take. */
  function around(point: Point, clicks: number): Span {
    const words = book.readNow(point.leaf);
    if (clicks < 2 || !words?.text) return [point, point];
    const on = (at: number) => ({ leaf: point.leaf, at });
    if (clicks === 2) {
      const [from, to] = wordAt(words.text, point.at);
      return [on(from), on(to)];
    }
    const line = words.lines.find((l) => point.at >= l.at && point.at <= l.to);
    return line ? [on(line.at), on(line.to)] : [point, point];
  }

  let drag: { base: Span; clicks: number; start: [number, number]; x: number; y: number; moved: boolean } | null = null;
  /** The last press moved so far that it chose words. On a link it no longer counts as a click. */
  let pulled = false;
  function press(event: MouseEvent) {
    aimed = null;
    pulled = false;
    if (finger || event.button !== 0 || (event.target as Element).closest('button')) return;
    const box = scroll.getBoundingClientRect();
    if (event.clientX - box.left > scroll.clientWidth || event.clientY - box.top > scroll.clientHeight) return;
    // Left to itself the browser would choose by its own idea of where the letters are.
    event.preventDefault();
    scroll.focus({ preventScroll: true });
    const { clientX: x, clientY: y } = event;
    const clicks = Math.min(event.detail, 3);
    const point = pointAt(x, y, clicks > 1);
    if (!point) return void (ends = null);
    const base = event.shiftKey && ends ? ([ends[0], ends[0]] as Span) : around(point, clicks);
    drag = { base, clicks, start: [x, y], x, y, moved: false };
    ends = event.shiftKey && ends ? [ends[0], point] : base;
    requestAnimationFrame(creep);
  }
  function pull(event: MouseEvent) {
    if (!drag) return;
    if (!event.buttons) return release();
    const far = Math.hypot(event.clientX - drag.start[0], event.clientY - drag.start[1]);
    drag.moved ||= far > 3;
    pulled ||= far > 6;
    [drag.x, drag.y] = [event.clientX, event.clientY];
    if (drag.moved) reach(drag);
  }
  function reach(by: NonNullable<typeof drag>) {
    const point = pointAt(by.x, by.y, by.clicks > 1);
    if (!point) {
      // The words there are still on their way. They count even when the mouse is let go before they come.
      const so = ends;
      const later = () => {
        if (ends !== so || (drag && drag !== by)) return;
        reach(by);
        if (!drag) settle();
      };
      return void book.read(placeAt(plan, scroll.scrollTop + by.y - scroll.getBoundingClientRect().top).page).then(later, () => {});
    }
    if (!book.readNow(point.leaf)?.text.trim() && by.base[0].leaf === point.leaf)
      return say(book.leaves[point.leaf]!.marks.length ? 'A page with a black box is a picture, here and in the file you export. Its words cannot be chosen.' : 'This page is a picture, as in a scan. Its words cannot be chosen.');
    const [from, to] = around(point, by.clicks);
    const [a, b] = by.base;
    ends = before(a, from) ? [a, to] : [b, from];
  }
  /** The scroll follows a pointer that is held near its upper or lower edge. */
  function creep() {
    if (!drag) return;
    const box = scroll.getBoundingClientRect();
    const by = (Math.min(0, drag.y - box.top - 28) + Math.max(0, drag.y - box.bottom + 28)) / 3;
    if (by && drag.moved) {
      scroll.scrollBy(0, by);
      reach(drag);
    }
    requestAnimationFrame(creep);
  }
  function release() {
    if (!drag) return;
    drag = null;
    settle();
  }
  function settle() {
    mirror();
    if (held) void gather();
  }

  /** The browser has to know that something is chosen. Otherwise neither its menu nor the Mac's offers to copy. */
  function mirror() {
    if (finger || drag) return;
    const selection = getSelection();
    const lines = [...scroll.querySelectorAll<HTMLElement>('[data-at]')].flatMap((span) => {
      const leaf = Number(span.closest<HTMLElement>('[data-leaf]')!.dataset.leaf);
      const [from, to] = heldOn(leaf) ?? [0, 0];
      const at = Number(span.dataset.at);
      const text = span.firstChild as Text | null;
      return text && from < at + text.length && to > at ? [{ leaf, at, text, from: Math.max(from - at, 0), to: Math.min(to - at, text.length) }] : [];
    });
    lines.sort((a, b) => a.leaf - b.leaf || a.at - b.at);
    const [first, last] = [lines[0], lines.at(-1)];
    if (first && last) selection?.setBaseAndExtent(first.text, first.from, last.text, last.to);
    // Something older would be copied in its place.
    else if (selection && !selection.isCollapsed && scroll.contains(selection.anchorNode)) selection.removeAllRanges();
  }
  /** What a finger chose with the browser's handles. */
  function fingered() {
    if (!finger) return;
    const selection = getSelection();
    const end = (node: Node | null, offset: number): Point | null => {
      const span = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-at]');
      const leaf = span?.closest<HTMLElement>('[data-leaf]')?.dataset.leaf;
      return span && leaf !== undefined ? { leaf: Number(leaf), at: Number(span.dataset.at) + (node instanceof Text ? offset : 0) } : null;
    };
    if (!selection || selection.isCollapsed) return void (ends = null);
    const [a, b] = [end(selection.anchorNode, selection.anchorOffset), end(selection.focusNode, selection.focusOffset)];
    if (a && b) ends = [a, b];
  }
  function unhold() {
    ends = null;
    mirror();
  }

  function heldText(): string | null {
    if (!held) return '';
    const parts: string[] = [];
    for (let n = held[0].leaf; n <= held[1].leaf; n++) {
      const text = book.textNow(n);
      if (text === undefined) return null;
      parts.push(text.slice(n === held[0].leaf ? held[0].at : 0, n === held[1].leaf ? held[1].at : undefined));
    }
    return copied(parts.join('\n'));
  }
  /** Reads the chosen pages that were never on the screen, so they are ready when somebody copies. */
  async function gather(): Promise<void> {
    const now = held;
    if (!now) return;
    for (let n = now[0].leaf; n <= now[1].leaf && held === now; n++) await book.text(n);
  }
  const pictures = ([a, b]: Span) => Array.from({ length: b.leaf - a.leaf + 1 }, (_, i) => a.leaf + i).every((n) => !book.textNow(n)?.trim());
  const PICTURES = 'These pages are pictures, as in a scan. Their words cannot be copied.';
  async function copy(event: ClipboardEvent) {
    if (!held || (event.target instanceof Element && event.target.closest('input'))) return;
    const text = heldText();
    // The event goes on, but the browser holds nothing. So what was copied before stays on the clipboard.
    if (text !== null && !text.trim() && pictures(held)) return say(PICTURES);
    event.preventDefault();
    if (text !== null) {
      event.clipboardData?.setData('text/plain', text);
      desk.said = 'Copied.';
      return;
    }
    say(`Reading ${count(held[1].leaf - held[0].leaf + 1, 'page')} to copy…`);
    await gather();
    const all = heldText();
    if (!all) return;
    if (!all.trim() && held && pictures(held)) return say(PICTURES);
    await navigator.clipboard?.writeText(all).then(
      () => say('Copied.'),
      () => say('The words are ready now. Copy again.'),
    );
  }

  // Finding

  async function show(hit: Hit | null) {
    if (!hit) return;
    const words = await book.read(hit.leaf).catch(() => null);
    if (!words || book.hits[book.nth] !== hit) return;
    const n = hit.leaf;
    const { upright, turn } = book.leaves[n]!;
    const [rect] = rectsOf(words, hit.from, hit.to);
    if (!rect) return jump({ page: n, down: 0 });
    const spot = toScreen({ x: rect.x / upright.width, y: rect.y / upright.height, width: rect.width / upright.width, height: rect.height / upright.height }, turn);
    const [x, y] = [margin + plan.lefts[n]! + spot.x * plan.widths[n]!, plan.tops[n]! + spot.y * plan.heights[n]!];
    aimed = n;
    if (y < scroll.scrollTop + 76 || y > scroll.scrollTop + tall - 110) scroll.scrollTop = y - tall * 0.35;
    if (x < scroll.scrollLeft + 12 || x > scroll.scrollLeft + wide - 60) scroll.scrollLeft = x - wide * 0.4;
    look();
  }
  function openFind() {
    if (finding) find?.take();
    finding = true;
  }
  function closeFind() {
    finding = false;
    book.forgetSearch();
    scroll.focus({ preventScroll: true });
  }
  const search = (words: string) => void book.search(words, book.page, (hit) => void show(hit));

  // Contents, links and page numbers

  /** Opens by itself where there is room for it and something to show, until somebody closes it. */
  let opened = $state<boolean | null>(null);
  const contents = $derived(opened ?? (whole >= 1080 && !!book.entries.length && kept('lantern-pdf-contents') !== 'no'));
  function toggleContents(on: boolean) {
    opened = on;
    if (!narrow) keep('lantern-pdf-contents', on ? 'yes' : 'no');
    if (!on) scroll.focus({ preventScroll: true });
  }
  async function toEntry(entry: Entry) {
    if (narrow) opened = false;
    jump(await book.spot(entry.leaf, entry.at));
  }
  /** Where a link was pressed, so one step leads back. */
  let back = $state.raw<{ at: InFlow; page: number; landed: number } | null>(null);
  async function follow(n: number, link: Link, event: MouseEvent) {
    // The keyboard presses without a count.
    if (event.detail && pulled) return event.preventDefault();
    if ('url' in link) {
      if (desk.host.openLink) {
        event.preventDefault();
        desk.host.openLink(link.url).catch(() => say('The link could not be opened.'));
      }
      return;
    }
    event.preventDefault();
    const to = book.leafOf(n, link.page);
    if (to === null) return say(`Page ${link.page + 1} of this file is not among your pages.`);
    const from = { at: book.at, page: book.page };
    jump(await book.spot(to, link.at));
    back = { ...from, landed: to };
    desk.said = `Page ${to + 1}.`;
  }
  function goBack() {
    if (!back) return;
    const { at, page } = back;
    back = null;
    aimed = page;
    scroll.scrollTop = yOf(plan, at) - GAP;
    look();
    scroll.focus({ preventScroll: true });
  }

  let numbering = $state(false);
  function typed(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    const n = Number.parseInt(event.currentTarget.value, 10);
    numbering = false;
    scroll.focus({ preventScroll: true });
    if (event.key === 'Enter' && n) toPageNumber(n - 1);
  }

  let tip = $state('');
  let tipping = 0;
  function say(text: string) {
    if (tip !== text) desk.said = text;
    tip = text;
    clearTimeout(tipping);
    tipping = window.setTimeout(() => (tip = ''), 5000);
  }

  /** Returns true when the key was used. */
  export function key(event: KeyboardEvent): boolean {
    const main = event.metaKey || event.ctrlKey;
    const name = event.key.toLowerCase();
    const typing = (event.target as Element).matches('input');
    aimed = null;
    if (main) {
      if (name === 'f') openFind();
      else if (name === 'g') void show(book.step(event.shiftKey ? -1 : 1));
      else if (name === '+' || name === '=') zoomBy(1);
      else if (name === '-') zoomBy(-1);
      else if (name === '0') zoomTo('fit');
      else if (name === 'p') say('Lantern PDF cannot print yet.');
      else if (name === 'a' && !typing) {
        finger = false;
        ends = [
          { leaf: 0, at: 0 },
          { leaf: sizes.length - 1, at: Number.MAX_SAFE_INTEGER },
        ];
        mirror();
        void gather();
      } else return ['s', 'e', 'z', 'y'].includes(name) && !typing;
      return true;
    }
    if (typing || event.altKey) return false;
    if (name === 'escape') {
      if (held) unhold();
      else if (finding) closeFind();
      else if (contents && narrow) toggleContents(false);
      else return false;
    } else if (name === '+' || name === '=') zoomBy(1);
    else if (name === '-') zoomBy(-1);
    else if (name === '0') zoomTo('fit');
    // The browser would fly over every page in between.
    else if (name === 'home' || name === 'end') {
      scroll.scrollTop = name === 'home' ? 0 : scroll.scrollHeight;
      look();
    } else if ((name === 'arrowright' || name === 'arrowleft') && plan.width <= room + 1) toPageNumber(book.page + (name === 'arrowright' ? 1 : -1));
    else return false;
    return true;
  }
</script>

<svelte:window onmousemove={pull} onmouseup={release} onpagehide={() => desk.keepPlace()} />
<svelte:document onselectionchange={fingered} oncopy={copy} onvisibilitychange={() => document.hidden && desk.keepPlace()} />

{#snippet number()}
  {#if numbering}
    <!-- svelte-ignore a11y_autofocus (it takes the place of the button that was pressed) -->
    <label class="number"><span class="spoken">Go to page</span><input autofocus inputmode="numeric" value={book.page + 1} onfocus={(e) => e.currentTarget.select()} onkeydown={typed} onblur={() => (numbering = false)} /> of {sizes.length}</label>
  {:else}
    <button class="number" aria-label="Page {book.page + 1} of {sizes.length}. Go to another page" onclick={() => (numbering = true)}>{narrow ? '' : 'Page '}{book.page + 1} of {sizes.length}</button>
  {/if}
{/snippet}

<main class={['reader', { narrow, night: dark }]} aria-label={book.file ? book.name : 'Reading your pages'} bind:clientWidth={whole}>
  <header>
    <button class="button home-way" aria-label="Home" onclick={() => desk.goHome()}><Icon name="home" />{#if !narrow}Home{/if}</button>
    {#if whole >= 1000}<h1><span class="spoken">Lantern PDF</span><button class="logo-way" tabindex="-1" aria-hidden="true" title="Home" onclick={() => desk.goHome()}><Logo tile /></button></h1>{/if}
    <Switch reading busy={desk.arranging} {onarrange} />
    <h2 title={book.name || undefined}>{book.name}</h2>
    {#if !narrow}
      <button class="button" aria-pressed={contents} onclick={() => toggleContents(!contents)}><Icon name="list" />Contents</button>
    {/if}
    <button class="button search" aria-pressed={finding} onclick={() => (finding ? closeFind() : openFind())}>{#if !narrow}<Icon name="look" />{/if}Search</button>
    {#if !narrow}
      <span class="zoom">
        <button class="button" aria-label="Smaller" aria-disabled={scale <= least + 1e-6} onclick={() => zoomBy(-1)}><Icon name="less" /></button>
        <button class="button" aria-pressed={asked === 'fit'} onclick={() => zoomTo('fit')}>Fit</button>
        <button class="button" aria-label="Larger" aria-disabled={scale >= most - 1e-6} onclick={() => zoomBy(1)}><Icon name="more" /></button>
      </span>
      <button class="button" aria-pressed={dark} onclick={() => ((dark = !dark), keep('lantern-pdf-dark', dark ? 'yes' : 'no'))}><Icon name="night" />Dark</button>
    {/if}
    <!-- Back to the table under it. Without one, the way back is home. -->
    {#if book.file && desk.pageItems.length && !desk.atHome}<button class="button" aria-label="Close" onclick={() => desk.stopReading()}><Icon name="shut" />{#if !narrow}Close{/if}</button>{/if}
  </header>

  <div class="body">
    {#if contents}
      <div class="side"><Contents {book} thumbs={desk.thumbs} {dark} onentry={toEntry} onpage={(n) => ((narrow && (opened = false)), toPageNumber(n))} onclose={() => toggleContents(false)} /></div>
    {/if}
    <div class="view">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (it scrolls, so the keyboard has to reach it) -->
      <div
        class={['scroll', { mouse: !finger }]}
        role="group"
        aria-label="Pages"
        tabindex="0"
        bind:this={scroll}
        bind:clientWidth={wide}
        bind:clientHeight={tall}
        onscroll={scrolled}
        onpointerdown={(e) => (finger = e.pointerType !== 'mouse')}
        onmousedown={press}
        {@attach gestures}
      >
        <div class="long" bind:this={long}>
          {#each shown as n (book.leaves[n]!.page ?? n)}
            <Leaf
              {book}
              thumbs={desk.thumbs}
              {n}
              left={margin + plan.lefts[n]!}
              top={plan.tops[n]!}
              width={plan.widths[n]!}
              height={plan.heights[n]!}
              {resting}
              {dark}
              rank={() => Math.abs(n - book.page)}
              inView={inView(n)}
              held={heldOn(n)}
              onwords={mirror}
              onlink={(link, event) => void follow(n, link, event)}
            />
          {/each}
        </div>
      </div>
      <div class="above">
        {#if finding}
          <div class="finder"><Find bind:this={find} {book} onwords={search} onstep={(by) => void show(book.step(by))} onclose={closeFind} /></div>
        {/if}
        {@render notices()}
      </div>
      <div class="foot">
        {#if tip}<p class="tip" role="status">{tip}</p>{/if}
        <div class="pills">
          {#if back}<button class="pill on-bar" onclick={goBack}><Icon name="back" />Back to page {back.page + 1}</button>{/if}
          {#if !narrow}<div class="pill on-bar">{@render number()}</div>{/if}
        </div>
      </div>
    </div>
  </div>

  {#if narrow}
    <footer class="on-bar">
      <button aria-pressed={contents} onclick={() => toggleContents(!contents)}>Contents</button>
      {@render number()}
      <span>
        <button aria-label="Smaller" aria-disabled={scale <= least + 1e-6} onclick={() => zoomBy(-1)}><Icon name="less" /></button>
        <button aria-label="Larger" aria-disabled={scale >= most - 1e-6} onclick={() => zoomBy(1)}><Icon name="more" /></button>
      </span>
      <button aria-pressed={dark} onclick={() => ((dark = !dark), keep('lantern-pdf-dark', dark ? 'yes' : 'no'))}>Dark</button>
    </footer>
  {/if}
</main>

<style>
  .reader {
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
    gap: 6px;
    padding: 0 20px 0 32px;
  }
  h1,
  h2 {
    margin: 0;
  }
  h1 {
    margin-right: 12px;
  }
  .home-way {
    margin-left: -12px;
  }
  h2 {
    flex: 1;
    min-width: 0;
    padding: 0 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 16px;
    font-weight: 600;
  }
  header .button[aria-pressed='true'] {
    color: var(--word);
    background: var(--ticket);
  }
  .zoom {
    display: flex;
    background: var(--ticket);
    border-radius: var(--corner);
  }
  .zoom .button {
    padding: 0 10px;
  }
  .body {
    display: flex;
    min-height: 0;
  }
  .side {
    flex: none;
    width: 292px;
    padding: 0 0 20px 20px;
  }
  .view {
    position: relative;
    flex: 1;
    min-width: 0;
  }
  .scroll {
    position: absolute;
    inset: 0;
    overflow: auto;
    overscroll-behavior: none;
    touch-action: pan-x pan-y;
    /* Pages come and go while scrolling. The browser must not move the view to make up for them. */
    overflow-anchor: none;
  }
  .scroll:focus-visible {
    outline-offset: -3px;
  }
  .long {
    position: relative;
    min-width: 100%;
  }
  /* One under the other, so that no message hides the search. */
  .above {
    position: absolute;
    z-index: 2;
    top: 4px;
    left: 24px;
    right: 24px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    pointer-events: none;
  }
  .above > * {
    pointer-events: auto;
  }
  .above > :global(:is(.problems, .opening)) {
    position: static;
    justify-self: start;
    pointer-events: auto;
  }
  .above > :global(.problems) {
    justify-self: stretch;
  }
  .above > .finder {
    justify-self: end;
    width: min(400px, 100%);
  }
  .foot {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 16px;
    display: grid;
    justify-items: center;
    gap: 8px;
    pointer-events: none;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }
  .pill,
  footer {
    background: var(--bar);
    color: var(--bar-ink);
  }
  .pill {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    border-radius: 22px;
    font-weight: 600;
    pointer-events: auto;
  }
  button.pill {
    padding: 0 18px 0 12px;
  }
  .number {
    min-height: 44px;
    padding: 0 18px;
    border-radius: 22px;
    font-weight: 600;
    white-space: nowrap;
  }
  label.number {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .number input {
    width: 64px;
    height: 32px;
    border: 0;
    border-radius: var(--corner-s);
    background: var(--bar-ink);
    color: var(--bar);
    text-align: center;
    font: inherit;
  }
  button.pill:hover,
  button.number:hover,
  footer button:hover {
    background: var(--bar-hover);
  }
  .tip {
    margin: 0;
    padding: 9px 16px;
    max-width: 100%;
    background: var(--ticket);
    border-radius: var(--corner);
    outline: 2px solid var(--edge);
    text-align: center;
    text-wrap: balance;
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 6px max(4px, env(safe-area-inset-bottom));
  }
  footer button {
    min-width: 40px;
    min-height: 44px;
    padding: 0 10px;
    border-radius: var(--corner);
    font-weight: 600;
  }
  footer button[aria-pressed='true'] {
    text-decoration: underline 3px;
    text-underline-offset: 6px;
  }
  footer span {
    display: flex;
  }
  footer .number {
    padding: 0 8px;
  }
  [aria-disabled='true'] {
    opacity: 0.5;
  }
  .narrow {
    grid-template-rows: 56px minmax(0, 1fr) auto;
  }
  .narrow .home-way {
    margin: 0;
  }
  .narrow header {
    gap: 0;
    padding: 0 6px 0 10px;
  }
  .narrow h2 {
    padding: 0 8px;
  }
  .narrow header .button {
    padding: 0 10px;
  }
  .narrow .side {
    position: absolute;
    z-index: 3;
    inset: 56px 0 52px;
    width: auto;
    padding: 0 8px 8px;
    background: var(--table);
  }
  .narrow .above {
    left: 8px;
    right: 8px;
  }
  .narrow .finder {
    width: 100%;
  }
  @media (max-width: 940px) {
    .reader:not(.narrow) h1 {
      display: none;
    }
    header {
      padding-left: 20px;
    }
  }
  /* The pills lie on paper, which can have their own colour there. */
  @media (forced-colors: active) {
    .pill {
      outline: 2px solid Canvas;
    }
    header .button[aria-pressed='true'] {
      box-shadow: inset 0 0 0 2px CanvasText;
    }
  }
</style>
