/** Keeps the table between visits, on this device only, until it is cleared. */
import { broughtBy, type Corners, type Crop, type Id, type Look, type Recipe } from './recipe.ts';

const NAME = 'lantern-pdf';
let database: Promise<IDBDatabase> | undefined;

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const open = () =>
  (database ??= (() => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('files');
      request.result.createObjectStore('recipe');
    };
    return done(request);
  })());

async function write(work: (transaction: IDBTransaction) => void): Promise<void> {
  const transaction = (await open()).transaction(['files', 'recipe'], 'readwrite');
  work(transaction);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

/**
 * Only one window may keep its table, or two would overwrite each other. The first one holds this until it closes.
 * A reloaded page can be slow to let go, so waiting proves nothing: another window counts only when it answers.
 */
export const claim = (): Promise<boolean> =>
  new Promise((resolve) => {
    if (!navigator.locks) return resolve(true);
    const line = new BroadcastChannel(NAME);
    const waiting = new AbortController();
    const giveUp = () => {
      clearTimeout(late);
      waiting.abort();
      line.close();
      resolve(false);
    };
    const late = setTimeout(giveUp, 5000);
    line.onmessage = ({ data }) => data === 'here' && giveUp();
    const hold = () => {
      clearTimeout(late);
      line.onmessage = ({ data }) => data === 'anyone?' && line.postMessage('here');
      line.postMessage('here');
      resolve(true);
      return new Promise(() => {});
    };
    navigator.locks.request(NAME, { signal: waiting.signal }, hold).catch(() => {});
    line.postMessage('anyone?');
  });

/** Every file a recipe can still bring back, including through redo, and the photos that scans were made from. */
export const filesIn = (recipe: Recipe): Id[] => [...new Set(recipe.ops.flatMap(broughtBy).flatMap(({ id, scan }) => (scan ? [id, scan.photo] : [id])))];

/** Returns the stored copy. It is read from disk when needed, so large files do not have to stay in memory. */
export async function keepFile(id: Id, pdf: Blob): Promise<Blob> {
  await write((t) => t.objectStore('files').put(pdf, id));
  return done<Blob>((await open()).transaction('files').objectStore('files').get(id));
}
export const dropFile = (id: Id) => write((t) => t.objectStore('files').delete(id));

const CLEARED = `${NAME}-cleared`;
const NEWEST = `${NAME}-newest`;

/**
 * Every change and every clear has a number. The database and localStorage reach the disk at different times,
 * so after a crash either can be the older one. What has the highest number is what the person did last.
 */
let last = 0;
const next = () => (last = Math.max(last + 1, Date.now()));
const numbers = new WeakMap<Recipe, number>();

/** What stands in localStorage starts with its number. */
const numberIn = (key: string) => Number.parseInt(localStorage.getItem(key) ?? '', 10) || 0;
function jot(key: string, text: string): void {
  try {
    localStorage.setItem(key, text);
  } catch {
    // Then it only counts once the database has it.
  }
}

/** Remembered at once, because its turn to be stored may have to wait for a large file that is still being written. */
export function note(recipe: Recipe): void {
  numbers.set(recipe, next());
  jot(NEWEST, `${last} ${JSON.stringify(recipe)}`);
}
function lastNote(): Recipe | null {
  const text = localStorage.getItem(NEWEST) ?? '';
  try {
    return JSON.parse(text.slice(text.indexOf(' ') + 1)) as Recipe;
  } catch {
    return null;
  }
}

/** Remembered at once for the same reason. It stays until something newer is stored. */
export function clearing(): void {
  localStorage.removeItem(NEWEST);
  jot(CLEARED, String(next()));
}

/** Files nobody can bring back any more leave the device in the same step. */
export const keepRecipe = async (recipe: Recipe, inUse: Set<Id>) => {
  const number = numbers.get(recipe) ?? next();
  await write((t) => {
    t.objectStore('recipe').put(recipe, 'now');
    t.objectStore('recipe').put(number, 'number');
    const files = t.objectStore('files');
    files.getAllKeys().onsuccess = ({ target }) => {
      for (const key of (target as IDBRequest<IDBValidKey[]>).result) if (!inUse.has(String(key))) files.delete(key);
    };
  });
  for (const key of [NEWEST, CLEARED]) if (numberIn(key) <= number) localStorage.removeItem(key);
};

export const forget = () =>
  write((t) => {
    t.objectStore('files').clear();
    t.objectStore('recipe').clear();
  });

/** A photo that was accepted, while its page is still being made. */
export interface Draft {
  id: string;
  name: string;
  photo: Blob;
  corners: Corners;
  look: Look;
  crop?: Crop | null;
  /** How many pages were accepted before it. */
  nth: number;
}
/** With the scan it belongs to. */
export interface KeptDraft extends Draft {
  scan: string;
  place: number;
}
const DRAFT = 'draft ';

/** Written at once and past every queue: a phone may close the browser as soon as its camera opens. */
export function keepDraft(draft: Omit<KeptDraft, 'id'> & { id?: string }, stored: () => void): string {
  const id = draft.id ?? `${DRAFT}${next()}`;
  write((t) => t.objectStore('recipe').put({ ...draft, id }, id)).then(stored, () => {});
  return id;
}
export const dropDraft = (id: string) => write((t) => t.objectStore('recipe').delete(id));

const isOver = (key: string, cleared: number) => !key.startsWith(DRAFT) || Number(key.slice(DRAFT.length)) <= cleared;

/** What the last visit accepted and did not finish. Call it after `recall`. */
export async function leftOver(): Promise<KeptDraft[]> {
  const found = await done<KeptDraft[]>((await open()).transaction('recipe').objectStore('recipe').getAll(IDBKeyRange.bound(DRAFT, `${DRAFT}~`)));
  return found.filter(({ id }) => !isOver(id, numberIn(CLEARED))).sort((a, b) => a.nth - b.nth);
}

/** Null when nothing was kept. Files left by a visit that ended while they were opening are cleared out, never returned. */
export async function recall(): Promise<{ recipe: Recipe; files: Map<Id, Blob> } | null> {
  const transaction = (await open()).transaction(['files', 'recipe']);
  const [stored, number = 0, keys, values] = await Promise.all([
    done<Recipe | undefined>(transaction.objectStore('recipe').get('now')),
    done<number | undefined>(transaction.objectStore('recipe').get('number')),
    done(transaction.objectStore('files').getAllKeys()),
    done<Blob[]>(transaction.objectStore('files').getAll()),
  ]);
  const [noted, cleared] = [numberIn(NEWEST), numberIn(CLEARED)];
  last = Math.max(last, number, noted, cleared);
  // The last visit may have ended before its newest change was stored. Without its files that one is of no use.
  const newest = noted > number ? lastNote() : null;
  const late = newest && filesIn(newest).every((id) => keys.includes(id)) ? newest : null;
  if (!late) localStorage.removeItem(NEWEST);
  if (cleared > (late ? noted : number)) {
    // When this fails, the next visit tries again. What was scanned after the table was cleared is newer, and stays.
    await write((t) => {
      t.objectStore('files').clear();
      const recipe = t.objectStore('recipe');
      recipe.getAllKeys().onsuccess = ({ target }) => {
        for (const key of (target as IDBRequest<IDBValidKey[]>).result) if (isOver(String(key), cleared)) recipe.delete(key);
      };
    }).catch(() => {});
    return null;
  }
  const kept = late ?? stored;
  const needed = kept ? filesIn(kept) : [];
  if (late) {
    numbers.set(late, noted);
    await keepRecipe(late, new Set(needed)).catch(() => {});
  }
  // With a late change that is done already, or it failed and the stored table still needs its own files.
  const strays = late ? [] : keys.filter((key) => !needed.includes(String(key)));
  // Tidying is not worth losing a table over, so a device that refuses it is left alone.
  if (strays.length) await write((t) => strays.forEach((key) => t.objectStore('files').delete(key))).catch(() => {});
  if (!kept) return null;
  const files = new Map(keys.map((key, i) => [String(key), values[i]!] as const).filter(([id]) => needed.includes(id)));
  if (!needed.every((id) => files.has(id))) throw new Error('One of its files is no longer on this device.');
  return { recipe: kept, files };
}
