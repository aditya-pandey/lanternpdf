/**
 * The PDFs that were opened last, so that the home screen can open them again. On this device only.
 * A copy is kept, because a browser may not go back to a file on the disk by itself. It lies apart from the table,
 * so clearing one leaves the other alone.
 */
export interface Recent {
  /** The number made from the file's bytes (`printOf`). */
  print: string;
  name: string;
  pages: number;
  bytes: number;
  /** When it was last opened. */
  at: number;
}

const NAME = 'lantern-pdf-recent';
const MOST = 10;
/** A larger file is not worth its room. All together stay below the second number. */
export const LARGEST = 100_000_000;
const ROOM = 300_000_000;

/** Newest first, and only as many as may stay. */
export function staying(all: Recent[]): Recent[] {
  let room = ROOM;
  return [...all].sort((a, b) => b.at - a.at).slice(0, MOST).filter(({ bytes }) => (room -= bytes) >= 0);
}

/** "Today", "Yesterday" or a date. */
export function dayOf(at: number, now = new Date()): string {
  const then = new Date(at);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(then)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(then.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let database: Promise<IDBDatabase> | undefined;
const open = () =>
  (database ??= (async () => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('list', { keyPath: 'print' });
      request.result.createObjectStore('files');
    };
    return done(request);
  })());

async function write(work: (list: IDBObjectStore, files: IDBObjectStore) => void): Promise<void> {
  const transaction = (await open()).transaction(['list', 'files'], 'readwrite');
  work(transaction.objectStore('list'), transaction.objectStore('files'));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export const recents = async (): Promise<Recent[]> => staying(await done<Recent[]>((await open()).transaction('list').objectStore('list').getAll()));

/**
 * Undefined when it is no longer here. A copy in memory: opening a file stores it again, and Safari's engine then deletes
 * what was stored before. A file still being read from there would turn blank from the next page on.
 */
export async function recentFile(print: string): Promise<Blob | undefined> {
  const kept = await done<Blob | undefined>((await open()).transaction('files').objectStore('files').get(print));
  return kept && new Blob([await kept.arrayBuffer()], { type: kept.type });
}

export async function keepRecent(one: Recent, pdf: Blob): Promise<void> {
  if (one.bytes > LARGEST) return;
  // The table needs the room more.
  const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {};
  if (quota - usage < one.bytes * 4) return;
  await write((list, files) => {
    list.put(one);
    files.put(pdf, one.print);
    list.getAll().onsuccess = ({ target }) => {
      const all = (target as IDBRequest<Recent[]>).result;
      const stay = new Set(staying(all).map((r) => r.print));
      for (const { print } of all) if (!stay.has(print)) list.delete(print), files.delete(print);
    };
  });
}

/** One of them, or all. */
export const forgetRecent = (print?: string) =>
  write((list, files) => {
    for (const store of [list, files]) print === undefined ? store.clear() : store.delete(print);
  });
