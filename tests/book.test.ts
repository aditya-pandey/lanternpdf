import { describe, expect, it, vi } from 'vitest';
import type { PagesWorker } from '../src/engine/pages.worker.ts';
import type { Remote } from '../src/engine/rpc.ts';
import { Book, type Leaf } from '../src/ui/book.svelte.ts';

const A4 = { width: 595, height: 842 };
const box = { id: 'm', x: 0.1, y: 0.1, width: 0.2, height: 0.1 };
const leaf = (page: string, index: number, marks: Leaf['marks'] = []): Leaf => ({ source: 's', index, turn: 0, marks, upright: A4, size: A4, page });

/** Answers as the worker would, and notes what it was asked. */
function made(leaves: Leaf[], at = { page: 0, down: 0 }, slow = 0) {
  const asked: string[] = [];
  const said = (what: string, index: number) => (asked.push(`${what} ${index}`), `page ${index} tells of rope`);
  const remote = {
    chapters: async () => [{ title: 'Start', depth: 0, page: 0, at: null }, { title: 'Jane Smith', depth: 0, page: 1, at: null }],
    words: async (_: string, index: number) => ({ text: said('words', index), boxes: new Float32Array(), lines: [], links: [{ box: { left: 0, top: 0, right: 1, bottom: 1 }, url: 'https://example.org/jane' }] }),
    plain: async (_: string, index: number) => (await new Promise((r) => setTimeout(r, slow)), said('plain', index)),
  } as unknown as Remote<PagesWorker>;
  return { book: new Book(remote, null, leaves, new Map([['s', 'Lease.pdf']]), at), asked };
}

describe('a page with a black box', () => {
  it('is only a picture, as in the exported file: no words, no links, and nobody even asks for them', async () => {
    const { book, asked } = made([leaf('a', 0), leaf('b', 1, [box]), leaf('c', 2)]);
    expect(await book.read(1)).toMatchObject({ text: '', lines: [], links: [] });
    expect(await book.text(1)).toBe('');
    await book.search('rope', 0, () => {});
    expect(book.hits.map((h) => h.leaf)).toEqual([0, 2]);
    expect(book.blank).toBe(1);
    expect(asked.filter((a) => a.endsWith(' 1'))).toEqual([]);
    await vi.waitFor(() => expect(book.entries.map((e) => e.title)).toEqual(['Start', 'Page 2']));
  });
});

describe('a table that gets more pages while it is read', () => {
  it('stays at the same page, with the same search', async () => {
    const { book } = made([leaf('a', 0), leaf('b', 1), leaf('c', 2)], { page: 2, down: 0.4 });
    await book.search('rope', 2, () => {});
    expect([book.hits.length, book.nth]).toEqual([3, 2]);
    book.renew([leaf('a', 0), leaf('x', 7), leaf('b', 1), leaf('c', 2), leaf('y', 8)], book.names);
    expect([book.at, book.page]).toEqual([{ page: 3, down: 0.4 }, 3]);
    await vi.waitFor(() => expect(book.searching).toBe(false));
    expect(book.hits.map((h) => h.leaf)).toEqual([0, 1, 2, 3, 4]);
    expect(book.nth).toBe(3);
    expect((await book.read(1)).text).toContain('page 7');
    expect((await book.read(3)).text).toContain('page 2');
    expect(book.moves).toBe(1);
  });
  it('leads to the first place that a search finds, also when pages come in meanwhile', async () => {
    const { book } = made([leaf('a', 0), leaf('b', 1), leaf('c', 2)], { page: 0, down: 0 }, 15);
    const met: number[] = [];
    void book.search('page 2', 0, (hit) => met.push(hit.leaf));
    expect([book.searching, book.nth]).toEqual([true, -1]);
    book.renew([leaf('x', 7), leaf('a', 0), leaf('b', 1), leaf('c', 2)], book.names);
    await vi.waitFor(() => expect(book.searching).toBe(false));
    expect([met, book.nth]).toEqual([[3], 0]);
    // A search that had come to its end does not move anybody.
    await book.search('page 9', 0, (hit) => met.push(hit.leaf));
    book.renew([leaf('x', 7), leaf('a', 0), leaf('b', 1), leaf('c', 2), leaf('z', 9)], book.names);
    await vi.waitFor(() => expect(book.searching).toBe(false));
    expect([met, book.hits.length]).toEqual([[3], 1]);
  });
  it('keeps what was chosen when the new pages only follow at the end', () => {
    const { book } = made([leaf('a', 0)]);
    book.renew([leaf('a', 0), leaf('b', 1)], book.names);
    expect(book.leaves).toHaveLength(2);
    expect(book.moves).toBe(0);
  });
});
