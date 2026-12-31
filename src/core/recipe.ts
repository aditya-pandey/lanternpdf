/**
 * The recipe: what is on the table and how it got there.
 * Pure data and pure functions. Nothing here knows about PDFs, workers or the screen.
 */
export type Id = string;
export type Turn = 0 | 90 | 180 | 270;

export interface PageSize {
  width: number;
  height: number;
}

/** What a file holds that has a say in what can be promised about the export. */
export interface Facts {
  formFields: boolean;
  bookmarks: boolean;
  /** Someone signed it. An empty box for a signature is a form field. */
  signatures: boolean;
  attachments: boolean;
  /** A form whose real pages only Adobe's programs can draw. */
  adobeOnly?: boolean;
  /** Pages with something to fill in, where that is known. */
  fields?: number[];
  /** Pages that will be saved as pictures because of a hidden layer, where that is known. */
  pictures?: number[];
}

/** A corner of the paper, as fractions of the photo as it is seen upright. */
export interface Corner {
  x: number;
  y: number;
}
/** In the order the finished page has them: top left, top right, bottom right, bottom left. Turning the page turns this list. */
export type Corners = [Corner, Corner, Corner, Corner];
export type Look = 'colour' | 'grey' | 'black' | 'photo';

/** The part of a flat page that was kept, as fractions of it. Turning the page turns this too. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How a page was made from a photo. The photo is kept, so the page can be made again. */
export interface Scan {
  photo: Id;
  corners: Corners;
  look: Look;
  /** Missing when all of the flat page was kept. */
  crop?: Crop;
}

export interface Source {
  id: Id;
  name: string;
  /** Order of arrival. Decides its letter, notch and colour. */
  place: number;
  bytes: number;
  pages: PageSize[];
  facts: Facts;
  /** The number of its page, for pages that were scanned one after another. Each is a file of its own, and they share a letter and a name. */
  first?: number;
  /** For a page that was made here from a photo. */
  scan?: Scan;
}

/** A black-out box, as fractions of the page as its own file shows it, before any turn made here. */
export interface Mark {
  id: Id;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageItem {
  kind: 'page';
  id: Id;
  source: Id;
  index: number;
  turn: Turn;
  marks: Mark[];
}
export interface CutItem {
  kind: 'cut';
  id: Id;
}
export type Item = PageItem | CutItem;

export interface Job {
  scrub: boolean;
  /** Largest size wanted for each file, in bytes. */
  limit: number | null;
}

export interface Table {
  sources: Source[];
  items: Item[];
  job: Job;
}

/** `before` names the item that will follow, or null for the end of the table. */
export type Op =
  | { do: 'add'; sources: Source[]; pages: PageItem[]; before: Id | null }
  /** The page of a photo, made anew. It takes the place of the old one everywhere. `turned` is the turn that is now in the page itself. */
  | { do: 'scan'; old: Id; source: Source; turned?: Turn }
  | { do: 'move'; ids: Id[]; before: Id | null }
  | { do: 'copy'; ids: Id[]; as: Id[]; before: Id | null }
  | { do: 'remove'; ids: Id[] }
  | { do: 'turn'; ids: Id[]; by: 90 | 270 }
  | { do: 'cut'; id: Id; before: Id }
  | { do: 'mark'; page: Id; mark: Mark }
  | { do: 'unmark'; page: Id; mark: Id }
  | { do: 'job'; job: Partial<Job> };

export const emptyTable: Table = { sources: [], items: [], job: { scrub: true, limit: null } };

function insert(items: Item[], added: Item[], before: Id | null): Item[] {
  const at = before === null ? items.length : items.findIndex((i) => i.id === before);
  return at < 0 ? [...items, ...added] : [...items.slice(0, at), ...added, ...items.slice(at)];
}

/** A cut only means something between two pages. */
function tidyCuts(items: Item[]): Item[] {
  const tidy = items.filter((item, i) => item.kind === 'page' || (i > 0 && items[i - 1]!.kind === 'page' && items.slice(i).some((n) => n.kind === 'page')));
  return tidy.length === items.length ? items : tidy;
}

/** The first item at or after the gap that is not itself being moved. */
function landing(items: Item[], moving: Set<Id>, before: Id | null): Id | null {
  if (before === null) return null;
  const from = items.findIndex((i) => i.id === before);
  return items.slice(Math.max(from, 0)).find((i) => !moving.has(i.id))?.id ?? null;
}

const pagesOnly = (table: Table, ids: Set<Id>, change: (page: PageItem) => PageItem): Table => ({
  ...table,
  items: table.items.map((i) => (i.kind === 'page' && ids.has(i.id) ? change(i) : i)),
});

export function apply(table: Table, op: Op): Table {
  switch (op.do) {
    case 'add':
      return { ...table, sources: [...table.sources, ...op.sources], items: insert(table.items, op.pages, op.before) };
    case 'scan': {
      if (!table.sources.some((s) => s.id === op.old)) return table;
      const items = table.items.map((i) => (i.kind === 'page' && i.source === op.old ? { ...i, source: op.source.id, turn: ((i.turn - (op.turned ?? 0) + 360) % 360) as Turn } : i));
      return { ...table, sources: table.sources.map((s) => (s.id === op.old ? op.source : s)), items };
    }
    case 'move': {
      const moving = new Set(op.ids);
      const lifted = table.items.filter((i) => moving.has(i.id));
      const rest = table.items.filter((i) => !moving.has(i.id));
      return { ...table, items: tidyCuts(insert(rest, lifted, landing(table.items, moving, op.before))) };
    }
    case 'copy': {
      const chosen = new Set(op.ids);
      const copies = table.items
        .filter((i): i is PageItem => i.kind === 'page' && chosen.has(i.id))
        .flatMap((page, n) => (op.as[n] ? [{ ...page, id: op.as[n]! }] : []));
      return { ...table, items: insert(table.items, copies, op.before) };
    }
    case 'remove': {
      const gone = new Set(op.ids);
      return { ...table, items: tidyCuts(table.items.filter((i) => !gone.has(i.id))) };
    }
    case 'turn':
      return pagesOnly(table, new Set(op.ids), (p) => ({ ...p, turn: ((p.turn + op.by) % 360) as Turn }));
    case 'cut':
      return { ...table, items: tidyCuts(insert(table.items, [{ kind: 'cut', id: op.id }], op.before)) };
    case 'mark':
      return pagesOnly(table, new Set([op.page]), (p) => ({ ...p, marks: [...p.marks, op.mark] }));
    case 'unmark':
      // A box that is already gone changes nothing, so there is nothing to undo either.
      if (!table.items.some((i) => i.kind === 'page' && i.id === op.page && i.marks.some((m) => m.id === op.mark))) return table;
      return pagesOnly(table, new Set([op.page]), (p) => ({ ...p, marks: p.marks.filter((m) => m.id !== op.mark) }));
    case 'job':
      return { ...table, job: { ...table.job, ...op.job } };
  }
}

/** Every operation since the table was cleared, and how many of them are in force. */
export interface Recipe {
  ops: Op[];
  at: number;
}

/** The files an operation brings to the table. */
export const broughtBy = (op: Op): Source[] => (op.do === 'add' ? op.sources : op.do === 'scan' ? [op.source] : []);

/** A kept table may be older than what the app can tell about a file today. */
export function withFacts({ ops, at }: Recipe, facts: Map<Id, Facts>): Recipe {
  const now = (s: Source): Source => ({ ...s, facts: facts.get(s.id) ?? s.facts });
  return { ops: ops.map((op) => (op.do === 'add' ? { ...op, sources: op.sources.map(now) } : op.do === 'scan' ? { ...op, source: now(op.source) } : op)), at };
}

/** Keeps each state it has passed through, so undo is a step back and never a recalculation. */
export class History {
  private constructor(private readonly ops: Op[], private readonly states: Table[], private readonly at: number) {}

  static readonly empty = new History([], [emptyTable], 0);

  static replay({ ops, at }: Recipe): History {
    const states = [emptyTable];
    for (const op of ops) states.push(apply(states[states.length - 1]!, op));
    return new History(ops, states, Math.min(Math.max(at, 0), ops.length));
  }

  get now(): Table {
    return this.states[this.at]!;
  }
  get canUndo(): boolean {
    return this.at > 0;
  }
  get canRedo(): boolean {
    return this.at < this.ops.length;
  }
  get recipe(): Recipe {
    return { ops: this.ops, at: this.at };
  }

  /** Doing something new forgets whatever had been undone. An operation that changes nothing is not recorded. */
  do(op: Op): History {
    const next = apply(this.now, op);
    if (same(next, this.now)) return this;
    return new History([...this.ops.slice(0, this.at), op], [...this.states.slice(0, this.at + 1), next], this.at + 1);
  }
  undo(): History {
    return this.canUndo ? new History(this.ops, this.states, this.at - 1) : this;
  }
  redo(): History {
    return this.canRedo ? new History(this.ops, this.states, this.at + 1) : this;
  }
}

function same(a: Table, b: Table): boolean {
  return (
    a.sources.length === b.sources.length &&
    a.sources.every((s, i) => s.id === b.sources[i]!.id) &&
    a.job.scrub === b.job.scrub &&
    a.job.limit === b.job.limit &&
    a.items.length === b.items.length &&
    a.items.every((item, i) => {
      const other = b.items[i]!;
      if (item.kind === 'cut' || other.kind === 'cut') return item.id === other.id;
      return item.id === other.id && item.turn === other.turn && item.marks === other.marks;
    })
  );
}

/** Some pages of the table as one file, in the order of the table. */
export function partOf(table: Table, ids: ReadonlySet<Id>): Table {
  return { ...table, items: table.items.filter((i) => i.kind === 'page' && ids.has(i.id)) };
}

/** The files an export will make: the pages between cuts. */
export function files(table: Table): PageItem[][] {
  const out: PageItem[][] = [[]];
  for (const item of table.items) {
    if (item.kind === 'cut') out.push([]);
    else out[out.length - 1]!.push(item);
  }
  return out.filter((pages) => pages.length > 0);
}

export const isBlackedOut = (table: Table): boolean => table.items.some((i) => i.kind === 'page' && i.marks.length > 0);

/** Black-outs make scrubbing compulsory: a hidden name must not survive in a title. */
export const willScrub = (table: Table): boolean => table.job.scrub || isBlackedOut(table);

/** The number people see on a page of this file. */
export const numberOf = (source: Source, index: number): number => (source.first ?? 1) + index;

/** Whether its page can be laid flat: it is a photo, or was made from one. */
export const fromPhoto = ({ name, scan }: Source): boolean => !!scan || !/\.pdf$/i.test(name);

/** A, B … Z, AA, AB … */
export function letter(place: number): string {
  const rest = Math.floor(place / 26);
  return (rest ? letter(rest - 1) : '') + String.fromCharCode(65 + (place % 26));
}
