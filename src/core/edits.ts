/**
 * What somebody changed in the text of a file, on this device only and by the number of that file, like its marks.
 * The changes are made one after another, each on what the ones before it left. The file itself never changes.
 */
import type { Bit, Change } from '../../text/engine.js';
import type { Marked } from './marker.ts';

export type { Bit, Change } from '../../text/engine.js';
/** A watermark that was taken off, and the pages where it was. */
export interface Off {
  bits: Bit[];
  pages: number[];
}
/** One visit to a line, or one watermark. `lost` are marks whose words went with it, and `gone` changes of its own words. */
export type Step = { change: Change; off?: undefined; lost?: Marked[] } | { off: Off; change?: undefined; lost?: Marked[]; gone?: Step[] };
export interface Edits {
  done: Step[];
  undone: Step[];
  /** The person has a finished file with all of this. */
  out: boolean;
}
export const NONE: Edits = { done: [], undone: [], out: true };

/** The words as they come to stand on a line. */
export const settled = (text: string): string => text.replace(/\s+/g, ' ').trim();

const now = (done: Step[], undone: Step[]): Edits => ({ done, undone, out: !done.length });
/** The change at a place in the list, which is its end while somebody writes. It goes away when the old words are back. */
export function set({ done }: Edits, nth: number, change: Change, lost?: Marked[]): Edits {
  const before = done.slice(0, nth);
  return now(settled(change.text) === change.old ? before : [...before, lost?.length ? { change, lost } : { change }], []);
}
/** A watermark goes. Changes in it that no longer fit go along. */
export const lift = ({ done }: Edits, off: Off): Edits => now([...done, { off }], []);
export function back(edits: Edits): Edits {
  const last = edits.done.at(-1);
  return last ? now([...edits.done.slice(0, -1), ...((last.off && last.gone) || [])], [last.off ? { off: last.off } : last, ...edits.undone]) : edits;
}
export const forth = (edits: Edits): Edits => (edits.undone.length ? now([...edits.done, edits.undone[0]!], edits.undone.slice(1)) : edits);
export const changesIn = (steps: Step[]): Change[] => steps.flatMap(({ change }) => change ?? []);
export const bitsIn = (steps: Step[]): Bit[] => steps.flatMap(({ off }) => off?.bits ?? []);
/** The pages with other words. */
export const pagesIn = (steps: Step[]): Set<number> => new Set(changesIn(steps).map(({ page }) => page));

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const NAME = 'lantern-pdf-edits/';
const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;
const good = ({ change: c, off }: Step) =>
  off ? Array.isArray(off.pages) && off.pages.every(whole) && Array.isArray(off.bits) && off.bits.every((b) => typeof b.is === 'string' && [b.x, b.y, b.width, b.height].every(Number.isFinite)) : !!c && Number.isInteger(c.page) && c.page >= 0 && Array.isArray(c.at) && c.at.length === 2 && c.at.every(Number.isFinite) && typeof c.old === 'string' && typeof c.text === 'string';

export function editsOf(print: string, store: Store = localStorage): Edits {
  try {
    const kept = JSON.parse(store.getItem(NAME + print) ?? 'null') as Edits | null;
    // Each change stands on the ones before it, so one that is not whole takes all with it.
    return kept?.done.length && [...kept.done, ...kept.undone].every(good) ? { done: kept.done, undone: kept.undone, out: kept.out === true } : NONE;
  } catch {
    return NONE;
  }
}
/** False when this device has no room for them. */
export function keepEdits(print: string, edits: Edits, store: Store = localStorage): boolean {
  try {
    if (edits.done.length || edits.undone.length) store.setItem(NAME + print, JSON.stringify(edits));
    else store.removeItem(NAME + print);
    return true;
  } catch {
    return false;
  }
}
/** Tells when another window changed the text of this file. Returns what ends that. */
export function watchEdits(print: string, changed: () => void): () => void {
  const heard = (event: StorageEvent) => (event.key === null || event.key === NAME + print) && changed();
  globalThis.addEventListener?.('storage', heard);
  return () => globalThis.removeEventListener?.('storage', heard);
}
