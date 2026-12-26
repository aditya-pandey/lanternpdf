/** Remembers where reading stopped, on this device only. A file is known by a number made from its bytes, so its name is never kept. */
export interface Place {
  page: number;
  /** How far down that page, from 0 to 1. */
  down: number;
}
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const NAME = 'lantern-pdf-places';
const MOST = 200;
const SAMPLE = 65_536;

/** Its size and a number from its first and last bytes. Reading all of a large file would take longer than opening it. */
export async function printOf(file: Blob): Promise<string> {
  const ends = new Blob([file.slice(0, SAMPLE), file.slice(Math.max(SAMPLE, file.size - SAMPLE))]);
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const byte of new Uint8Array(await ends.arrayBuffer())) {
    a = Math.imul(a ^ byte, 2654435761);
    b = Math.imul(b ^ byte, 1597334677);
  }
  return [file.size, a >>> 0, b >>> 0].map((n) => n.toString(36)).join('-');
}

type Kept = [print: string, page: number, down: number][];
function read(store: Store): Kept {
  try {
    const kept: unknown = JSON.parse(store.getItem(NAME) ?? '[]');
    return Array.isArray(kept) ? (kept as Kept).filter((k) => Array.isArray(k) && k.length === 3) : [];
  } catch {
    return [];
  }
}

export function placeOf(print: string, store: Store = localStorage): Place | null {
  const kept = read(store).find(([one]) => one === print);
  return kept ? { page: kept[1], down: kept[2] } : null;
}

export function keepPlace(print: string, { page, down }: Place, store: Store = localStorage): void {
  const others = read(store).filter(([one]) => one !== print);
  if (page > 0 || down > 0.02) others.push([print, page, Math.round(down * 1000) / 1000]);
  try {
    store.setItem(NAME, JSON.stringify(others.slice(-MOST)));
  } catch {
    // Then the file simply opens at its start.
  }
}
