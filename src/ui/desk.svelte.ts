/** Joins the recipe to the workers, the host and the screen. The recipe stays the only record of the pages. */
import { keepPlace, placeOf, printOf } from '../core/places.ts';
import { forgetRecent, keepRecent, recentFile, recents, type Recent } from '../core/recent.ts';
import { broughtBy, files, fromPhoto, History, letter, numberOf, partOf, withFacts, type Facts, type Id, type Job, type Mark, type Op, type PageItem, type Source, type Table } from '../core/recipe.ts';
import * as session from '../core/session.ts';
import { count, fileNames, filesOn, limitName, losses, partName, sizeNote, type Sized } from '../core/words.ts';
import PagesWorkerFile from '../engine/pages.worker.ts?worker';
import type { PagesWorker } from '../engine/pages.worker.ts';
import { connect } from '../engine/rpc.ts';
import { quartersOf } from '../engine/flatten.ts';
import type { ScanWorker } from '../engine/scan.worker.ts';
import ScanWorkerFile from '../engine/scan.worker.ts?worker';
import ExportWorkerFile from '../export/export.worker.ts?worker';
import type { ExportWorker } from '../export/export.worker.ts';
import { requestsFor } from '../export/request.ts';
import { isPhoto, supported, type Arrived, type HostBridge } from '../host/bridge.ts';
import { Book, leavesOf } from './book.svelte.ts';
import { Sitting, type Around, type Made } from './scan.svelte.ts';
import { Thumbs } from './thumbs.ts';

let made = 0;
const born = Date.now().toString(36);
const newId = (kind: string): Id => `${kind}${born}${(made++).toString(36)}`;

export interface Finished extends Sized {
  name: string;
  file: Blob;
  /** Boxes the check found solid, on pages that hold one picture and no text. */
  blackouts: number;
  /** Pages that became pictures without being blacked out. */
  pictures: { source: Id; index: number }[];
}
interface ToRead {
  id: Id;
  name: string;
  pdf: Blob;
  from: { one: Arrived; guest: boolean };
}
type Work = { state: 'idle' } | { state: 'working'; what: string; done: number; of: number } | { state: 'ready'; files: Finished[]; saved: string | null };

const UNCLEAR = 'The largest size is not clear. Type it again, or choose another one. Then export.';
/** A file as the export built it. */
const UNTOUCHED = { fits: true, softened: 0, dots: null, like: Infinity };

const NOT_KEPT = 'This device could not keep your pages. Export before you close.';
const BACK = 'Lantern PDF was closed before';
const NOT_CLEARED = 'This device could not clear its copy of your pages.';
const NOT_SAVED = 'Could not save';
const NOT_SHARED = 'Could not share.';
const LOCKED = 'locked with a password. Open it on its own to read it.';
const ONLY_READ = 'A locked file can be read here, but not arranged.';
const COVERED = 'Take the black boxes off this page first. Once it is laid flat again, they would no longer lie over what they cover.';
const COPY_COVERED = 'A copy of this page has black boxes.';
const NO_LONGER = 'The pages were cleared.';

/** Tauri rejects with a plain string, workers with an error. An engine that is gone comes back only with a new window. */
const why = (error: unknown) => {
  const { message, reason } = (error ?? {}) as { message?: string; reason?: string };
  return `${message || String(error)}${reason === 'crashed' ? ' Close Lantern PDF and open it again.' : ''}`;
};

export class Desk {
  private history = $state.raw(History.empty);
  /** Lifted pages. Being lifted and being selected are the same thing here. */
  hand = $state.raw<ReadonlySet<Id>>(new Set());
  /** The page the keyboard is on. */
  focus = $state<Id | null>(null);
  /** The gap the keyboard is choosing, as a position from 0 to the number of items. */
  placing = $state<number | null>(null);
  /** The page under the loupe, and whether the black-out pencil is in the hand there. */
  looking = $state<Id | null>(null);
  pencil = $state(false);
  /** A box is half drawn there. Nobody may take it for a black-out. */
  unfinished = $state(false);
  /** What stands in the size field cannot be read as a size, so the limit is still what it was. */
  private unclear = $state(false);
  work = $state.raw<Work>({ state: 'idle' });
  /** Whether anything was done here but adding files. */
  get changed() {
    return this.history.recipe.ops.some((op) => op.do !== 'add');
  }
  opening = $state.raw<{ done: number; of: number } | null>(null);
  problems = $state.raw<string[]>([]);
  /** Whether this table will still be here next time. */
  kept = $state<'yes' | 'no' | 'other window'>('yes');
  /** Read aloud by screen readers. A new object each time, so the same words twice are still news. */
  news = $state.raw({ said: '' });

  private readonly pages = connect<PagesWorker>(new PagesWorkerFile());
  readonly thumbs = new Thumbs(this.pages.remote);
  private readonly pdfs = new Map<Id, Blob>();
  private storing: Promise<unknown> = Promise.resolve();
  private adding: Promise<unknown> = Promise.resolve();
  /** Batches of files that are still opening or waiting to. */
  private batches = 0;
  /** When a file last could not be added. */
  private failedAt = -Infinity;
  /** Finished files that are on their way to the host. A place that never answers must not hold up the next ones. */
  private going = $state.raw<Finished[] | null>(null);
  get saving() {
    return this.work.state === 'ready' && this.going === this.work.files;
  }
  private sharing = false;
  /** Goes up when the table is cleared, so files still opening know they are no longer wanted. */
  private round = 0;
  /** The pages that go out on their own, while and after a new PDF is made of them. */
  private part = $state.raw<ReadonlySet<Id> | null>(null);
  get apart() {
    return !!this.part;
  }
  /** Somebody came from reading to choose pages for a new PDF. */
  choosing = $state(false);
  /** Files being opened, which the recipe does not mention yet. */
  private readonly arriving = new Set<Id>();
  /** Files this device had no room for. A recipe that needs one is not kept. */
  private readonly unkept = new Set<Id>();
  /** Lets go of accepted photos whose pages are on the table, once the stored table is no longer one without them. */
  private readonly unsettled = new Set<() => void>();
  /** What is being read. Null is the table itself. */
  book = $state.raw<Book | null>(null);
  /** A locked file waits for its password. */
  asking = $state.raw<{ name: string; wrong: boolean; busy: boolean } | null>(null);
  /** Where on the screen the next file was pressed, so that it can grow from there. */
  origin: DOMRect | null = null;
  /** It was chosen while another one was being read. */
  beside = false;
  /** The file that is about to be read. */
  fetching = $state<string | null>(null);
  /** The file being read is on its way to the table. */
  arranging = $state(false);
  /** The home screen lies over the table, which stays as it is. An empty table has it anyway. */
  atHome = $state(false);
  /** What was opened last, newest first. */
  recent = $state.raw<Recent[]>([]);
  /** The scanner, while it is open. */
  scanning = $state.raw<Sitting | null>(null);
  private locked: ToRead | null = null;
  /** The file in the reader as it came, and whether it came from another app, so that the way back leads there. */
  private from: { one: Arrived; guest: boolean } | null = null;
  /** Goes up with each file that is to be read, so an older one that is still opening knows it is no longer wanted. */
  private reads = 0;
  /** The last table is back, or there was none. */
  private settled = false;
  private stop: (() => void) | null = null;
  private started = 0;
  private lastTouched: Id | null = null;

  readonly table = $derived<Table>(this.history.now);
  readonly pageItems = $derived(this.table.items.filter((i): i is PageItem => i.kind === 'page'));
  readonly sources = $derived(new Map(this.table.sources.map((s) => [s.id, s])));

  constructor(readonly host: HostBridge) {}

  get sizeUnclear() {
    return this.unclear;
  }
  /** Once the size is clear again, nothing may still ask for it. */
  set sizeUnclear(now: boolean) {
    this.unclear = now;
    if (!now) this.takeBack(UNCLEAR);
  }

  set said(said: string) {
    this.news = { said };
  }
  /** Says something that nobody asked for. It stays until somebody can have read it. */
  tell(said: string): void {
    this.problems = [...this.problems, said];
    this.failedAt = performance.now();
  }

  get canUndo() {
    return this.history.canUndo;
  }
  get canRedo() {
    return this.history.canRedo;
  }

  /** Files chosen before the last table is back wait for it. Otherwise it would replace them. */
  start(): Promise<void> {
    const back = Promise.all([this.restore(), this.lookBack()]).then(() => {});
    this.adding = back.catch(() => {}).then(() => (this.settled = true));
    return back;
  }

  private async restore(): Promise<void> {
    if (!(await session.claim())) {
      this.kept = 'other window';
      this.tell('Lantern PDF is already open in another window. This window starts empty, and is not kept when you close it.');
      return;
    }
    try {
      const kept = await session.recall();
      if (kept) {
        const facts = new Map<Id, Facts>();
        const onTable = new Set(kept.recipe.ops.flatMap(broughtBy).map((s) => s.id));
        for (const [id, pdf] of kept.files) {
          // The photos behind scans are no PDFs. They are only wanted when a page is made again.
          if (onTable.has(id)) facts.set(id, (await this.pages.remote.open(id, pdf, false)).facts);
          this.pdfs.set(id, pdf);
        }
        this.history = History.replay(withFacts(kept.recipe, facts));
        if (this.host.careful && this.canUndo) {
          this.set(this.history.undo());
          this.tell('Lantern PDF stopped twice in a row, so your last change was taken back. Redo brings it back.');
        }
      }
    } catch (error) {
      for (const id of [...this.pdfs.keys()]) this.close(id);
      this.tell(`Your last pages could not be brought back. ${why(error)}`);
    }
    const left = await session.leftOver().catch(() => []);
    if (left.length) this.scan(left);
  }

  private do(op: Op): void {
    // New pages are there to be seen.
    if (op.do === 'add') this.atHome = false;
    this.set(this.history.do(op));
  }

  private set(next: History): void {
    if (next === this.history) return;
    if (this.stop) this.problems = [...this.problems, 'The pages changed, so the export was stopped.'];
    this.stop?.();
    this.fresh = [];
    this.choosing = false;
    const before = this.pageItems;
    // The chosen gap belongs to the item after it, wherever that goes.
    const after = this.placing === null ? null : (this.table.items[this.placing]?.id ?? 'end');
    this.history = next;
    if (!this.pageItems.some((p) => p.marks.length)) [COVERED, COPY_COVERED].forEach((message) => this.takeBack(message));
    if (after) {
      const at = after === 'end' ? this.table.items.length : this.table.items.findIndex((i) => i.id === after);
      this.placing = at < 0 ? null : at;
    }
    this.work = { state: 'idle' };
    this.grip(this.hand);
    const alive = new Set(this.pageItems.map((p) => p.id));
    // When the keyboard's page is gone, the next one takes over, or the last. Pages on an empty table start at the first.
    if (this.focus ? !alive.has(this.focus) : !before.length) {
      const after = before.slice(before.findIndex((p) => p.id === this.focus)).find((p) => alive.has(p.id));
      this.focus = this.lastTouched = (after ?? this.pageItems.at(before.length ? -1 : 0))?.id ?? null;
    }
    if (this.lastTouched && !alive.has(this.lastTouched)) this.lastTouched = this.focus;
    if (this.looking && !alive.has(this.looking)) this.leave();
    const inUse = this.inUse();
    for (const id of [...this.pdfs.keys()]) if (!inUse.has(id)) this.close(id);
    this.keepTable();
  }

  /** The only way into the hand. Pages that have left the table stay out, and an empty hand places nothing. */
  private grip(ids: Iterable<Id>): void {
    const wanted = new Set(ids);
    this.hand = new Set(this.pageItems.filter((p) => wanted.has(p.id)).map((p) => p.id));
    if (!this.hand.size) this.placing = null;
    else this.choosing = false;
    // Other pages in the hand make another file.
    if (this.part && (this.part.size !== this.hand.size || [...this.part].some((id) => !this.hand.has(id)))) {
      if (this.stop) this.problems = [...this.problems, 'Other pages are lifted now, so the export was stopped.'];
      this.stop?.();
      this.part = null;
      this.work = { state: 'idle' };
    }
  }

  private inUse(): Set<Id> {
    return new Set([...session.filesIn(this.history.recipe), ...this.arriving]);
  }

  private close(id: Id): void {
    this.pdfs.delete(id);
    void this.pages.remote.close(id);
  }

  /** One write at a time, in order. */
  private store<T>(work: () => Promise<T>): Promise<T> {
    const result = this.storing.then(work);
    this.storing = result.catch(() => {});
    return result;
  }

  /** A device with no room still lets people work and export. The last table that did fit stays stored. */
  private keepTable(): void {
    if (this.kept === 'other window') return;
    const { round } = this;
    const { recipe } = this.history;
    const fits = !session.filesIn(recipe).some((id) => this.unkept.has(id));
    if (fits) session.note(recipe);
    this.store(async () => {
      if (round !== this.round) return;
      if (!fits) throw new Error('One file did not fit.');
      await session.keepRecipe(recipe, new Set([...this.inUse(), ...session.filesIn(recipe)]));
    }).then(
      () => round === this.round && this.nowKept(),
      () => round === this.round && this.warnNotKept(),
    );
  }

  /** What this device holds is the table as it is now, so nothing may still say otherwise. */
  private nowKept(): void {
    this.kept = 'yes';
    this.takeBack(NOT_KEPT);
    this.takeBack(NOT_CLEARED);
    this.unsettled.forEach((settle) => settle());
    this.unsettled.clear();
  }

  private warnNotKept(): void {
    if (this.kept === 'yes') this.problems = [...this.problems, NOT_KEPT];
    this.kept = 'no';
  }

  /** Removes a message that is no longer true. */
  private takeBack(message: string): void {
    this.problems = this.problems.filter((p) => !p.startsWith(message));
  }

  /** Stores a file and carries on with the stored copy. Without room, the one in memory has to do. */
  private async hold(id: Id, pdf: Blob): Promise<Blob> {
    if (this.kept === 'other window') return pdf;
    try {
      return await this.store(() => session.keepFile(id, pdf));
    } catch {
      this.unkept.add(id);
      return pdf;
    }
  }

  /**
   * What went wrong before goes once the person adds something else here. It stays when nobody can have read it yet,
   * and when files come from outside, because then the person was looking somewhere else.
   */
  private wasRead(opened: boolean): void {
    if (!opened && !this.batches && performance.now() - this.failedAt > 5000) this.problems = [];
  }

  /** Batches open one after another, so two files never get the same letter. Resolves to the first new page. */
  add(arrived: Arrived[], before: Id | null = null, opened = false): Promise<Id | null> {
    const { round } = this;
    if (!arrived.length) return Promise.resolve(null);
    this.wasRead(opened);
    this.batches++;
    // The page after the gap may be removed while the files open. Then the next one still there marks the place.
    const items = this.table.items.map((i) => i.id);
    const next = before ? items.slice(items.indexOf(before)) : [];
    const added = this.adding.then(() => this.open(arrived, next, round)).finally(() => this.batches--);
    this.adding = added.catch(() => {});
    return added;
  }

  private async open(arrived: Arrived[], next: Id[], round: number): Promise<Id | null> {
    if (round !== this.round) return null;
    const failed: string[] = [];
    const sources: Omit<Source, 'place'>[] = [];
    const pages: PageItem[] = [];
    const pictures: Id[] = [];
    for (const [i, file] of arrived.entries()) {
      if (file.refused) {
        failed.push(`${file.name}: ${file.refused}`);
        continue;
      }
      if (!supported(file.name)) {
        failed.push(`${file.name}: not a PDF, JPEG or PNG.${isPhoto(file.name) ? ' Scan takes this kind of photo if this device can read it. Otherwise save it as a JPEG.' : ''}`);
        continue;
      }
      this.opening = { done: i, of: arrived.length };
      const id = newId('s');
      this.arriving.add(id);
      try {
        const photo = !/\.pdf$/i.test(file.name);
        const given = await file.read();
        const opened = await this.pages.remote.open(id, photo ? given : await this.hold(id, given), photo);
        this.pdfs.set(id, photo ? await this.hold(id, opened.pdf) : opened.pdf);
        sources.push({ id, name: file.name, bytes: opened.pdf.size, pages: opened.pages, facts: opened.facts });
        if (!photo && !file.known) void this.remember(file.name, given, opened.pages.length);
        pages.push(...opened.pages.map((_, index): PageItem => ({ kind: 'page', id: newId('p'), source: id, index, turn: 0, marks: [] })));
        if (photo) pictures.push(pages.at(-1)!.id);
      } catch (error) {
        const locked = (error as { reason?: string } | undefined)?.reason === 'password';
        failed.push(`${file.name}: ${locked ? LOCKED : why(error)}`);
        this.arriving.delete(id);
        this.discard(id);
      }
      if (round !== this.round) {
        this.discard(id);
        return null;
      }
    }
    this.opening = null;
    if (failed.length) {
      this.problems = [...this.problems, ...failed];
      this.failedAt = performance.now();
    }
    if (!sources.length) return null;
    const place = this.nextPlace();
    const before = next.find((id) => this.table.items.some((i) => i.id === id)) ?? null;
    const known = new Set(losses(this.table).map((line) => line.text));
    this.do({ do: 'add', sources: sources.map((s, i) => ({ ...s, place: place + i })), pages, before });
    this.fresh = pictures;
    for (const { id } of sources) this.arriving.delete(id);
    if (before && pages[0]) this.visit(pages[0].id);
    // The table is being read, and has more pages now.
    if (this.book && !this.book.file) this.book.renew(leavesOf(this.pageItems, this.sources), this.namesOfFiles());
    const news = losses(this.table).flatMap(({ text }) => (known.has(text) ? [] : [text]));
    this.said = [`Added ${count(pages.length, 'page')} from ${count(sources.length, 'file')}.`, ...news].join(' ');
    return pages[0]?.id ?? null;
  }

  /** The first letter that no file has had, also none that has left the table. */
  private nextPlace(): number {
    const { ops, at } = this.history.recipe;
    return 1 + Math.max(-1, ...ops.slice(0, at).flatMap(broughtBy).map((s) => s.place));
  }

  /** Lets go of a file that never reached the table. */
  private discard(id: Id): void {
    this.close(id);
    if (this.kept !== 'other window') this.store(() => session.dropFile(id)).catch(() => {});
  }

  private readonly nothing = (error: unknown): Arrived[] => (this.tell(why(error)), []);

  async pick(before: Id | null = null): Promise<void> {
    const chosen = await this.host.pick().catch(this.nothing);
    if (!chosen.length) return;
    if (!before && this.toRead(chosen)) return this.read(chosen[0]!);
    await this.lay(chosen, before);
  }
  /** Files for the table. Whoever was reading comes to the table with them, but not for files that could not be opened. */
  async lay(files: Arrived[], before: Id | null = null, opened = false): Promise<Id | null> {
    const { book, reads } = this;
    const first = await this.add(files, before, opened);
    if (!first) return null;
    // Newer than any file that was still on its way to be read. Only now is it certain that they take its place.
    const newest = reads === this.reads;
    if (newest) {
      this.dropLocked();
      this.fetching = null;
    }
    if (!this.arranging && this.book && (this.book === book || (newest && this.book.file))) this.putAway();
    if (!this.fetching && !this.locked) this.nowReading();
    return first;
  }

  // Reading

  /** One PDF on its own is there to be read. With pages on the table it joins them, unless it was opened from outside. */
  toRead([one, ...more]: Arrived[], opened = false): boolean {
    if (!one || more.length || one.refused || !/\.pdf$/i.test(one.name)) return false;
    return opened || !!this.book || (this.settled && this.atHome && !this.scanning) || (this.settled && !this.scanning && !this.table.sources.length && !this.batches);
  }

  /** The file being read, or about to be, came from another app. */
  guest = false;
  /** Another file did not take its place after all, or it was closed. The phone keeps the one it was told of last. */
  private nowReading(): void {
    this.guest = this.from?.guest ?? false;
    this.host.reading?.(this.from?.one ?? null);
  }

  async read(one: Arrived, opened = false): Promise<void> {
    const nth = ++this.reads;
    this.guest = opened;
    this.host.reading?.(one);
    this.wasRead(opened);
    this.asking = this.locked = null;
    this.fetching = one.name;
    const id = newId('r');
    try {
      const pdf = await one.read();
      if (nth === this.reads) await this.begin(nth, { id, name: one.name, pdf, from: { one, guest: opened } });
    } catch (error) {
      if (nth !== this.reads) return;
      this.problems = [...this.problems, `${one.name}: ${why(error)}`];
      this.failedAt = performance.now();
      this.nowReading();
    } finally {
      if (nth === this.reads) this.fetching = null;
    }
  }

  private async begin(nth: number, file: ToRead, password?: string): Promise<void> {
    const { id, name, pdf } = file;
    try {
      const pages = await this.pages.remote.openToRead(id, pdf, password);
      const print = await printOf(pdf);
      if (nth !== this.reads) return void this.pages.remote.close(id);
      this.putAway();
      this.asking = this.locked = null;
      const leaves = pages.map((size, index) => ({ source: id, index, turn: 0 as const, marks: [], upright: size, size, page: null }));
      this.book = new Book(this.pages.remote, { id, name, pdf, print, locked: password !== undefined }, leaves, new Map([[id, name]]), placeOf(print) ?? { page: 0, down: 0 });
      this.from = file.from;
      void this.remember(name, pdf, pages.length, print);
      this.said = `${name}, ${count(pages.length, 'page')}${this.book.at.page ? `. Back at page ${this.book.at.page + 1}` : ''}.`;
    } catch (error) {
      if ((error as { reason?: string } | undefined)?.reason !== 'password') throw error;
      if (nth !== this.reads) return;
      this.locked = file;
      this.asking = { name, wrong: password !== undefined, busy: false };
    }
  }

  /** The password is used once, to open the file, and is not kept. */
  async unlock(password: string): Promise<void> {
    const { locked, asking } = this;
    if (!locked || !asking || asking.busy) return;
    this.asking = { ...asking, busy: true };
    const nth = this.reads;
    try {
      await this.begin(nth, locked, password);
    } catch (error) {
      if (nth !== this.reads) return;
      this.asking = this.locked = null;
      this.problems = [...this.problems, `${locked.name}: ${why(error)}`];
      this.nowReading();
    }
  }
  dropLocked(): void {
    this.reads++;
    this.asking = this.locked = null;
    this.nowReading();
  }

  /** Reads the table as it would be exported, from the page the keyboard is on. */
  readTable(): void {
    if (!this.pageItems.length) return;
    this.putBack();
    const page = Math.max(0, this.pageItems.findIndex((p) => p.id === this.focus));
    this.book = new Book(this.pages.remote, null, leavesOf(this.pageItems, this.sources), this.namesOfFiles(), { page, down: 0 });
    this.said = `Reading ${count(this.pageItems.length, 'page')}.`;
  }

  private namesOfFiles(): Map<Id, string> {
    return new Map(this.table.sources.map((s) => [s.id, s.name]));
  }

  /** Remembers where reading stopped, on this device only. */
  keepPlace(): void {
    if (this.book?.file) keepPlace(this.book.file.print, this.book.at);
  }
  private putAway(): void {
    const { book } = this;
    if (!book) return;
    this.keepPlace();
    book.close();
    if (book.file) {
      this.thumbs.forget(book.file.id);
      void this.pages.remote.close(book.file.id);
    }
    this.book = this.from = null;
  }
  stopReading(): void {
    this.reads++;
    this.asking = this.locked = this.fetching = null;
    this.putAway();
    this.nowReading();
  }

  // Home

  /** What is read is closed. The table, its close-up and an export that is running stay as they are. */
  goHome(): void {
    if (this.book || this.fetching) this.stopReading();
    this.atHome = true;
    this.said = 'Home.';
    void this.lookBack();
  }
  backToTable(): void {
    this.atHome = false;
  }

  /** Without a place to keep them there are simply no recent files. */
  private async lookBack(): Promise<void> {
    this.recent = await recents().catch(() => []);
  }
  private async remember(name: string, pdf: Blob, pages: number, print?: string): Promise<void> {
    try {
      await keepRecent({ print: print ?? (await printOf(pdf)), name, pages, bytes: pdf.size, at: Date.now() }, pdf);
    } catch {
      // Then it is only missing from the list.
    }
    await this.lookBack();
  }
  async openRecent({ print, name }: Recent, from: DOMRect | null = null): Promise<void> {
    this.origin = from;
    const pdf = await recentFile(print).catch(() => undefined);
    if (pdf) return this.read({ name, read: async () => pdf });
    this.tell(`${name}: its copy is no longer on this device. Choose the file again.`);
    await this.forgetRecent(print);
  }
  /** One of them, or all. The files themselves stay where they are. */
  async forgetRecent(print?: string): Promise<void> {
    await forgetRecent(print).catch(() => this.tell('This device could not clear its list of recent files.'));
    await this.lookBack();
  }

  /** Goes from reading to arranging. Resolves to the page to show on the table, or null when reading goes on. */
  async arrange(): Promise<Id | null> {
    const { book } = this;
    if (!book || this.arranging) return null;
    const { file, page } = book;
    if (!file) {
      this.stopReading();
      return book.leaves[page]?.page ?? null;
    }
    if (file.locked) {
      this.takeBack(ONLY_READ);
      this.problems = [...this.problems, ONLY_READ];
      return null;
    }
    this.arranging = true;
    try {
      const first = await this.add([{ name: file.name, known: true, read: async () => (await book.out()).pdf }], null, true);
      // Somebody opened another file in the meantime. That one is being read now.
      if (!first || this.book !== book) return null;
      // Only the reader closes. A file that is still opening goes on.
      this.putAway();
      if (!this.fetching && !this.locked) this.nowReading();
      const at = this.pageItems.findIndex((p) => p.id === first);
      return this.pageItems[at + page]?.id ?? first;
    } finally {
      this.arranging = false;
    }
  }

  // Scanning

  /**
   * Opens the scanner, and in the same press the camera or a choice of photos, because browsers allow that only then.
   * With photos that are left over from the last visit, that scan goes on. With `taken` ones no camera is needed.
   */
  scan(left: session.KeptDraft[] = [], taken: Arrived[] = []): void {
    if (this.scanning) return;
    this.putBack();
    this.leave();
    const [one] = left;
    // Photos that came by themselves are no sign that somebody has read what stands there.
    if (!one && !taken.length) this.problems = [];
    const name = one?.scan ?? `Scan ${new Date().toLocaleDateString('sv')}`;
    // Only this scan can have come to the table under this name since its first photo was kept.
    const own = (s: Source) => !!one && !!s.scan && s.name === name && s.place >= one.place;
    const pages = [...new Map(this.pageItems.filter((p) => own(this.sources.get(p.source)!)).map((p) => [p.source, p.id])).values()];
    const place = () => this.sources.get(this.pageItems.find((p) => p.id === pages[0])?.source ?? '')?.place;
    // Pages of one sitting stay together, also when files are dropped in between.
    const before = () => {
      const items = this.table.items;
      const last = items.findLastIndex((i) => pages.includes(i.id));
      return last < 0 ? null : (items[last + 1]?.id ?? null);
    };
    const lay = async (made: Made) => {
      const page = newId('p');
      await this.keepScan(made, (source) => ({
        do: 'add', before: before(),
        sources: [{ ...source, name, place: place() ?? this.nextPlace(), first: pages.length + 1 }],
        pages: [{ kind: 'page', id: page, source: source.id, index: 0, turn: 0, marks: [] }],
      }));
      pages.push(page);
      this.visit(pages[0]!);
      // Only once the table is stored with the page. In between, a crash brings the page twice rather than never.
      const { draft, done } = made;
      this.store(async () => {
        if (this.kept !== 'yes') return void this.unsettled.add(() => (draft && this.dropDraft(draft), done?.()));
        done?.();
        if (draft) await session.dropDraft(draft);
      }).catch(() => {});
    };
    const keep: Around['keep'] = (draft, stored) => (this.kept === 'other window' ? '' : session.keepDraft({ ...draft, scan: name, place: place() ?? this.nextPlace() }, stored));
    const sitting = this.sit({ once: false, lay, keep }, pages.length);
    if (!one) return void (taken.length ? sitting.take(taken) : sitting.photograph());
    sitting.resume(left);
    const many = left.length > 1;
    this.problems = [...this.problems, `${BACK} ${many ? `${left.length} photos` : 'this photo'} became ${many ? 'pages. They are' : 'a page. It is'} back in the scanner.`];
  }
  private dropDraft(id: string): void {
    this.store(() => session.dropDraft(id)).catch(() => {});
  }

  /** Whether the page can be laid flat, or laid flat again. */
  canAdjust(page: PageItem): boolean {
    return fromPhoto(this.sources.get(page.source)!);
  }

  /** Pictures that were just added. The table offers to crop them, until something else is done. */
  fresh = $state.raw<Id[]>([]);

  /** Crops pictures on the table, one after the other. */
  crop(ids: Id[], nth = 1): void {
    // Copies share one picture, and it is cropped once.
    if (nth === 1) ids = ids.filter((id, n) => { const of = (one: Id) => this.pageItems.find((p) => p.id === one)?.source; return ids.findIndex((one) => of(one) === of(id)) === n; });
    this.putBack();
    this.fresh = [];
    const id = ids[nth - 1];
    if (id) this.adjust(id, { nth, of: ids.length, next: () => this.crop(ids, nth + 1) });
  }

  /** Opens the photo of a page in the scanner, to set its corners again, or straight away to crop it. */
  adjust(id: Id, cropping?: { nth: number; of: number; next(): void }): void {
    const page = this.pageItems.find((p) => p.id === id);
    const source = page && this.sources.get(page.source);
    if (!source || this.scanning || !fromPhoto(source)) return;
    [COVERED, COPY_COVERED].forEach((message) => this.takeBack(message));
    const boxed = this.pageItems.findIndex((p) => p.source === source.id && p.marks.length);
    if (boxed >= 0) {
      this.problems = [...this.problems, page.marks.length ? COVERED : `${COPY_COVERED} It is page ${boxed + 1} now. Take them off there first, or they would no longer lie over what they cover.`];
      return;
    }
    const photo = source.scan?.photo ?? source.id;
    const { scan } = source;
    // A picture that was only cropped has never been looked at as paper.
    const flat = scan && !(scan.crop && scan.look === 'photo' && scan.corners.every(({ x, y }) => x % 1 === 0 && y % 1 === 0)) ? scan : undefined;
    const copies = this.pageItems.filter((p) => p.source === source.id).length - 1;
    const lay = async (made: Made) => {
      await this.keepScan({ ...made, photo }, (anew) => ({ do: 'scan', old: source.id, turned: page.turn, source: { ...anew, name: source.name, place: source.place, first: source.first } }));
      this.said = `${this.nameOf(this.pageItems.find((p) => p.id === id) ?? page)}${copies ? ` and its ${copies > 1 ? `${copies} copies` : 'copy'} are` : ' is'} ${cropping ? 'cropped' : 'made anew'}. Undo brings the old one back.`;
    };
    // A photo that was added as a file is kept as a page of its own, and the photo of a scan as the camera wrote it.
    const read = async () => {
      const kept = this.pdfs.get(photo);
      if (!kept) throw new Error('its photo is no longer on this device.');
      return (await kept.slice(0, 5).text()) === '%PDF-' ? this.pages.remote.photo(photo) : kept;
    };
    const before = cropping
      ? { corners: scan?.corners, look: scan?.look ?? 'photo', crop: scan?.crop, direct: true, unsought: !flat, turn: page.turn }
      : { corners: flat?.corners, look: flat?.look, crop: flat?.crop, turn: page.turn + (scan && !flat ? quartersOf(scan.corners) * 90 : 0) };
    this.visit(id);
    this.sit({ once: true, copies, among: cropping, lay, keep: () => '', next: cropping?.next }).take([{ name: source.name, read }], before);
  }

  private sit({ next, ...own }: Pick<Around, 'once' | 'copies' | 'among' | 'lay' | 'keep'> & { next?(): void }, already = 0): Sitting {
    const around: Around = {
      ...own,
      hire: () => connect<ScanWorker>(new ScanWorkerFile()),
      photograph: (from) => this.host.photograph(from).catch(this.nothing),
      drop: (draft) => this.dropDraft(draft),
      say: (text) => (this.said = text),
      fail: (text) => (this.problems = [...this.problems, text]),
      fixed: (start) => this.takeBack(start),
      end: (on) => {
        this.takeBack(BACK);
        if (this.scanning !== sitting) return;
        this.scanning = null;
        if (on) next?.();
      },
    };
    const sitting = new Sitting(around, already);
    return (this.scanning = sitting);
  }

  /** Stores a page that was made from a photo, and the photo too, and puts it on the table. */
  private keepScan(made: Omit<Made, 'photo'> & { photo: Blob | Id }, asOp: (source: Omit<Source, 'name' | 'place'>) => Op): Promise<void> {
    const { round } = this;
    const kept = this.adding.then(async () => {
      const [id, photo] = [newId('s'), typeof made.photo === 'string' ? made.photo : newId('f')];
      const brought = made.photo === photo ? [id] : [id, photo];
      brought.forEach((one) => this.arriving.add(one));
      try {
        if (made.photo !== photo) this.pdfs.set(photo, await this.hold(photo, made.photo as Blob));
        const pdf = await this.hold(id, made.pdf);
        const { pages, facts } = await this.pages.remote.open(id, pdf, false);
        this.pdfs.set(id, pdf);
        if (round !== this.round) throw new Error(NO_LONGER);
        this.do(asOp({ id, bytes: pdf.size, pages, facts, scan: { photo, corners: made.corners, look: made.look, ...(made.crop && { crop: made.crop }) } }));
      } catch (error) {
        brought.forEach((one) => this.discard(one));
        throw error;
      } finally {
        brought.forEach((one) => this.arriving.delete(one));
      }
    });
    this.adding = kept.catch(() => {});
    return kept;
  }

  // Lifting and placing

  nameOf(page: PageItem): string {
    const source = this.sources.get(page.source)!;
    return `${letter(source.place)} ${numberOf(source, page.index)}`;
  }

  toggle(id: Id): void {
    const hand = new Set(this.hand);
    if (!hand.delete(id)) hand.add(id);
    this.grip(hand);
    this.visit(id);
    this.said = this.hand.size ? `${count(this.hand.size, 'page')} lifted.` : 'Nothing lifted.';
  }

  /** Moves the keyboard to a page. The next range starts there too. */
  visit(id: Id): void {
    this.focus = this.lastTouched = id;
  }

  /** Lifts everything between the last page touched and this one. */
  reach(id: Id, otherwise: Id | null = null): void {
    this.lastTouched ??= otherwise ?? id;
    const ids = this.pageItems.map((p) => p.id);
    const from = ids.indexOf(this.lastTouched);
    const to = ids.indexOf(id);
    this.lift([...this.hand, ...ids.slice(Math.min(from, to), Math.max(from, to) + 1)]);
    this.focus = id;
  }

  lift(ids: Id[]): void {
    this.leave();
    this.grip(ids);
    this.said = `${count(this.hand.size, 'page')} lifted.`;
  }

  /** Returns to what was lifted before a drag that came to nothing. */
  rehold(hand: ReadonlySet<Id>): void {
    this.grip(hand);
    this.said = this.hand.size ? `${count(this.hand.size, 'page')} lifted.` : 'Put back.';
  }

  putBack(): void {
    if (!this.hand.size) return;
    this.grip([]);
    this.said = 'Put back.';
  }

  // Looking closer

  /** Puts a page under the loupe, or puts the loupe away. */
  look(id: Id | null, pencil = this.pencil): void {
    this.grip([]);
    this.pencil = pencil && id !== null;
    this.looking = id;
    if (!id) return;
    this.visit(id);
    const page = this.pageItems.find((p) => p.id === id)!;
    this.said = `${this.nameOf(page)} up close.`;
  }

  /** However the loupe closes, the pencil goes down. Otherwise the next page opened would be drawn on by accident. */
  private leave(): void {
    this.looking = null;
    this.pencil = false;
  }

  private warning = '';
  warnUnfinished(id: Id): void {
    const page = this.pageItems.find((p) => p.id === id);
    if (!page) return;
    this.warning = `The last box on ${this.nameOf(page)} was not finished${page.marks.length ? ' and covers nothing' : ', so nothing is blacked out there'}.`;
    this.problems = [this.warning];
  }

  blackOut(page: Id, area: Omit<Mark, 'id'>): Id {
    const id = newId('m');
    this.do({ do: 'mark', page, mark: { id, ...area } });
    this.problems = this.problems.filter((p) => p !== this.warning);
    this.said = `Blacked out. ${this.boxesOn(page)}`;
    return id;
  }
  uncover(page: Id, mark: Id): void {
    this.do({ do: 'unmark', page, mark });
    this.said = `Box taken off. ${this.boxesOn(page)}`;
  }
  private boxesOn(id: Id): string {
    const n = this.pageItems.find((p) => p.id === id)?.marks.length ?? 0;
    return n ? `${count(n, 'box', 'boxes')} on this page.` : 'None left on this page.';
  }

  private move(before: Id | null): History {
    return this.history.do({ do: 'move', ids: [...this.hand], before });
  }
  /** Whether placing the lifted pages here would change their order. */
  wouldMove(before: Id | null): boolean {
    return this.move(before) !== this.history;
  }

  place(before: Id | null): void {
    const ids = [...this.hand];
    if (!ids.length) return;
    const outputs = files(this.table).length;
    this.set(this.move(before));
    const left = files(this.table).length;
    const at = this.pageItems.findIndex((p) => this.hand.has(p.id));
    const first = this.pageItems[at]!;
    this.visit(first.id);
    this.grip([]);
    this.said = `${ids.length === 1 ? `${this.sources.get(first.source)!.name}, page ${numberOf(this.sources.get(first.source)!, first.index)}` : count(ids.length, 'page')}, now ${at + 1} of ${this.pageItems.length}.${left < outputs ? ` That took out a cut: ${count(left, 'file')} now.` : ''}`;
  }

  turn(by: 90 | 270): void {
    const ids = this.chosen();
    if (!ids.length) return;
    this.do({ do: 'turn', ids, by });
    this.said = `${count(ids.length, 'page')} turned ${by === 90 ? 'right' : 'left'}.`;
  }

  remove(): void {
    const ids = this.chosen();
    if (!ids.length) return;
    this.do({ do: 'remove', ids });
    this.said = `${count(ids.length, 'page')} removed. Undo brings ${ids.length === 1 ? 'it' : 'them'} back.`;
  }

  /** The copies come up in the hand, ready to be placed. */
  copy(): void {
    const ids = this.chosen();
    if (!ids.length) return;
    const as = ids.map(() => newId('p'));
    const items = this.table.items;
    const last = items.findLastIndex((i) => ids.includes(i.id));
    this.do({ do: 'copy', ids, as, before: items[last + 1]?.id ?? null });
    this.grip(as);
    this.said = `${count(as.length, 'copy', 'copies')} lifted.`;
  }

  private chosen(): Id[] {
    if (this.hand.size) return this.pageItems.filter((p) => this.hand.has(p.id)).map((p) => p.id);
    return this.focus ? [this.focus] : [];
  }

  cut(before: Id | null): void {
    if (!before) return;
    this.do({ do: 'cut', id: newId('c'), before });
    this.visit(before);
    this.said = `Cut. ${files(this.table).length} files now.`;
  }
  mend(id: Id): void {
    const { items } = this.table;
    this.visit(items[items.findIndex((i) => i.id === id) + 1]!.id);
    this.do({ do: 'remove', ids: [id] });
    this.said = `Joined. ${count(files(this.table).length, 'file')} now.`;
  }

  setJob(job: Partial<Job>): void {
    this.do({ do: 'job', job });
  }
  /** The largest size wanted for each file, or null when any will do. */
  keepUnder(limit: number | null): void {
    this.setJob({ limit });
    this.said = limit ? `Under ${limitName(limit)}.` : 'Any size.';
  }
  /** Another size is being typed, so an export with the old one is out of date. */
  outdate(): void {
    if (this.stop) this.stop(), (this.said = 'Stopped.');
    if (this.work.state === 'ready') this.work = { state: 'idle' };
  }

  undo(): void {
    if (!this.canUndo) return void (this.said = 'Nothing to undo.');
    this.step(this.history.undo(), 'Undone.');
  }
  redo(): void {
    if (!this.canRedo) return void (this.said = 'Nothing to redo.');
    this.step(this.history.redo(), 'Redone.');
  }
  /** Goes to another moment. A box that comes or goes on a page that is not under the loupe brings that page there. */
  private step(to: History, said: string): void {
    const before = new Map(this.pageItems.map((p) => [p.id, p.marks]));
    this.set(to);
    const changed = this.pageItems.filter((p) => before.has(p.id) && before.get(p.id) !== p.marks);
    if (this.looking && changed.length && !changed.some((p) => p.id === this.looking)) this.look(changed[0]!.id);
    this.said = this.looking && changed[0] ? `${said} ${this.nameOf(changed[0])}: ${this.boxesOn(changed[0].id)}` : said;
  }
  /** Redoes as far as the last file that was undone. Redo still has whatever came after it. */
  bringBack(): void {
    let back = this.history;
    for (let next = back; next.canRedo; ) {
      next = next.redo();
      if (next.now.sources.length > back.now.sources.length) back = next;
    }
    this.set(back);
    this.atHome = false;
    this.said = `${count(filesOn(back.now).length, 'file')} brought back.`;
  }

  async clear(): Promise<void> {
    this.stop?.();
    this.round++;
    this.opening = null;
    this.arriving.clear();
    this.unkept.clear();
    this.leave();
    this.history = History.empty;
    this.grip([]);
    this.focus = this.lastTouched = null;
    this.sizeUnclear = false;
    this.work = { state: 'idle' };
    this.problems = [];
    this.thumbs.clear();
    for (const id of [...this.pdfs.keys()]) this.close(id);
    this.said = 'All pages cleared.';
    if (this.kept !== 'other window') {
      session.clearing();
      await this.store(session.forget).then(
        () => this.nowKept(),
        () => (this.problems = [...this.problems, NOT_CLEARED]),
      );
    }
  }

  // Export

  /** Makes the files, or with `some` one new PDF of the lifted pages, which stay lifted. */
  async make(some = false): Promise<void> {
    const table = some ? partOf(this.table, this.hand) : this.table;
    const outputs = files(table);
    if (!outputs.length) return void (this.said = `No pages left.${this.canUndo ? ' Undo brings them back.' : ''}`);
    if (this.work.state === 'working') return;
    if (this.unfinished) {
      this.problems = ['A box is half drawn. Finish it, or press Escape to drop it. Then export.'];
      return;
    }
    if (this.sizeUnclear) {
      this.problems = [UNCLEAR];
      return;
    }
    this.choosing = false;
    if (some) this.part = this.hand;
    else this.putBack();
    this.problems = [];
    const names = some ? [partName(table)] : fileNames(table);
    const requests = requestsFor(table, this.table);
    // Also those whose black-outs have a say in what may go out here.
    const used = [...new Set(requests.flatMap((r) => [...r.pages, ...r.elsewhere]).map((p) => p.source))].map((id) => ({ id, pdf: this.pdfs.get(id)! }));
    const of = outputs.flat().length;

    let stopped = false;
    this.started = performance.now();
    const show = (what: string, done: number, all = of) => {
      if (!stopped) this.work = { state: 'working', what, done, of: all };
    };
    /** Each stage has an engine of its own, closed as soon as it is done, because their memory never shrinks. */
    const hired = new Set<() => void>();
    const hire = (onEvent?: (event: never) => void) => {
      const { remote, close } = connect<ExportWorker>(new ExportWorkerFile(), onEvent);
      hired.add(close);
      return { remote, close };
    };
    const dismissAll = () => hired.forEach((close) => close());
    const stop = () => {
      stopped = true;
      dismissAll();
      this.stop = null;
      this.work = { state: 'idle' };
    };
    this.stop = stop;
    try {
      let builtBefore = 0;
      const builder = hire((done: number) => show('Building', builtBefore + done));
      show('Building', 0);
      await builder.remote.open(used);
      const built: Blob[] = [];
      for (const request of requests) {
        built.push(await builder.remote.compile(request));
        builtBefore += request.pages.length;
      }
      builder.close();

      // A second engine that had no part in the building decides whether the files may be saved.
      let checkedBefore = 0;
      const checker = hire((done: number) => show('Checking', checkedBefore + done));
      show('Checking', 0);
      await checker.remote.open(used);
      const ready: Finished[] = [];
      for (const [i, file] of built.entries()) {
        const { problems, blackouts, pictures } = await checker.remote.verify(file, requests[i]!);
        checkedBefore += requests[i]!.pages.length;
        if (problems.length) throw new Error(`${names[i]} failed its check, so it was not saved. ${problems.join(' ')}`);
        ready.push({ name: names[i]!, file, size: file.size, ...UNTOUCHED, pages: requests[i]!.pages.length, blackouts, pictures: pictures.map((position) => requests[i]!.pages[position]!) });
      }
      checker.close();

      const { limit } = table.job;
      const large = limit ? ready.filter((one) => one.size > limit) : [];
      for (const [i, one] of large.entries()) {
        // The file is known to be good by now. All that changes from here on is how hard its pictures are packed.
        const step = (what: string, from: number, to: number) => {
          const on = (share: number) => show(what, i + from + (to - from) * share, large.length);
          on(0);
          return hire(({ done, of }: { done: number; of: number }) => on(done / of));
        };
        const packer = step('Shrinking', 0, 0.7);
        const { file, ...told } = await packer.remote.shrink(one.file, limit!);
        packer.close();
        Object.assign(one, told);
        // Without a new picture it stays the file that was checked.
        if (!told.softened) continue;
        const judge = step('Checking', 0.7, 1);
        const problems = await judge.remote.compare(one.file, file, requests[ready.indexOf(one)]!);
        judge.close();
        if (problems.length) throw new Error(`The smaller version of ${one.name} failed its check, so nothing was saved. ${problems.join(' ')} Choose another size, or Any.`);
        Object.assign(one, { file, size: file.size });
      }
      this.work = { state: 'ready', saved: null, files: ready };
      this.said = [`${count(ready.length, 'file')} ready to save.`, ...sizeNote(ready, limit)].join(' ');
    } catch (error) {
      if (stopped) return;
      this.work = { state: 'idle' };
      this.problems = [(error as Error).message];
    } finally {
      dismissAll();
      // The next export may have begun by now, and that one has to stay stoppable.
      if (this.stop === stop) this.stop = null;
    }
    // A file that is larger than asked for is never saved without a word. People decide that themselves.
    if (this.work.state !== 'ready' || !this.work.files.every((f) => f.fits)) return;
    // Where a file can also be shared, the ticket asks which one it shall be.
    if (this.host.share) return;
    // Browsers only show a save window soon after a click. When that has passed, the ticket offers a Save button.
    if (this.host.kind === 'native' || navigator.userActivation?.isActive) await this.save();
  }

  cancel(): void {
    // The second press of a double click on Export lands here.
    if (performance.now() - this.started < 500) return;
    this.stop?.();
    this.said = 'Stopped.';
  }

  async save(): Promise<void> {
    if (this.work.state !== 'ready' || this.saving) return;
    const ready = this.work;
    const { round } = this;
    this.going = ready.files;
    // A press takes back what was said before it. What another save says meanwhile stays.
    const before = this.problems.filter((p) => p.startsWith(NOT_SAVED));
    const forget = () => (this.problems = this.problems.filter((p) => !before.includes(p)));
    try {
      const saved = ready.files.length === 1 ? await this.host.save(ready.files[0]!.name, ready.files[0]!.file) : await this.host.saveAll(ready.files);
      if (saved === null) return;
      forget();
      if (round !== this.round) return void (this.said = saved);
      // The table may have changed while the file was being written. Then this is no longer the newest version.
      const newest = this.work === ready;
      if (newest) this.work = { ...ready, saved };
      if (newest) this.said = [saved, ...sizeNote(ready.files, this.table.job.limit)].join(' ');
      else this.problems = [...this.problems, `${saved} It does not have your latest change.`];
    } catch (error) {
      forget();
      const latest = this.work === ready || round !== this.round;
      this.problems = [...this.problems, `${NOT_SAVED}${latest ? '' : ' the file without your latest change'}. ${why(error)}`];
    } finally {
      if (this.going === ready.files) this.going = null;
    }
  }

  /** Where it goes from there is between the person and the other app, so nothing is said about it. */
  async share(): Promise<void> {
    if (this.work.state !== 'ready' || this.sharing) return;
    this.sharing = true;
    try {
      await this.host.share!(this.work.files);
      this.takeBack(NOT_SHARED);
    } catch (error) {
      this.takeBack(NOT_SHARED);
      this.problems = [...this.problems, `${NOT_SHARED} ${why(error)}`];
    } finally {
      this.sharing = false;
    }
  }
}
