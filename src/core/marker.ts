/**
 * What somebody marked while reading, on this device only. A file is known by a number made from its bytes, so its name is never kept.
 * The file itself never changes. The marks are written into a copy when it is downloaded, shared or printed.
 */
export const COLOURS = ['yellow', 'green', 'pink', 'blue'] as const;
export type Colour = (typeof COLOURS)[number];
/** As they are written into the PDF. On the screen they are the same, see `tokens.css`. */
export const INKS: Record<Colour, [number, number, number]> = { yellow: [255, 214, 51], green: [140, 226, 140], pink: [255, 168, 205], blue: [150, 205, 255] };

export interface Marked {
  id: string;
  /** Its page in the file. */
  index: number;
  /** The letters it covers, and where they lie: x, y, width, height in points from the page's upper left corner. */
  from: number;
  to: number;
  areas: [number, number, number, number][];
  colour: Colour;
  note: string;
}
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const NAME = 'lantern-pdf-marks/';
export const LONGEST_NOTE = 4000;

const good = (m: Marked) =>
  !!m && typeof m.id === 'string' && [m.index, m.from, m.to].every(Number.isInteger) && m.index >= 0 && Array.isArray(m.areas) && m.areas.length > 0 &&
  m.areas.every((a) => Array.isArray(a) && a.length === 4 && a.every(Number.isFinite)) && COLOURS.includes(m.colour) && typeof m.note === 'string';

export function marksOf(print: string, store: Store = localStorage): Marked[] {
  try {
    const kept: unknown = JSON.parse(store.getItem(NAME + print) ?? '[]');
    return Array.isArray(kept) ? (kept as Marked[]).filter(good) : [];
  } catch {
    return [];
  }
}

/** What somebody changed here, laid over what is stored now. The same file can be open in a second window, and neither may take away what the other one wrote. */
export function mergeMarks(before: Marked[], after: Marked[], stored: Marked[]): Marked[] {
  const was = new Map(before.map((m) => [m.id, m]));
  const now = new Map(after.map((m) => [m.id, m]));
  const all = new Map(stored.map((m) => [m.id, m]));
  for (const id of was.keys()) if (!now.has(id)) all.delete(id);
  for (const [id, mark] of now) if (was.get(id) !== mark) all.set(id, mark);
  return [...all.values()].sort((a, b) => a.index - b.index || a.from - b.from);
}

/** Tells when another window changed the marks of this file. Returns what ends that. */
export function watchMarks(print: string, changed: () => void): () => void {
  const heard = (event: StorageEvent) => (event.key === null || event.key === NAME + print) && changed();
  globalThis.addEventListener?.('storage', heard);
  return () => globalThis.removeEventListener?.('storage', heard);
}

/** False when this device has no room for them. */
export function keepMarks(print: string, marks: Marked[], store: Store = localStorage): boolean {
  try {
    if (marks.length) store.setItem(NAME + print, JSON.stringify(marks));
    else store.removeItem(NAME + print);
    return true;
  } catch {
    return false;
  }
}
