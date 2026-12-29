/** What is being read: one file on its own, or the table from its first page to its last. Reading never changes the recipe. */
import { keepMarks, marksOf, mergeMarks, watchMarks, type Marked } from '../core/marker.ts';
import type { Place } from '../core/places.ts';
import type { Id, Mark, PageItem, PageSize, Source, Turn } from '../core/recipe.ts';
import { finder } from '../engine/find.ts';
import type { Layer } from '../engine/lines.ts';
import type { PagesWorker } from '../engine/pages.worker.ts';
import type { Chapter, Link, Spot } from '../engine/pdfium.ts';
import type { Remote } from '../engine/rpc.ts';
import type { HostBridge } from '../host/bridge.ts';
import type { Pen } from './pen.svelte.ts';
import { chaptersOf, type Entry, type InFlow } from './reading.ts';
import type { Thumbs } from './thumbs.ts';

/** A file that is only read. It is not in the recipe. */
export interface ReadFile {
  id: Id;
  name: string;
  pdf: Blob;
  locked: boolean;
  /** What its place is remembered by. */
  print: string;
}
export interface Leaf {
  source: Id;
  index: number;
  turn: Turn;
  marks: Mark[];
  /** As its file shows it, and as it lies here. */
  upright: PageSize;
  size: PageSize;
  /** Its page on the table. */
  page: Id | null;
  /** Pages of one scan are files of their own, and share this. */
  place?: number;
}
export type Words = Layer & { links: Link[] };
export interface Hit {
  leaf: number;
  from: number;
  to: number;
}

/** More than anyone steps through. */
const MOST_HITS = 5000;
const MOST_KEPT = 60;
/** In the exported file a page with a black box is a picture and nothing else, so here it is too. That leaves no way for the covered words to show. */
const PICTURE: Words = { text: '', boxes: new Float32Array(), lines: [], links: [] };

export const leavesOf = (pages: PageItem[], sources: ReadonlyMap<Id, Source>): Leaf[] =>
  pages.map(({ id, source, index, turn, marks }) => {
    const { pages: sizes, place } = sources.get(source)!;
    const upright = sizes[index]!;
    return { source, index, turn, marks, upright, size: turn % 180 ? { width: upright.height, height: upright.width } : upright, page: id, place };
  });

export class Book {
  leaves = $state.raw<Leaf[]>([]);
  names: ReadonlyMap<Id, string>;
  /** Counts how often pages came in before others, so that places told by number no longer hold. */
  moves = $state(0);
  /** The top of the view. The reader keeps it up to date. */
  at: InFlow;
  /** The page that is being looked at. */
  page = $state(0);
  entries = $state.raw<Entry[]>([]);

  /** What somebody marked in this file, in the order of its pages. The table has none of its own. */
  marked = $state.raw<Marked[]>([]);

  /** What changes the text of this file. It is there once somebody wanted that, now or on an earlier day. */
  pen = $state.raw<Pen | null>(null);
  private pens: Promise<Pen> | null = null;
  /** How often the picture of a page and its words were made anew. */
  drawn = $state.raw<ReadonlyMap<number, number>>(new Map());
  worded = $state.raw<ReadonlyMap<number, number>>(new Map());
  /** How large each page is drawn now. */
  readonly views = new Map<number, { width: number; height: number; dark: boolean }>();

  query = $state('');
  hits = $state.raw<Hit[]>([]);
  nth = $state(-1);
  /** Pages looked through for the words, and how many of them hold no words at all. */
  searched = $state(0);
  blank = $state(0);
  /** There are more places than are kept. */
  many = $state(false);

  // By page and not by number, because more pages can come in while the table is read.
  private readonly words = new Map<Id | number, Promise<Words>>();
  private readonly known = new Map<Id | number, Words>();
  private readonly texts = new Map<Id | number, string>();
  private round = 0;
  private onFirst: (hit: Hit) => void = () => {};
  private gone = false;
  private unsaved = false;
  private unwatch = () => {};
  private copy: { marked: Marked[]; steps: unknown; made: Promise<{ pdf: Blob; signed: boolean }> } | null = null;

  constructor(
    private readonly remote: Remote<PagesWorker>,
    readonly file: ReadFile | null,
    leaves: Leaf[],
    names: ReadonlyMap<Id, string>,
    at: Place,
  ) {
    this.leaves = leaves;
    this.names = names;
    this.at = at.page < leaves.length ? at : { page: 0, down: 0 };
    this.page = this.at.page;
    if (file) {
      this.marked = marksOf(file.print);
      this.unwatch = watchMarks(file.print, () => !this.unsaved && (this.marked = marksOf(file.print)));
    }
    void this.findChapters();
  }

  /** Returns false when this device had no room to keep them. They stay until the file is closed. */
  mark(all: Marked[]): boolean {
    const { print } = this.file!;
    // Marks that found no room are only here, so then nothing is taken from there.
    this.marked = mergeMarks(this.marked, all, this.unsaved ? this.marked : marksOf(print));
    this.unsaved = !keepMarks(print, this.marked);
    return !this.unsaved;
  }
  /** Gets everything ready that changes text. It comes only when it is wanted. */
  write(host: HostBridge, thumbs: Thumbs): Promise<Pen> {
    return (this.pens ??= import('./pen.svelte.ts')
      .then(({ Pen }) => Pen.start(this, this.remote, host, thumbs))
      .then((pen) => (this.pen = pen))
      .catch((error: unknown) => {
        this.pens = null;
        throw error;
      }));
  }
  /** A page looks different now. Its words are read again when `words` says so, which can wait while somebody types. */
  changed(on: number | number[], words: boolean): void {
    const pages = [on].flat();
    const more = (all: ReadonlyMap<number, number>) => new Map([...all, ...pages.map((n) => [n, (all.get(n) ?? 0) + 1] as const)]);
    this.drawn = more(this.drawn);
    if (!words) return;
    for (const n of pages) [this.words, this.known, this.texts].forEach((all) => all.delete(n));
    this.worded = more(this.worded);
    if (this.query.trim()) void this.look(this.query, this.hits[this.nth]?.leaf ?? this.page, () => {});
  }
  /** The file as it goes out: as it came, or a copy with the changes and the marks in it. */
  async out(): Promise<{ pdf: Blob; signed: boolean }> {
    const { id, pdf } = this.file!;
    // Changes from an earlier day may still be on their way.
    const pen = await this.pens;
    await pen?.rest();
    const { marked } = this;
    const steps = pen?.edits.done ?? [];
    if (!marked.length && !steps.length) return { pdf, signed: false };
    // Kept until the marks change. A browser shares only right after a press, so a copy that took too long is there for the next one.
    if (this.copy?.marked !== marked || this.copy.steps !== steps) {
      const made = steps.length ? this.remote.edited(id, steps.flatMap((s) => s.change ?? []), marked) : this.remote.marked(id, marked);
      this.copy = { marked, steps, made };
      made.catch(() => this.copy?.made === made && (this.copy = null));
    }
    return this.copy!.made;
  }
  /** A picture of a page as it is in its file, for paper. */
  picture(n: number, width: number, height: number): Promise<ImageBitmap> {
    const { source, index } = this.leaves[n]!;
    return this.remote.render(source, index, width, height);
  }

  get name(): string {
    return this.file?.name ?? '';
  }

  /** More pages are on the table now. The place, the search and the words that were read stay. */
  renew(leaves: Leaf[], names: ReadonlyMap<Id, string>): void {
    const old = this.leaves;
    const waiting = this.searching && this.nth < 0;
    const now = new Map(leaves.map((leaf, n) => [leaf.page, n]));
    const where = (n: number) => now.get(old[n]!.page) ?? 0;
    const moved = old.some((_, n) => where(n) !== n);
    if (moved) {
      this.at = { ...this.at, page: where(this.at.page) };
      this.page = where(this.page);
      this.hits = this.hits.map((hit) => ({ ...hit, leaf: where(hit.leaf) }));
      this.moves++;
    }
    [this.leaves, this.names] = [leaves, names];
    void this.findChapters();
    if (this.query.trim()) void this.look(this.query, this.hits[this.nth]?.leaf ?? this.page, waiting ? this.onFirst : () => {});
  }
  private key = (n: number): Id | number => this.leaves[n]!.page ?? n;

  private async findChapters(): Promise<void> {
    const { leaves } = this;
    const files: { id: Id; name: string; place?: number; chapters: Chapter[] }[] = [];
    for (const [id, place] of new Map(leaves.map((l) => [l.source, l.place]))) files.push({ id, place, name: this.names.get(id)!, chapters: await this.remote.chapters(id).catch(() => []) });
    if (!this.gone && leaves === this.leaves) this.entries = chaptersOf(leaves, files);
  }

  /** The words of a page with their places. Only the last pages looked at are kept. */
  read(n: number): Promise<Words> {
    const key = this.key(n);
    const kept = this.words.get(key);
    const { source, index, marks } = this.leaves[n]!;
    const asked = kept ?? (marks.length ? Promise.resolve(PICTURE) : this.remote.words(source, index));
    this.words.delete(key);
    this.words.set(key, asked);
    if (!kept) {
      asked.then(
        (words) => (this.known.set(key, words), this.texts.set(key, words.text)),
        () => this.words.delete(key),
      );
      for (const old of this.words.keys()) {
        if (this.words.size <= MOST_KEPT) break;
        this.words.delete(old);
        this.known.delete(old);
      }
    }
    return asked;
  }
  /** The same, if it is there already. */
  readNow = (n: number): Words | undefined => this.known.get(this.key(n));

  textNow = (n: number): string | undefined => this.texts.get(this.key(n));
  async text(n: number): Promise<string> {
    const key = this.key(n);
    const kept = this.texts.get(key);
    if (kept !== undefined) return kept;
    const { source, index, marks } = this.leaves[n]!;
    const text = marks.length ? '' : await this.remote.plain(source, index).catch(() => '');
    this.texts.set(key, text);
    return text;
  }

  /** Where in the scroll a place in the file is. On a page that was turned here, that is its top. */
  async spot(n: number, at: Spot | null): Promise<InFlow> {
    const { source, index, turn } = this.leaves[n]!;
    const down = at && !turn ? await this.remote.spot(source, index, at).catch(() => 0) : 0;
    return { page: n, down };
  }
  /** The place in the scroll of a page of the same file. Null when that page is not here. */
  leafOf(from: number, index: number): number | null {
    const { source } = this.leaves[from]!;
    let best: number | null = null;
    this.leaves.forEach((leaf, n) => {
      if (leaf.source === source && leaf.index === index && (best === null || Math.abs(n - from) < Math.abs(best - from))) best = n;
    });
    return best;
  }

  search(words: string, from: number, onFirst: (hit: Hit) => void): Promise<void> {
    this.hits = [];
    this.nth = -1;
    return this.look(words, from, onFirst);
  }
  /**
   * Looks through every page, starting with the one being read and going round once. One page at a time, so drawing always comes in between.
   * Calls back with the first place found, which is the nearest after `from`.
   */
  private async look(words: string, from: number, onFirst: (hit: Hit) => void): Promise<void> {
    const round = ++this.round;
    this.onFirst = onFirst;
    this.query = words;
    this.searched = this.blank = 0;
    this.many = false;
    if (!words.trim()) return;
    const places = finder(words);
    const all = this.leaves.length;
    let found: Hit[] = [];
    let shown = performance.now();
    let paused = shown;
    let blank = 0;
    const show = (searched: number) => {
      const now = this.hits[this.nth];
      // From the page being read to the end, and only then from the start.
      this.hits = found.toSorted((a, b) => a.leaf - b.leaf || a.from - b.from);
      this.nth = now ? this.hits.findIndex((h) => h.leaf === now.leaf && h.from === now.from) : this.hits.findIndex((h) => h === found[0]);
      this.searched = searched;
      this.blank = blank;
      shown = performance.now();
    };
    for (let i = 0; i < all; i++) {
      const leaf = (from + i) % all;
      const text = this.textNow(leaf) ?? (await this.text(leaf));
      if (performance.now() - paused > 10) {
        await new Promise((go) => setTimeout(go));
        paused = performance.now();
      }
      if (round !== this.round) return;
      if (!text.trim()) blank++;
      const first = !found.length;
      for (const [start, to] of places(text)) found.push({ leaf, from: start, to });
      if (found.length > MOST_HITS) {
        found = found.slice(0, MOST_HITS);
        this.many = true;
      }
      if (first && found.length) {
        show(i + 1);
        onFirst(found[0]!);
      } else if (performance.now() - shown > 150) show(i + 1);
      if (this.many) break;
    }
    show(all);
  }
  get searching(): boolean {
    return !!this.query.trim() && this.searched < this.leaves.length && !this.many;
  }
  /** Goes to the next place or the one before, round the ends. */
  step(by: 1 | -1): Hit | null {
    if (!this.hits.length) return null;
    this.nth = (this.nth + by + this.hits.length) % this.hits.length;
    return this.hits[this.nth]!;
  }
  forgetSearch(): void {
    this.round++;
    this.query = '';
    this.hits = [];
    this.nth = -1;
  }

  /** Answers still on their way are no longer wanted. */
  close(): void {
    this.gone = true;
    this.pen?.shut();
    this.unwatch();
    this.forgetSearch();
  }
}
