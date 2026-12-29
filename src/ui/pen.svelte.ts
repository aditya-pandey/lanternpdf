/** Changes the text of the file that is being read. One line is open at a time, and the real page is made anew with each letter. Loaded when somebody starts to edit. */
import { back, bitsIn, changesIn, editsOf, forth, keepEdits, lift, NONE, pagesIn, set, settled, watchEdits, type Edits, type Step } from '../core/edits.ts';
import type { Marked } from '../core/marker.ts';
import type { EditLine, Need, Shaped, Watermark } from '../engine/draft.ts';
import type { PagesWorker } from '../engine/pages.worker.ts';
import type { Remote } from '../engine/rpc.ts';
import type { HostBridge } from '../host/bridge.ts';
import Bar from './Bar.svelte';
import type { Book, Words } from './book.svelte.ts';
import { carry } from './carry.ts';
import Layer from './Layer.svelte';
import { lender, type Lender } from './lender.ts';
import { lineAt, lineBeside, onLine, onPage, cursorOn, typedAt } from './spots.ts';
import Spots from './Spots.svelte';
import type { Thumbs } from './thumbs.ts';

/** A line that somebody has open. */
export interface Open {
  page: number;
  /** As it was before. */
  line: EditLine;
  /** Its place in the list of changes. */
  nth: number;
  before: Promise<{ words: Words; marks: Marked[] } | null>;
}
interface State {
  text: string;
  from: number;
  to: number;
}
export interface Note {
  text: string;
  /** Something the person can do about it. */
  does?: { label: string; run(): void };
}

const WHY: Record<NonNullable<EditLine['stuck']>, string> = {
  hidden: 'This page is a scan with unseen text laid over it. The letters in the picture cannot be changed.',
  vertical: 'Text that runs from top to bottom cannot be changed yet.',
  script: 'The letters of this script change their shape beside each other. They cannot be changed yet.',
  unread: 'The file does not say which letters these are, so they cannot be changed.',
};
/** What is seen while watermarks are taken off. */
export interface Hunt {
  /** Null while the file is looked through. */
  found: Watermark[] | null;
  /** What somebody pressed on a page. */
  picked: Watermark | null;
  /** What is shown on the pages, because somebody points at it in the list. */
  lit: Watermark | null;
}
const SCAN = 'This page is a scan. Its watermark is part of the picture and cannot be lifted off cleanly.';
/** A stop this long, and what was typed after it is undone on its own. */
const PAUSE = 1200;

export class Pen {
  /** What the reader shows of it. Here, so that it comes along when it is wanted. */
  readonly parts = $derived.by(() => ({ Layer: this.hunt ? Spots : Layer, Bar }));
  on = $state(false);
  edits = $state.raw<Edits>(NONE);
  /** The lines of the pages that were looked at. */
  lines = $state.raw<ReadonlyMap<number, EditLine[]>>(new Map());
  open = $state.raw<Open | null>(null);
  /** What stands in the field, and what is chosen in it. */
  text = $state('');
  from = $state(0);
  to = $state(0);
  /** The open line as it is on the page now. Null when no word of it is left. */
  shown = $state.raw<EditLine | null>(null);
  note = $state.raw<Note | null>(null);
  /** How many pages the file has. */
  readonly count: number;
  /** Set while watermarks are looked for, and not words. */
  hunt = $state.raw<Hunt | null>(null);
  /** What takes a while just now. */
  busy = $state('');
  private below: { page: number; x: number; y: number; all: Watermark[]; nth: number } | null = null;
  /** Pages with form fields. What is typed into those is no text of the page. */
  private readonly fields = new Set<number>();
  private before: State[] = [];
  private after: State[] = [];
  private typedAt = 0;
  private running: Promise<void> | null = null;
  private again = false;
  private gone = false;
  private room = true;
  private readonly lender: Lender;
  private unwatch = () => {};
  /** Changes that could not be made just now. They stay kept, because the next time it may well work. */
  private waiting: Step[] = [];
  /** What other windows change is taken one after the other. */
  private heard: Promise<void> = Promise.resolve();

  private constructor(private readonly book: Book, private readonly remote: Remote<PagesWorker>, host: HostBridge, private readonly thumbs: Thumbs) {
    this.count = book.leaves.length;
    this.lender = lender(host, (fonts) => remote.lend(this.id, fonts));
  }
  static async start(book: Book, remote: Remote<PagesWorker>, host: HostBridge, thumbs: Thumbs): Promise<Pen> {
    const pen = new Pen(book, remote, host, thumbs);
    const { id, pdf, print } = book.file!;
    await remote.write(id, pdf);
    await pen.take(editsOf(print));
    pen.unwatch = watchEdits(print, () => void (pen.heard = pen.heard.then(() => (pen.on || pen.gone ? undefined : pen.take(editsOf(print), false))).catch((error) => pen.fail(error))));
    return pen;
  }
  private get id(): string {
    return this.book.file!.id;
  }
  private changes = () => changesIn(this.edits.done);

  /** Changes from an earlier day, or from another window. Those of another window are not `ours` to forget. */
  private async take(edits: Edits, ours = true): Promise<void> {
    const pages = new Set([...pagesIn(this.edits.done), ...pagesIn(edits.done)]);
    this.edits = edits;
    this.waiting = [];
    try {
      await this.settle();
    } catch {
      this.waiting = edits.done.filter(({ off }) => off);
      this.edits = { ...edits, done: edits.done.filter(({ off }) => !off) };
      this.say('A watermark could not be taken off just now, so it is back. Open the file again to try once more.');
    }
    const gone = await this.remake(pages);
    if (!gone.size) return;
    this.edits = { ...this.edits, done: this.edits.done.filter((step) => !gone.has(step)) };
    if (this.lender.missed.size || !ours) this.waiting = [...this.waiting, ...gone];
    if (this.lender.missed.size) return this.say('A font could not be loaded just now, so some old words are back. Check the connection and open the file again.');
    if (ours) this.keep();
    this.say(gone.size === 1 ? 'One change could not be made again, so the old words are back.' : `${gone.size} changes could not be made again, so the old words are back.`);
  }
  /** Makes pages with all their changes. Returns those that do not fit any more. */
  private async remake(pages: Iterable<number>): Promise<Set<Step>> {
    const gone = new Set<Step>();
    for (const page of pages) {
      const { told } = await this.make(page, true);
      let i = 0;
      for (const step of this.edits.done) if (step.change?.page === page && !told[i++]?.ok) gone.add(step);
    }
    return gone;
  }
  /** The pages that were cleaned last. */
  private cleaned: number[] = [];
  /** Takes off just what the list says. The pages where anything came or went are drawn again. */
  private async settle(): Promise<number[]> {
    const now = await this.remote.clean(this.id, bitsIn(this.edits.done));
    const pages = new Set([...this.cleaned, ...now]);
    this.cleaned = now;
    if (this.gone || !pages.size) return now;
    for (const page of pages) this.thumbs.renew(this.id, page);
    this.lines = new Map([...this.lines].filter(([page]) => !pages.has(page)));
    this.book.changed([...pages], true);
    return now;
  }
  /** Something went wrong half way. The pages become again what the list says. */
  private async mend(was: Edits): Promise<void> {
    this.edits = was;
    try {
      await this.settle();
      await this.remake(pagesIn(was.done));
    } catch (error) {
      this.fail(error);
    }
  }
  private keep(): void {
    // A line that was written anew needs its old change no more.
    const again = ({ change }: Step) => !!change && this.edits.done.some(({ change: one }) => one?.page === change.page && one.old === change.old && one.at.every((n, i) => n === change.at[i]));
    this.waiting = this.waiting.filter((step) => !again(step));
    const all = this.waiting.length ? { ...this.edits, done: [...this.edits.done, ...this.waiting], out: false } : this.edits;
    if (keepEdits(this.book.file!.print, all) || !this.room) return;
    this.room = false;
    this.say('This device has no room to keep your changes. Download the file before you close it.');
  }
  say(text: string, does?: Note['does']): void {
    this.note = { text, does };
  }

  // Making a page

  /** Makes a page with all its changes. Letters that the file lacks come from another font, and then it is made once more. */
  private async make(page: number, words: boolean): Promise<Shaped> {
    const view = this.book.views.get(page);
    let made = await this.remote.shape(this.id, page, this.changes(), view);
    for (let round = 0; round < 2 && (await this.lender.find(made.needs)); round++) {
      made.picture?.close();
      made = await this.remote.shape(this.id, page, this.changes(), view);
    }
    const { picture, lines } = made;
    if (this.gone) return picture?.close(), made;
    if (made.fields) this.fields.add(page);
    // Somebody may have gone on to another size meanwhile. Then the page is drawn again.
    const fits = view === this.book.views.get(page);
    if (picture && !fits) picture.close();
    this.thumbs.renew(this.id, page, fits ? picture : undefined, view?.dark);
    this.lines = new Map(this.lines).set(page, lines);
    this.book.changed(page, words);
    return made;
  }
  /** Reads the lines of a page that comes into view. */
  async look(page: number): Promise<void> {
    if (this.hunt) return;
    if (this.lines.has(page)) return;
    this.lines = new Map(this.lines).set(page, []);
    const { lines, fields } = await this.remote.shape(this.id, page, this.changes());
    if (fields) this.fields.add(page);
    if (!this.gone) this.lines = new Map(this.lines).set(page, lines);
  }

  // One line

  /** A press at a point of a page. Returns whether there is a line to write in now. */
  async press(page: number, x: number, y: number, slack: number): Promise<boolean> {
    this.note = null;
    if (this.open?.page === page && this.shown) {
      const { shown } = this;
      const on = lineAt([shown], x, y, slack);
      if (on) return this.choose(typedAt(this.text, on.at)), true;
    }
    await this.close();
    const lines = this.lines.get(page) ?? [];
    const on = lineAt(lines, x, y) ?? lineAt(lines, x, y, slack);
    if (on) return this.begin(page, on.line, on.at);
    if (!lines.length) this.say(this.fields.has(page) ? 'What is typed into the fields of a form cannot be changed here.' : 'There is no text on this page, only a picture, as in a scan.');
    else if (this.fields.has(page)) this.say('There is no text of the page here. What is typed into the fields of a form cannot be changed.');
    return false;
  }
  private begin(page: number, line: EditLine, from: number, to = from): boolean {
    if (line.stuck) return this.say(WHY[line.stuck]), false;
    const before = this.book.read(page).then((words) => ({ words, marks: this.book.marked }), () => null);
    [this.before, this.after] = [[], []];
    this.shown = line;
    [this.text, this.from, this.to] = [line.text, from, to];
    this.open = { page, line, nth: this.edits.done.length, before };
    return true;
  }
  choose(from: number, to = from): void {
    [this.from, this.to] = [from, to];
  }
  /** Something new stands in the field. */
  type(text: string, from: number, to = from): void {
    const { open } = this;
    if (!open || text === this.text) return this.choose(from, to);
    const now = performance.now();
    // A word at a time, and what is taken away apart from what is added.
    const grows = text.length > this.text.length;
    const last = this.before.at(-1);
    if (!last || now - this.typedAt > PAUSE || Math.abs(text.length - this.text.length) > 1 || grows !== this.text.length > last.text.length || (grows && /\s/.test(text[from - 1] ?? ''))) this.before.push(this.state());
    this.typedAt = now;
    this.after = [];
    this.put(open, { text, from, to });
  }
  private state = (): State => ({ text: this.text, from: this.from, to: this.to });
  private put({ page, line, nth }: Open, { text, from, to }: State): void {
    [this.text, this.from, this.to] = [text, from, to];
    this.edits = set(this.edits, nth, { page, at: line.at, old: line.text, text: settled(text) });
    // At once, because a phone may close the app before the page is made.
    this.keep();
    this.run();
  }
  /** Makes the page. While that goes on only the newest words wait, however fast somebody types. */
  private run(): void {
    this.again = true;
    this.running ??= (async () => {
      try {
        while (this.again && this.open && !this.gone) {
          this.again = false;
          await this.draw(this.open);
        }
      } catch (error) {
        this.fail(error);
      } finally {
        this.running = null;
      }
    })();
  }
  private async draw(open: Open): Promise<void> {
    const wanted = settled(this.text);
    const mine = this.edits.done.length > open.nth;
    const { told, lines, needs } = await this.make(open.page, false);
    if (this.gone || open !== this.open) return;
    const last = mine ? told.at(-1) : undefined;
    if (last && !last.ok) {
      if (last.lacks) return this.refuse(open, last.lacks);
      this.edits = { ...this.edits, done: this.edits.done.slice(0, open.nth) };
      this.keep();
      this.open = this.shown = null;
      this.again = false;
      await this.make(open.page, true);
      return this.say('This line cannot be changed.');
    }
    const [x, y] = open.line.at;
    const off = ({ at }: EditLine) => Math.hypot(at[0] - x, (at[1] - y) * 20);
    this.shown = wanted ? lines.filter((l) => l.text === wanted).sort((a, b) => off(a) - off(b))[0] ?? null : null;
    this.tell(last?.notes ?? [], needs);
  }
  private refuse(open: Open, lacks: string): void {
    const kept = (text: string) => [...text].filter((c) => !lacks.includes(c)).join('');
    const { text, from, to } = this;
    const signs = [...lacks].map((c) => `“${c}”`).join(' ');
    this.say([...lacks].some((c) => this.lender.missed.has(c)) ? `The font with ${signs} could not be loaded, so it was left out. Check the connection and type it again.` : `No font here has ${signs}, so it was left out.`);
    this.put(open, { text: kept(text), from: kept(text.slice(0, from)).length, to: kept(text.slice(0, to)).length });
  }
  private told = '';
  private tell(notes: string[], needs: Need[]): void {
    const close = notes.includes('close') || needs.some((n) => n.letters) ? this.lender.close(needs, this.open?.line.font) : null;
    const text = close?.text ?? (notes.includes('tight') ? 'The line runs into what stands beside it.' : notes.includes('bared') ? 'The colour behind the old words stayed as it was.' : notes.includes('astray') ? 'A link on this line stayed where it was.' : '');
    if (text === this.told) return;
    // What was said before is no longer so.
    if (this.note?.text === this.told) this.note = null;
    this.told = text;
    if (!text) return;
    const { open } = this;
    this.say(text, close?.ask && { label: close.ask.label, run: () => void close.ask!.run().then((more) => (more ? this.renew() : undefined)).catch((error) => this.fail(error)) });
  }
  /** The real fonts are there now, for all pages. */
  private async renew(): Promise<void> {
    this.note = null;
    this.told = '';
    if (this.open) this.run();
    for (const page of pagesIn(this.edits.done)) if (page !== this.open?.page) await this.make(page, true);
  }
  private fail(error: unknown): void {
    this.say((error as Error).message || String(error));
  }

  /** Ends the visit to a line. Marks go along with their words now. */
  async close(): Promise<void> {
    const { open } = this;
    if (!open) return;
    await this.running;
    if (open !== this.open) return;
    const { done } = this.edits;
    const step = done[open.nth];
    this.open = this.shown = null;
    this.told = '';
    if (!step) return void (this.before.length && (this.book.changed(open.page, true)));
    await this.follow(open.page, open.before, (lost) => {
      if (!lost.length || this.edits.done[open.nth] !== step) return;
      this.edits = { ...this.edits, done: this.edits.done.with(open.nth, { ...step, lost }) };
      this.keep();
    });
    // Somebody who writes a new address may think that the link goes there.
    if (!this.note && /\w\.\w|@/.test(open.line.text)) {
      const size = this.book.leaves[open.page]!.upright;
      const [x, y] = onPage(open.line, (open.line.edges[0]! + open.line.edges.at(-1)!) / 2, open.line.up / 3);
      const link = (await open.before)?.words.links.find(({ box }) => box.left * size.width <= x && box.right * size.width >= x && box.top * size.height <= y && box.bottom * size.height >= y);
      if (link && 'url' in link && step.change?.text) this.say(`The link here still leads to ${link.url.replace(/^(https?:\/\/|mailto:)/, '').slice(0, 60)}.`);
    }
  }
  /** Moves the marks of a page along with its words. */
  private async follow(page: number, was: Open['before'], onlost: (lost: Marked[]) => void, back: Marked[] = []): Promise<void> {
    const before = await was;
    this.book.changed(page, true);
    const words = await this.book.read(page).catch(() => null);
    if (!before || !words || this.gone) return;
    const { marked } = this.book;
    if (marked.length || back.length) {
      const { kept, lost } = carry(marked, page, before.words, words);
      const more = back.filter((m) => !kept.some((k) => k.id === m.id));
      if (more.length || lost.length || kept.some((m, i) => m !== marked[i])) this.book.mark([...kept, ...more]);
      onlost(lost);
    }
  }
  /** The whole line goes away. */
  clear(): void {
    this.type('', 0);
    void this.close();
  }
  /** With the arrow keys to the line above or below. */
  async step(by: 1 | -1): Promise<void> {
    const { open, shown } = this;
    if (!open) return;
    const from = shown ?? open.line;
    const to = lineBeside(this.lines.get(open.page) ?? [], from, cursorOn(from, this.text, this.to), by);
    if (!to) return;
    const [x, y] = onPage(to.line, onLine(to.line, ...onPage(to.line, to.line.edges[to.at]!, 0))[0], to.line.up / 3);
    await this.press(open.page, x, y, 1);
  }

  // Watermarks

  /** Looks through the file for them. */
  async seek(page: number): Promise<void> {
    await this.close();
    this.note = this.below = null;
    this.hunt = { found: null, picked: null, lit: null };
    try {
      const found = await this.remote.watermarks(this.id);
      if (!this.hunt) return;
      this.hunt = { ...this.hunt, found };
      if (found.some((mark) => mark.likely)) return;
      const { width, height } = this.book.leaves[page]!.upright;
      const under = await this.remote.under(this.id, page, width / 2, height / 2, []);
      if (this.hunt && under.length === 1 && this.scan(under[0]!)) this.say(SCAN);
    } catch (error) {
      this.fail(error);
      if (this.hunt) this.hunt = { ...this.hunt, found: [] };
    }
  }
  private scan = ({ whole, likely, pages, kind }: Watermark) => whole && !likely && pages.length === 1 && kind === 'picture';
  /** What was found and is still there. */
  get found(): Watermark[] {
    const off = new Set(bitsIn(this.edits.done).map((bit) => JSON.stringify(bit)));
    return (this.hunt?.found ?? []).filter(({ bits }) => !bits.every((bit) => off.has(JSON.stringify(bit))));
  }
  light(lit: Watermark | null): void {
    if (this.hunt && this.hunt.lit !== lit) this.hunt = { ...this.hunt, lit };
  }
  /** A press on a page. Pressed again at the same place, it takes what lies below. */
  async pick(page: number, x: number, y: number, slack: number): Promise<void> {
    if (!this.hunt || this.busy) return;
    this.note = null;
    let { below } = this;
    if (below && below.page === page && Math.hypot(below.x - x, below.y - y) <= slack && below.all.length) below = { ...below, nth: (below.nth + 1) % below.all.length };
    else {
      this.busy = 'Looking…';
      try {
        const under = await this.remote.under(this.id, page, x, y, bitsIn(this.edits.done));
        const rank = (mark: Watermark) => (mark.likely ? 0 : mark.whole ? 3 : mark.pages.length > 1 ? 1 : 2);
        const all = under.filter((mark) => mark.likely || !mark.whole || mark.pages.length > 1).sort((a, b) => rank(a) - rank(b));
        if (!all.length) this.say(under.some(this.scan) ? SCAN : 'There is nothing here that can be taken off.');
        below = { page, x, y, all, nth: 0 };
      } catch (error) {
        return this.fail(error);
      } finally {
        this.busy = '';
      }
    }
    this.below = below;
    if (this.hunt) this.hunt = { ...this.hunt, picked: below.all[below.nth] ?? null, lit: null };
  }
  drop(): void {
    this.below = null;
    if (this.hunt) this.hunt = { ...this.hunt, picked: null, lit: null };
  }
  /** Takes it off all its pages. */
  async lift({ bits, pages }: Watermark): Promise<void> {
    if (this.busy) return;
    this.busy = 'Removing…';
    this.note = null;
    const was = this.edits;
    let now: number[] = [];
    try {
      await this.along(pages, async () => {
        this.edits = lift(was, { bits, pages });
        now = await this.settle();
        // A change of its own words has nothing to stand on any more.
        const gone = await this.remake(pagesIn(this.edits.done));
        if (gone.size) this.edits = { ...this.edits, done: this.edits.done.flatMap((step) => (gone.has(step) ? [] : step.off && step.off.bits === bits ? [{ ...step, gone: [...gone] }] : [step])) };
      }, (lost) => {
        if (lost.length) this.edits = { ...this.edits, done: this.edits.done.map((step) => (step.off?.bits === bits ? { ...step, lost } : step)) };
      });
      this.keep();
      this.drop();
      const left = pages.filter((page) => !now.includes(page));
      const some = (list: number[]) => (list.length === 1 ? `page ${list[0]! + 1}` : `${list.length} pages`);
      this.say(`Removed from ${some(pages.filter((page) => !left.includes(page)))}.${left.length ? ` It stays on ${some(left)}, because something else there would have changed.` : ''}`);
    } catch (error) {
      this.fail(error);
      await this.mend(was);
    } finally {
      this.busy = '';
    }
  }
  /** Does something to pages, and moves their marks along with their words. */
  private async along(pages: number[], work: () => Promise<void>, onlost: (lost: Marked[]) => void, back: Marked[] = []): Promise<void> {
    const on = new Set([...this.book.marked, ...back].map((mark) => mark.index));
    const before = new Map<number, { words: Words; marks: Marked[] }>();
    for (const page of pages) if (on.has(page)) before.set(page, { words: await this.book.read(page), marks: this.book.marked });
    await work();
    const all: Marked[] = [];
    for (const [page, was] of before) await this.follow(page, Promise.resolve(was), (lost) => void all.push(...lost), back.filter((mark) => mark.index === page));
    onlost(all);
  }

  // Back and forth

  get canUndo(): boolean {
    return !!this.edits.done.length;
  }
  get canRedo(): boolean {
    return !!this.edits.undone.length || (!!this.open && !!this.after.length);
  }
  /** Returns the page where something changed, to show it. */
  async undo(): Promise<number | null> {
    if (this.busy) return null;
    this.note = null;
    if (this.open && this.before.length) {
      this.after.push(this.state());
      this.put(this.open, this.before.pop()!);
      return this.open.page;
    }
    await this.close();
    const step = this.edits.done.at(-1);
    return step ? (step.off ? this.turnOff(back(this.edits), step.off.pages, step.lost) : this.turn(back(this.edits), step.change.page, step.lost)) : null;
  }
  async redo(): Promise<number | null> {
    if (this.busy) return null;
    this.note = null;
    if (this.open && this.after.length) {
      this.before.push(this.state());
      this.put(this.open, this.after.pop()!);
      return this.open.page;
    }
    await this.close();
    const step = this.edits.undone[0];
    return step ? (step.off ? this.turnOff(forth(this.edits), step.off.pages) : this.turn(forth(this.edits), step.change.page)) : null;
  }
  private async turn(to: Edits, page: number, lost?: Marked[]): Promise<number> {
    const before = this.book.read(page).then((words) => ({ words, marks: this.book.marked }), () => null);
    await before;
    this.edits = to;
    this.keep();
    await this.make(page, false);
    await this.follow(page, before, () => {}, lost);
    return page;
  }
  /** The same for a watermark. */
  private async turnOff(to: Edits, pages: number[], back?: Marked[]): Promise<number | null> {
    const was = this.edits;
    this.busy = 'One moment…';
    this.drop();
    try {
      let lost: Marked[] = [];
      await this.along(pages, async () => {
        this.edits = to;
        await this.settle();
        const gone = await this.remake(pagesIn(to.done));
        const last = to.done.at(-1);
        if (gone.size) this.edits = { ...to, done: to.done.flatMap((step) => (gone.has(step) ? [] : step === last && step.off ? [{ ...step, gone: [...gone] }] : [step])) };
      }, (all) => (lost = all), back);
      const last = this.edits.done.at(-1);
      if (lost.length && last?.off) this.edits = { ...this.edits, done: this.edits.done.with(-1, { ...last, lost }) };
      this.keep();
    } catch (error) {
      this.fail(error);
      await this.mend(was);
    } finally {
      this.busy = '';
    }
    return pages.includes(this.book.page) ? null : (pages[0] ?? null);
  }
  /** Every old word comes back. Redo brings the changes again, one by one. */
  async restore(): Promise<void> {
    await this.close();
    this.waiting = [];
    const { done, undone } = this.edits;
    const pages = pagesIn(done);
    for (const page of pages) {
      const left = this.edits.done.filter((s) => s.change?.page !== page);
      await this.turn({ done: left, undone: [], out: !left.length }, page, done.flatMap((s) => (s.change?.page === page ? (s.lost ?? []) : [])));
    }
    const offs = this.edits.done.filter((s) => s.off);
    if (offs.length) await this.turnOff({ done: [], undone: [], out: true }, [...new Set(offs.flatMap((s) => s.off!.pages))], offs.flatMap((s) => s.lost ?? []));
    // Changes that went along with a watermark come before it.
    const again = done.flatMap((s): Step[] => (s.off ? [...(s.gone ?? []), { off: s.off }] : [s]));
    // A watermark that would not come back stays off, and the old words are back all the same.
    this.edits = this.edits.done.length ? { ...this.edits, undone: [...again.filter((s) => !s.off), ...undone] } : { done: [], undone: [...again, ...undone], out: true };
    this.keep();
  }

  /** Returns true when the key was used. */
  key(event: KeyboardEvent, does: { done(): void; save(): void; show(page: number): void }): boolean {
    const main = event.metaKey || event.ctrlKey;
    const name = event.key.toLowerCase();
    const go = (step: Promise<number | null>) => void step.then((page) => page !== null && does.show(page));
    if (event.isComposing) return false;
    if (main && (name === 'z' || name === 'y')) {
      if (this.on || this.edits.done.length || this.edits.undone.length) go(name === 'y' || event.shiftKey ? this.redo() : this.undo());
      return true;
    }
    if (main && name === 's' && this.edits.done.length) return does.save(), true;
    if (!this.on || main || event.altKey) return false;
    if (name === 'escape') return this.open ? void this.close() : this.hunt?.picked ? this.drop() : does.done(), true;
    if (this.hunt?.picked && (name === 'delete' || name === 'backspace')) return void this.lift(this.hunt.picked), true;
    if (!this.open || !(event.target as Element).matches('.field')) return false;
    if (name === 'enter') void this.close();
    // A Mac would go to the end of the file with these.
    else if (name === 'home') this.choose(0, event.shiftKey ? this.to : 0);
    else if (name === 'end') this.choose(event.shiftKey ? this.from : this.text.length, this.text.length);
    else if (name === 'arrowup' || name === 'arrowdown') void this.step(name === 'arrowup' ? -1 : 1);
    else return false;
    return true;
  }

  /** Resolves once nothing is being made any more. */
  async rest(): Promise<void> {
    while (this.running) await this.running;
    while (this.busy) await new Promise((done) => setTimeout(done, 50));
  }
  /** The person has the finished file now. Says what is worth knowing about it. */
  left(): string {
    this.edits = { ...this.edits, out: true };
    this.keep();
    const old = this.changes().map((change) => change.old).filter((words) => words.length > 3);
    return this.book.entries.some(({ title }) => old.includes(settled(title))) ? 'The contents list of this PDF still shows the old words.' : '';
  }
  /** The person is done, for now. */
  end(): void {
    void this.close();
    this.on = false;
    this.hunt = this.below = null;
  }
  /** The file is closed. */
  shut(): void {
    this.gone = true;
    this.unwatch();
  }
}
