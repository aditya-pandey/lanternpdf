<script lang="ts">
  import { flushSync, onMount, type Snippet, untrack } from 'svelte';
  import { count } from '../core/words.ts';
  import type { Colour, Marked } from '../core/marker.ts';
  import type { Link } from '../engine/pdfium.ts';
  import type { Book, Hit } from './book.svelte.ts';
  import Chosen from './Chosen.svelte';
  import Contents from './Contents.svelte';
  import type { Desk } from './desk.svelte.ts';
  import Files from './Files.svelte';
  import Find from './Find.svelte';
  import Icon from './Icon.svelte';
  import Leaf from './Leaf.svelte';
  import { toPage, toScreen } from './loupe.ts';
  import { calm, copied, fits, flow, GAP, letterAt, near, placeAt, rectsOf, usual, wordAt, yOf, type Entry, type InFlow } from './reading.ts';
  import { clearSheets, laySheets, WEBKIT } from './print.ts';
  import Slider from './Slider.svelte';

  let { desk, book, notices, onarrange }: { desk: Desk; book: Book; notices: Snippet; onarrange: () => void } = $props();

  let scroll: HTMLDivElement;
  let long: HTMLDivElement;
  let find = $state<ReturnType<typeof Find>>();
  let whole = $state(0);
  let wide = $state(0);
  let tall = $state(0);
  const narrow = $derived(whole > 0 && whole < 760);
  /** The bar lies over the pages, so that they have the whole window once it has gone. */
  const LEAD = 64;
  /** How far down the window the page lies that counts as being read. */
  const READ = 0.35;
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
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // The scroll. Only the pages near the view exist.

  const sizes = $derived(book.leaves.map((l) => l.size));
  /** The usual page, which decides how large all are shown. It is settled at the start, so that pages which come in later leave the others as they are. */
  let normal = $state.raw(untrack(() => usual(sizes)));
  /** Pixels for each point, or as wide as the view. Until somebody chooses, pages start at a calm width. */
  let asked = $state<number | 'fit' | null>(null);
  const [least, most] = $derived([Math.min(calm(normal, room), fits(normal, room)) * 0.4, Math.max(fits(normal, room), 96 / 72) * 6]);
  const scale = $derived(asked === 'fit' ? fits(normal, room) : (asked ?? calm(normal, room)));
  const plan = $derived(flow(sizes, normal, room, scale, LEAD, 84));
  let range = $state.raw<[number, number]>([0, -1]);
  let resting = $state(true);
  /** Every file has a reader of its own. What still waits for something when that file was left must not go on with the next one. */
  const own = untrack(() => book);
  /** The pages take the keyboard by themselves when a file opens. A line around them is only for those who came there with Tab. */
  let ringed = $state(false);
  let tabbing = false;
  const left = () => desk.book !== own;
  /** The page somebody asked for. It counts as the one being read as long as it can be seen, even when the end of the file stops the scroll before it. */
  let aimed: number | null = null;

  function look() {
    const top = scroll.scrollTop;
    book.at = placeAt(plan, top + LEAD);
    along = top / Math.max(plan.height - tall, 1);
    const seen = near(plan, top + 1, top + tall - 1);
    if (aimed !== null && (aimed < seen[0] || aimed > seen[1])) aimed = null;
    const last = top > 0 && top + tall >= plan.height - 72 ? sizes.length - 1 : null;
    book.page = aimed ?? last ?? placeAt(plan, top + tall * READ).page;
    const [from, to] = near(plan, top - tall, top + tall * 2);
    if (from !== range[0] || to !== range[1]) range = [from, to];
    if (back && Math.abs(book.page - back.landed) > 2) back = null;
  }
  /** How far through the file, from 0 to 1. */
  let along = $state(0);

  // The bars go away while somebody reads on, and come back when they scroll up, tap a page or go to the upper edge.

  let bare = $state(false);
  let [seen, run] = [0, 0];
  /** The app itself moved the pages. That is no sign of anything. */
  function moved() {
    look();
    [seen, run] = [scroll.scrollTop, 0];
    if (seen <= 4) bare = false;
  }
  function follows() {
    const top = scroll.scrollTop;
    const by = top - seen;
    seen = top;
    if (!by) return;
    run = Math.sign(by) === Math.sign(run) ? run + by : by;
    if (top <= 4 || run < -24) bare = false;
    else if (run > 48 && top > LEAD) bare = true;
  }
  let rest = 0;
  let idle = 0;
  /** The slider at the edge stays a little after the last scroll. */
  let sliding = $state(false);
  let slid = 0;
  function scrolled() {
    look();
    follows();
    sliding = true;
    clearTimeout(slid);
    slid = window.setTimeout(() => (sliding = false), 1200);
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
      scroll.scrollTop = yOf(plan, book.at) - LEAD;
      moved();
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
  onMount(() => () => {
    for (const wait of [rest, idle, tipping, slid]) clearTimeout(wait);
    printing = null;
    prints++;
    clearSheets();
  });

  function jump(to: InFlow) {
    grip = null;
    aimed = to.page;
    scroll.scrollTop = yOf(plan, to) - LEAD - (to.down ? 46 : 0);
    moved();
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
    // Without a pointer it goes around the line that tells which page is being read, so that stays the same page.
    const [x, y] = at ? [at.x - box.left, at.y - box.top] : [wide / 2, tall * READ];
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
    moved();
  }
  /** Two taps: closer to that place, or back to the whole width. It glides there, so the eye can follow. */
  function dive(at: { x: number; y: number }) {
    const whole = fits(normal, room);
    const [from, to] = [scale, scale > whole * 1.15 ? whole : whole * 2.2];
    const began = performance.now();
    const step = (time: number) => {
      const done = still.matches ? 1 : Math.min(Math.max(time - began, 0) / 200, 1);
      if (done === 1) return zoomTo(to === whole ? 'fit' : to, at);
      zoomTo(from * (to / from) ** (1 - (1 - done) ** 3), at);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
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
    if (pen?.on || finger || event.button !== 0 || (event.target as Element).closest('button')) return;
    const box = scroll.getBoundingClientRect();
    if (event.clientX - box.left > scroll.clientWidth || event.clientY - box.top > scroll.clientHeight) return;
    // Left to itself the browser would choose by its own idea of where the letters are.
    event.preventDefault();
    scroll.focus({ preventScroll: true });
    const { clientX: x, clientY: y } = event;
    const clicks = Math.min(event.detail, 3);
    const point = pointAt(x, y, clicks > 1);
    // A mark can be pressed before the words of its page have been read.
    if (!point) {
      ends = null;
      editing = markAt(x, y)?.id ?? null;
      return void book.read(placeAt(plan, scroll.scrollTop + y - box.top).page).catch(() => {});
    }
    const base = event.shiftKey && ends ? ([ends[0], ends[0]] as Span) : around(point, clicks);
    drag = { base, clicks, start: [x, y], x, y, moved: false };
    ends = event.shiftKey && ends ? [ends[0], point] : base;
    pulling = true;
    editing = null;
    requestAnimationFrame(creep);
  }
  function pull(event: MouseEvent) {
    if (bare && !finger && !event.buttons && event.clientY < 12) bare = false;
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
    const { moved: far, clicks, x, y } = drag;
    pulling = false;
    drag = null;
    settle();
    if (!far && clicks === 1) editing = markAt(x, y)?.id ?? null;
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
    if (finger) getSelection()?.removeAllRanges();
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
    for (let n = now[0].leaf; n <= now[1].leaf && held === now && !left(); n++) await own.text(n);
  }
  const pictures = ([a, b]: Span) => Array.from({ length: b.leaf - a.leaf + 1 }, (_, i) => a.leaf + i).every((n) => !book.textNow(n)?.trim());
  const PICTURES = 'These pages are pictures, as in a scan. Their words cannot be copied.';
  async function copy(event: ClipboardEvent) {
    if (!held || (event.target instanceof Element && event.target.closest('input, textarea'))) return;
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
    if (left()) return;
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
    if (!words || left() || book.hits[book.nth] !== hit) return;
    const n = hit.leaf;
    const { upright, turn } = book.leaves[n]!;
    const [rect] = rectsOf(words, hit.from, hit.to);
    if (!rect) return jump({ page: n, down: 0 });
    const spot = toScreen({ x: rect.x / upright.width, y: rect.y / upright.height, width: rect.width / upright.width, height: rect.height / upright.height }, turn);
    const [x, y] = [margin + plan.lefts[n]! + spot.x * plan.widths[n]!, plan.tops[n]! + spot.y * plan.heights[n]!];
    aimed = n;
    if (y < scroll.scrollTop + LEAD + 62 || y > scroll.scrollTop + tall - 110) scroll.scrollTop = y - tall * 0.35;
    if (x < scroll.scrollLeft + 12 || x > scroll.scrollLeft + wide - 60) scroll.scrollLeft = x - wide * 0.4;
    moved();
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
    scroll.scrollTop = yOf(plan, at) - LEAD;
    moved();
    scroll.focus({ preventScroll: true });
  }

  // Changing the text

  const pen = $derived(book.pen);
  const edited = $derived(!!pen?.edits.done.length);
  onMount(() => {
    if (book.file && !book.file.locked && kept(`lantern-pdf-edits/${book.file.print}`)) void book.write(desk.host, desk.thumbs).catch((error: unknown) => say(why(error)));
  });
  async function edit(at?: { leaf: number; x: number; y: number } | 'marks') {
    if (book.file!.locked) return say('A file with a password can be read here, but not changed.');
    try {
      const pen = await own.write(desk.host, desk.thumbs);
      if (left()) return;
      if (finding) closeFind();
      unhold();
      editing = null;
      bare = false;
      pen.on = true;
      if (!at) return;
      if (at === 'marks') return void pen.seek(book.page);
      await pen.look(at.leaf);
      await pen.press(at.leaf, at.x, at.y, 6);
    } catch (error) {
      say(why(error));
    }
  }
  function editHeld() {
    const [{ leaf, at }] = held!;
    const area = rectsOf(book.readNow(leaf)!, at, at + 1)[0];
    void edit(area && { leaf, x: area.x + 1, y: area.y + area.height / 2 });
  }
  function doneEditing() {
    pen!.end();
    scroll.focus({ preventScroll: true });
  }
  const showChange = (n: number) => (n < range[0] || n > range[1] || Math.abs(n - book.page) > 1) && toPageNumber(n);

  // What lies beside chosen words, and marks

  /** Where something on a page lies in the view. */
  function inSight(n: number, rect: { x: number; y: number; width: number; height: number }) {
    const { upright, turn } = book.leaves[n]!;
    const on = toScreen({ x: rect.x / upright.width, y: rect.y / upright.height, width: rect.width / upright.width, height: rect.height / upright.height }, turn);
    const [left, top] = [margin + plan.lefts[n]! + on.x * plan.widths[n]! - scroll.scrollLeft, plan.tops[n]! + on.y * plan.heights[n]! - scroll.scrollTop];
    return { left, top, right: left + on.width * plan.widths[n]!, bottom: top + on.height * plan.heights[n]! };
  }
  let editing = $state<string | null>(null);
  let writing = $state(false);
  const mark = $derived(book.marked.find((m) => m.id === editing) ?? null);
  /** A drag is not over yet. Only then is it known what is chosen. */
  let pulling = $state(false);
  /** Beside the last line, or the first one when that has left the screen. */
  const spot = $derived.by(() => {
    if (pulling || finding || !plan || !wide) return null;
    const between = (all: ReturnType<typeof inSight>[]) => {
      const here = all.filter((r) => r.bottom > 0 && r.top < tall);
      const [first, last] = [here[0], here.at(-1)];
      return first && last ? { x: Math.min(Math.max((last.left + last.right) / 2, 0), wide), top: first.top, bottom: last.bottom } : null;
    };
    if (mark) {
      // It stays whatever moves: the keyboard of a phone takes half the window, and somebody may be writing. `along` tells that the pages moved.
      void along;
      const all = mark.areas.map(([x, y, width, height]) => inSight(mark.index, { x, y, width, height }));
      const [top, bottom] = [all[0]!.top, all.at(-1)!.bottom].map((y) => Math.min(Math.max(y, 0), tall));
      return between(all) ?? { x: wide / 2, top: top!, bottom: bottom! };
    }
    if (!resting || !held) return null;
    const all = [];
    for (let n = Math.max(held[0].leaf, range[0]); n <= Math.min(held[1].leaf, range[1]); n++) {
      const words = book.readNow(n);
      if (words) for (const rect of rectsOf(words, n === held[0].leaf ? held[0].at : 0, n === held[1].leaf ? held[1].at : Infinity)) all.push(inSight(n, rect));
    }
    return between(all);
  });
  /** The keyboard of a phone must not cover the words that somebody writes about. */
  $effect(() => {
    void tall;
    untrack(() => {
      if (!mark || !document.activeElement?.matches('.chosen-menu textarea')) return;
      const [x, y, width, height] = mark.areas.at(-1)!;
      const over = inSight(mark.index, { x, y, width, height }).bottom - Math.max(tall - 200, LEAD + 24);
      if (over <= 0) return;
      scroll.scrollTop += over;
      moved();
    });
  });
  /** What is chosen, when it is short enough to look for. */
  const phrase = $derived.by(() => {
    if (!held || held[0].leaf !== held[1].leaf || held[1].at - held[0].at > 80) return '';
    return copied(book.textNow(held[0].leaf)?.slice(held[0].at, held[1].at) ?? '').replace(/\s+/g, ' ').trim();
  });
  async function wholeText(): Promise<string> {
    await gather();
    if (left()) return '';
    const text = heldText() ?? '';
    if (!text.trim()) say(PICTURES);
    return text;
  }
  async function copyHeld() {
    const ready = heldText();
    const text = ready?.trim() ? ready : await wholeText();
    if (!text.trim()) return;
    await navigator.clipboard?.writeText(text).then(
      () => (unhold(), say('Copied.')),
      () => say('The words could not be copied from here. Press Copy on your keyboard or in the menu of your device.'),
    );
  }
  async function sendHeld() {
    const ready = heldText();
    const text = ready?.trim() ? ready : await wholeText();
    if (text.trim()) await desk.host.sendWords!(text).catch((error: unknown) => say(why(error)));
  }
  function seekHeld() {
    const words = phrase;
    unhold();
    finding = false;
    search(words);
    flushSync(() => (finding = true));
  }

  const MOST_MARKED = 20;
  const inkOf = (): Colour => {
    const last = kept('lantern-pdf-ink');
    return last === 'green' || last === 'pink' || last === 'blue' ? last : 'yellow';
  };
  function setMarks(all: Marked[]) {
    if (!book.mark(all)) say('This device has no room to keep your marks. Download the file to keep them.');
  }
  async function markHeld(note: boolean) {
    const now = held;
    if (!now || !book.file) return;
    if (now[1].leaf - now[0].leaf >= MOST_MARKED) return say(`Mark ${MOST_MARKED} pages or fewer at once.`);
    const made: Marked[] = [];
    for (let n = now[0].leaf; n <= now[1].leaf; n++) {
      const words = await own.read(n).catch(() => null);
      if (left()) return;
      if (!words?.text.trim()) continue;
      const [from, to] = [n === now[0].leaf ? now[0].at : 0, Math.min(n === now[1].leaf ? now[1].at : Infinity, words.text.length)];
      const areas = rectsOf(words, from, to).map(({ x, y, width, height }) => [x, y, width, height].map((v) => Math.round(v * 100) / 100) as Marked['areas'][number]);
      if (areas.length) made.push({ id: `${Date.now().toString(36)}-${n}`, index: book.leaves[n]!.index, from, to, areas, colour: inkOf(), note: '' });
    }
    if (held !== now) return;
    if (!made.length) return say(PICTURES);
    // A new mark takes the place of those it covers whole, but never of something written.
    const covered = (m: Marked) => !m.note && made.some((o) => o.index === m.index && o.from <= m.from && o.to >= m.to);
    setMarks([...book.marked.filter((m) => !covered(m)), ...made]);
    unhold();
    writing = note;
    editing = made[0]!.id;
    desk.said = 'Highlighted.';
  }
  function change(by: Partial<Marked>) {
    if (by.colour) keep('lantern-pdf-ink', by.colour);
    setMarks(book.marked.map((m) => (m.id === editing ? { ...m, ...by } : m)));
  }
  function unmark() {
    setMarks(book.marked.filter((m) => m.id !== editing));
    editing = null;
    desk.said = 'Mark removed.';
    scroll.focus({ preventScroll: true });
  }
  function markAt(x: number, y: number): Marked | undefined {
    if (!book.file || !book.marked.length) return;
    const box = scroll.getBoundingClientRect();
    const slack = finger ? 6 : 1;
    return book.marked.findLast(
      (m) =>
        m.index >= range[0] && m.index <= range[1] &&
        m.areas.some(([ax, ay, width, height]) => {
          const r = inSight(m.index, { x: ax, y: ay, width, height });
          return x - box.left >= r.left - slack && x - box.left <= r.right + slack && y - box.top >= r.top - slack && y - box.top <= r.bottom + slack;
        }),
    );
  }
  function toMark(one: Marked) {
    if (narrow) opened = false;
    writing = false;
    editing = one.id;
    jump({ page: one.index, down: one.areas[0]![1] / book.leaves[one.index]!.upright.height });
  }

  /** A finger on the pages: on a mark it opens that, twice it comes closer, and once it calls the bars or sends them away. */
  let heldBefore = false;
  let menuBefore = false;
  let lastTap = { at: -Infinity, x: 0, y: 0 };
  function tapped(event: MouseEvent) {
    if (pen?.on || !finger || (event.target as Element).closest('a, button') || held || heldBefore || menuBefore) return;
    const { clientX: x, clientY: y, timeStamp: at } = event;
    if (at - lastTap.at < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 40) {
      lastTap.at = -Infinity;
      bare = !bare;
      return dive({ x, y });
    }
    if (editing) return void (editing = null);
    const on = markAt(x, y);
    writing = false;
    if (on) return void (editing = on.id);
    lastTap = { at, x, y };
    bare = !bare;
  }

  // The file as a whole: sharing, downloading, printing, and going to another one

  const why = (error: unknown) => (error as Error | undefined)?.message || String(error);
  let open = $state<'more' | 'files' | null>(null);
  let menu = $state<HTMLElement>();
  let opener: HTMLElement | null = null;
  function toggleMenu(what: 'more' | 'files', event: MouseEvent & { currentTarget: HTMLElement }) {
    if (open === what) return shutMenu();
    opener = event.currentTarget;
    flushSync(() => (open = what));
    // A keyboard goes along. A finger would only see a ring it does not need.
    if (!event.detail) menu?.querySelector('button')?.focus();
  }
  function shutMenu() {
    open = null;
    if (menu?.contains(document.activeElement)) opener?.focus({ preventScroll: true });
  }
  const does = (work: () => unknown) => () => (shutMenu(), void work());

  let busy = false;
  /** Somebody may have gone on to something else by then. */
  const report = (what: string) => (left() ? desk.tell(what) : say(what));
  async function goesOut(work: (name: string, pdf: Blob) => Promise<unknown>, keeps = true) {
    const { file } = own;
    if (busy || !file) return;
    busy = true;
    try {
      const { pdf, signed } = await own.out();
      const done = await work(edited ? file.name.replace(/(\.pdf)?$/i, ' edited.pdf') : file.name, pdf);
      const more = edited && keeps && done !== null && own.pen!.left();
      if (signed) report('This PDF was signed. In a changed copy the signature no longer counts.');
      else if (more || typeof done === 'string') report(more || (done as string));
    } catch (error) {
      report(why(error));
    } finally {
      busy = false;
    }
  }
  const send = () => goesOut((name, pdf) => desk.host.send!(name, pdf));
  const download = () => {
    const marked = own.marked.length > 0 && !edited;
    return goesOut((name, pdf) => desk.host.save(marked ? name.replace(/(\.pdf)?$/i, ' marked.pdf') : name, pdf));
  };

  const canPrint = $derived(!desk.host.printFile || (!!book.file && !book.file.locked));
  /** Pages laid ready so far. Null when nothing is being printed. */
  let printing = $state<number | null>(null);
  /** Print can be pressed again before one that was stopped has noticed. */
  let prints = 0;
  async function print() {
    if (printing !== null) return;
    if (!canPrint) return say(book.file ? 'Android cannot print a file that is locked with a password.' : 'Export your pages first. Then open that file and print it.');
    if (desk.host.printFile) return goesOut((name, pdf) => desk.host.printFile!(name, pdf), false);
    printing = 0;
    const run = ++prints;
    const wanted = () => run === prints && printing !== null;
    try {
      const ready = await laySheets(own, (done) => wanted() && (printing = done), wanted);
      if (!ready) return;
      if (desk.host.printPages) await desk.host.printPages();
      else window.print();
    } catch (error) {
      say(why(error));
    } finally {
      if (run === prints) printing = null;
    }
  }

  // svelte-ignore state_referenced_locally (the machine stays the same)
  const canFill = desk.host.kind === 'web' && document.fullscreenEnabled;
  let filled = $state(!!document.fullscreenElement);
  const fill = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => say('This browser does not allow full screen here.'));

  const others = $derived(desk.recent.filter((r) => r.print !== book.file?.print));
  function toFile(one: (typeof others)[number]) {
    shutMenu();
    desk.beside = true;
    void desk.openRecent(one);
  }

  /** A file grows from where it was pressed. From another file it comes in from the side. The pages are already being drawn meanwhile. */
  function arrive(node: HTMLElement) {
    const { origin, beside } = desk;
    [desk.origin, desk.beside] = [null, false];
    if (still.matches) return;
    const easing = 'cubic-bezier(0.2, 0.8, 0.3, 1)';
    if (beside) return void node.querySelector('.view')!.animate([{ transform: 'translateX(56px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 230, easing });
    const { width, height } = node.getBoundingClientRect();
    if (!origin || !width) return void node.animate([{ transform: 'translateY(18px) scale(0.985)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, easing });
    const at = `translate(${origin.left}px, ${origin.top}px) scale(${origin.width / width}, ${origin.height / height})`;
    node.style.transformOrigin = '0 0';
    node.animate([{ transform: at, opacity: 0.3, borderRadius: '20px' }, { opacity: 1, offset: 0.5 }, { transform: 'none', opacity: 1, borderRadius: '0' }], { duration: 280, easing }).onfinish = () => (node.style.transformOrigin = '');
  }

  let numbering = $state(false);
  const bars = $derived(!bare || pen?.on || finding || open !== null || (contents && narrow) || numbering || editing !== null);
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
    const typing = (event.target as Element).matches('input, textarea');
    if (pen?.key(event, { done: doneEditing, save: download, show: showChange })) return true;
    aimed = null;
    if (main) {
      if (name === 'f') openFind();
      else if (name === 'g') void show(book.step(event.shiftKey ? -1 : 1));
      else if (name === '+' || name === '=') zoomBy(1);
      else if (name === '-') zoomBy(-1);
      else if (name === '0') zoomTo('fit');
      else if (name === 'p') void print();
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
    if (name === 'escape' && editing) return (editing = null), scroll.focus({ preventScroll: true }), true;
    if (typing || event.altKey) return false;
    if (name === 'escape') {
      if (open) shutMenu();
      else if (printing !== null) printing = null;
      else if (held) unhold();
      else if (finding) closeFind();
      else if (contents && narrow) toggleContents(false);
      else return false;
    } else if (name === '+' || name === '=') zoomBy(1);
    else if (name === '-') zoomBy(-1);
    else if (name === '0') zoomTo('fit');
    // The browser would fly over every page in between.
    else if (name === 'home' || name === 'end') {
      scroll.scrollTop = name === 'home' ? 0 : scroll.scrollHeight;
      moved();
    } else if ((name === 'arrowright' || name === 'arrowleft') && plan.width <= room + 1) toPageNumber(book.page + (name === 'arrowright' ? 1 : -1));
    else return false;
    return true;
  }
</script>

<svelte:window onkeydown={(e) => (tabbing = e.key === 'Tab')} onmousemove={pull} onmouseup={release} onpagehide={() => desk.keepPlace()} onpointerdown={(e) => open && !(e.target as Element).closest('.menu, .opens') && (open = null)} onafterprint={() => !desk.host.printPages && !WEBKIT && clearSheets()} />
<svelte:document onselectionchange={fingered} oncopy={copy} onvisibilitychange={() => document.hidden && desk.keepPlace()} onfullscreenchange={() => (filled = !!document.fullscreenElement)} />

{#snippet number()}
  {#if numbering}
    <!-- svelte-ignore a11y_autofocus (it takes the place of the button that was pressed) -->
    <label class="number"><span class="spoken">Go to page</span><input autofocus inputmode="numeric" value={book.page + 1} onfocus={(e) => e.currentTarget.select()} onkeydown={typed} onblur={() => (numbering = false)} /> of {sizes.length}</label>
  {:else}
    <button class="number" aria-label="Page {book.page + 1} of {sizes.length}. Go to another page" onclick={() => (numbering = true)}>{book.page + 1} of {sizes.length}</button>
  {/if}
{/snippet}

{#snippet smaller()}
  <button class="button" aria-label="Smaller" title="Smaller" aria-disabled={scale <= least + 1e-6} onclick={() => zoomBy(-1)}><Icon name="less" /></button>
{/snippet}
{#snippet larger()}
  <button class="button" aria-label="Larger" title="Larger" aria-disabled={scale >= most - 1e-6} onclick={() => zoomBy(1)}><Icon name="more" /></button>
{/snippet}

<main class={['reader', { narrow, night: dark, bare: !bars }]} aria-label={book.file ? book.name : 'Reading your pages'} bind:clientWidth={whole} {@attach arrive}>
  <header inert={narrow && finding} onfocusin={(e) => (e.target as Element).matches(':focus-visible') && (bare = false)}>
    <button class="button home-way" aria-label="Home" title="Home" onclick={() => desk.goHome()}><Icon name="home" /></button>
    <h2><button class="opens" aria-expanded={open === 'files'} title={book.name || undefined} onclick={(e) => toggleMenu('files', e)}><span>{book.name || 'Your pages'}</span>{#if edited}<em>{narrow || pen!.edits.out ? 'Edited' : 'Edited, not downloaded'}</em>{/if}<Icon name="drop" /></button></h2>
    {#if !narrow}
      <button class="button" aria-label="Contents" title="Contents" aria-pressed={contents} onclick={() => toggleContents(!contents)}><Icon name="list" /></button>
    {/if}
    <button class="button" aria-label="Search" title="Search" aria-pressed={finding} onclick={() => (finding ? closeFind() : openFind())}><Icon name="look" /></button>
    {#if book.file}
      {#if !narrow}<button class="button" aria-label="Edit text" title="Edit text" aria-pressed={!!pen?.on} onclick={() => (pen?.on ? doneEditing() : void edit())}><Icon name="type" /></button>{/if}
      {#if desk.host.send}<button class="button" aria-label="Share" title="Share" onclick={send}><Icon name="share" /></button>
      {:else}<button class="button" aria-label="Download" title="Download" onclick={download}><Icon name="down" /></button>{/if}
    {/if}
    {#if !narrow}<button class="button arrange" title="Reorder, merge, black out and export" aria-busy={desk.arranging} onclick={onarrange}><Icon name="order" />Arrange</button>{/if}
    <button class="button opens" aria-label="More" title="More" aria-expanded={open === 'more'} onclick={(e) => toggleMenu('more', e)}><Icon name="dots" /></button>
    <!-- Back to the table under it. Without one, the way back is home. -->
    {#if book.file && desk.pageItems.length && !desk.atHome}<button class="button" aria-label="Close" title="Close" onclick={() => desk.stopReading()}><Icon name="shut" /></button>{/if}
  </header>
  {#if open}
    <div class={['menu', open]} bind:this={menu}>
      {#if open === 'files'}
        <Files all={others} onfile={toFile} onpick={does(() => desk.pick())} />
      {:else}
        {#if narrow}
          {#if book.file && !pen?.on}<button onclick={does(edit)}><Icon name="type" />Edit text</button>{/if}
          <button class="arrange" onclick={does(onarrange)}><Icon name="order" />Arrange pages</button>
        {/if}
        {#if book.file}<button onclick={does(() => edit('marks'))}><Icon name="water" />Remove watermark</button>{/if}
        {#if edited}<button onclick={does(() => pen!.restore())}><Icon name="undo" />Back to the original</button>{/if}
        {#if book.file}<button onclick={does(download)}><Icon name="down" />Download</button>{/if}
        {#if canPrint}<button onclick={does(print)}><Icon name="print" />Print</button>{/if}
        <button aria-pressed={dark} onclick={does(() => ((dark = !dark), keep('lantern-pdf-dark', dark ? 'yes' : 'no')))}><Icon name="night" />Dark pages{#if dark}<span class="on"><Icon name="done" /></span>{/if}</button>
        {#if canFill}<button aria-pressed={filled} onclick={does(fill)}><Icon name="corners" />Full screen{#if filled}<span class="on"><Icon name="done" /></span>{/if}</button>{/if}
        <div class="zoom">
          <button class="fit" onclick={() => zoomTo('fit')}>Fit to width</button>
          {#if narrow}{@render smaller()}{@render larger()}{/if}
        </div>
      {/if}
    </div>
  {/if}

  <div class="body">
    {#if contents}
      <div class="side"><Contents {book} thumbs={desk.thumbs} {dark} onentry={toEntry} onpage={(n) => ((narrow && (opened = false)), toPageNumber(n))} onmark={toMark} onclose={() => toggleContents(false)} /></div>
    {/if}
    <div class="view">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events (it scrolls, so the keyboard has to reach it) -->
      <div
        class={['scroll', { mouse: !finger, over: plan.width > room + 1, ringed }]}
        role="group"
        aria-label="Pages"
        tabindex="0"
        bind:this={scroll}
        bind:clientWidth={wide}
        bind:clientHeight={tall}
        onscroll={scrolled}
        onpointerdown={(e) => ((finger = e.pointerType !== 'mouse'), (heldBefore = !!held), (menuBefore = open !== null))}
        onclick={tapped}
        onfocus={() => (ringed = tabbing)}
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
          {#if pen?.on}<pen.parts.Layer {pen} {book} {shown} {dark} place={(n) => ({ left: margin + plan.lefts[n]!, top: plan.tops[n]!, width: plan.widths[n]!, height: plan.heights[n]! })} />{/if}
        </div>
      </div>
      {#if plan.height > tall * 2}<Slider {book} thumbs={desk.thumbs} {dark} shown={sliding || bars} at={Math.min(Math.max(along, 0), 1)} onmove={(to) => ((aimed = null), (scroll.scrollTop = to * (plan.height - tall)), moved())} />{/if}
      {#if spot && (held || mark)}
        {#key mark?.id}
          <Chosen
            {spot}
            room={{ width: wide, height: tall }}
            {finger}
            {mark}
            {writing}
            canMark={!!book.file}
            canSearch={!!phrase}
            canSend={!!desk.host.sendWords}
            oncopy={copyHeld}
            onmark={markHeld}
            onsearch={seekHeld}
            onsend={sendHeld}
            onedit={book.file && !book.file.locked && held?.[0].leaf === held?.[1].leaf ? editHeld : undefined}
            onchange={change}
            onremove={unmark}
            onclose={() => ((editing = null), scroll.focus({ preventScroll: true }))}
          />
        {/key}
      {/if}
      <div class="above">
        {#if finding}
          <div class="finder"><Find bind:this={find} {book} onwords={search} onstep={(by) => void show(book.step(by))} onclose={closeFind} /></div>
        {/if}
        {@render notices()}
      </div>
      <div class="foot">
        {#if printing !== null}<p class="tip" role="status">Getting page {printing + 1} of {sizes.length} ready to print <button class="stop" onclick={() => (printing = null)}>Stop</button></p>{/if}
        {#if tip}<p class="tip" role="status">{tip}</p>{/if}
        {#if pen && (pen.on || bars)}<pen.parts.Bar {pen} {narrow} ondone={doneEditing} onsave={download} onshow={showChange} />{/if}
        <div class="pills" hidden={pen?.on}>
          {#if back}<button class="pill on-bar" onclick={goBack}><Icon name="back" />Back to page {back.page + 1}</button>{/if}
          <div class="pill on-bar goes" role="presentation" onfocusin={(e) => (e.target as Element).matches(':focus-visible') && (bare = false)}>
            {#if narrow}<button class="button" aria-label="Contents" aria-pressed={contents} onclick={() => toggleContents(!contents)}><Icon name="list" /></button>{:else}{@render smaller()}{/if}
            {@render number()}
            {#if !narrow}{@render larger()}{/if}
          </div>
        </div>
      </div>
    </div>
  </div>
</main>

<style>
  .reader {
    position: absolute;
    inset: 0;
    z-index: 3;
    overflow: hidden;
    background: var(--table);
    color: var(--ink);
  }
  /* Over the pages. While somebody reads on, both bars slide out of the way. */
  header {
    position: absolute;
    z-index: 4;
    inset: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 2px;
    height: 56px;
    padding: 0 12px;
    background: var(--table);
    transition: transform var(--move);
  }
  .bare header {
    transform: translateY(-100%);
  }
  .goes {
    transition:
      transform var(--move),
      opacity var(--move);
  }
  .bare .goes {
    opacity: 0;
    transform: translateY(70px);
    pointer-events: none;
  }
  header .button {
    padding: 0 12px;
  }
  h2 {
    display: flex;
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }
  h2 button {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 40px;
    max-width: 100%;
    min-height: 44px;
    padding: 0 8px;
    border-radius: var(--corner);
  }
  h2 button:hover,
  h2 button[aria-expanded='true'],
  header .button[aria-expanded='true'] {
    background: var(--hover);
  }
  h2 span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  em {
    flex: none;
    padding: 1px 8px;
    border-radius: 9px;
    background: var(--light);
    color: var(--on-light);
    font-size: 12px;
    font-style: normal;
  }
  .menu {
    position: absolute;
    z-index: 6;
    top: 54px;
    right: 10px;
    width: min(280px, calc(100% - 20px));
    max-height: calc(100% - 66px);
    padding: 6px;
    overflow: hidden auto;
    background: var(--ticket);
    border-radius: var(--corner-l);
    box-shadow: var(--lift);
    transform-origin: 90% 0;
    animation: open var(--move);
  }
  .menu.files {
    right: auto;
    left: 56px;
    width: min(380px, calc(100% - 66px));
    transform-origin: 20% 0;
  }
  @keyframes open {
    from {
      opacity: 0;
      transform: scale(0.94) translateY(-6px);
    }
  }
  .menu > button,
  .fit {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 48px;
    padding: 0 12px;
    border-radius: 14px;
    font-weight: 600;
    text-align: left;
  }
  .menu > button:hover,
  .fit:hover {
    background: var(--hover);
  }
  .on {
    display: flex;
    margin-left: auto;
    color: var(--word);
  }
  header .button[aria-pressed='true'] {
    color: var(--word);
    background: var(--ticket);
  }
  .zoom {
    display: flex;
    align-items: center;
  }
  .fit {
    flex: 1;
  }
  .body {
    position: absolute;
    inset: 0;
    display: flex;
  }
  .side {
    flex: none;
    width: 292px;
    padding: 60px 0 20px 20px;
    transition: padding var(--move);
  }
  .bare .side {
    padding-top: 12px;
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
    /* The slider does this and shows where it leads. Only pages wider than the window need a bar, to go sideways. */
    scrollbar-width: none;
  }
  .scroll.over {
    scrollbar-width: auto;
  }
  .scroll:focus-visible {
    outline: none;
  }
  .scroll.ringed:focus-visible {
    outline: 3px solid var(--act);
    outline-offset: -3px;
  }
  .long {
    position: relative;
    min-width: 100%;
  }
  /* One under the other, so that no message hides the search. */
  .above {
    position: absolute;
    z-index: 5;
    top: 62px;
    left: 24px;
    right: 24px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    pointer-events: none;
    transition: top var(--move);
  }
  .bare .above {
    top: 10px;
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
    bottom: max(16px, env(safe-area-inset-bottom));
    z-index: 2;
    display: grid;
    justify-items: center;
    gap: 8px;
    pointer-events: none;
  }
  .pills:not([hidden]) {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }
  .pill {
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
  .pill .button:hover {
    background: var(--bar-hover);
  }
  .pill .button {
    border-radius: 22px;
  }
  .pill .number:not(:first-child:last-child) {
    padding: 0 10px;
  }
  .stop {
    min-height: 32px;
    margin-left: 8px;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
    pointer-events: auto;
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
  [aria-disabled='true'] {
    opacity: 0.5;
  }
  .narrow header {
    gap: 0;
    padding: 0 4px;
  }
  .narrow .side {
    position: absolute;
    z-index: 3;
    inset: 56px 0 0;
    width: auto;
    padding: 0 8px max(8px, env(safe-area-inset-bottom));
    background: var(--table);
  }
  .narrow .above {
    left: 8px;
    right: 8px;
  }
  /* On a phone the search takes the place of the bar. */
  .narrow .above:has(.finder) {
    top: 6px;
  }
  .narrow .finder {
    width: 100%;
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
