import { describe, expect, it } from 'vitest';
import { layerOf, type Layer } from '../src/engine/lines.ts';
import { calm as calmOf, chapterOn, chaptersOf, copied, fits as fitsOf, flow as flowOf, letterAt, near, placeAt, rectsOf, usual, wordAt, yOf } from '../src/ui/reading.ts';

type Pages = { width: number; height: number }[];
const fits = (pages: Pages, room: number) => fitsOf(usual(pages), room);
const calm = (pages: Pages, room: number) => calmOf(usual(pages), room);
const flow = (pages: Pages, room: number, scale: number) => flowOf(pages, usual(pages), room, scale);
const A4 = { width: 595, height: 842 };
const wide = { width: 1190, height: 842 };
const card = { width: 200, height: 120 };

describe('the scroll', () => {
  it('fills the width when asked, and stays calm otherwise', () => {
    expect(flow([A4], 1200, fits([A4], 1200)).widths[0]).toBeCloseTo(1200);
    expect(flow([A4], 1200, calm([A4], 1200)).widths[0]).toBeCloseTo(900);
    expect(flow([A4], 360, calm([A4], 360)).widths[0]).toBeCloseTo(360);
    expect(flow([card], 1200, calm([card], 1200)).widths[0]).toBeCloseTo(400);
  });
  it('shows a wide page among upright ones whole, and a small one small', () => {
    const pages = [A4, wide, A4, card, A4];
    const { widths, heights, width } = flow(pages, 1100, calm(pages, 1100));
    expect(widths[1]).toBeCloseTo(1100);
    expect(heights[1]! / widths[1]!).toBeCloseTo(wide.height / wide.width, 2);
    expect(widths[3]).toBe(Math.round((900 / 595) * 200));
    expect(width).toBeCloseTo(1100);
    const large = flow(pages, 1100, fits(pages, 1100) * 2);
    expect(large.widths[0]).toBeCloseTo(2200);
    expect(large.widths[1]).toBeCloseTo(2200);
    expect(large.width).toBeCloseTo(2200);
    expect(Math.abs(large.lefts[3]! - (2200 - large.widths[3]!) / 2)).toBeLessThanOrEqual(0.5);
  });
  it('puts every page on whole pixels, so nothing is blurred', () => {
    const plan = flow([A4, card, wide], 701, calm([A4], 701) * 1.37);
    for (const list of [plan.tops, plan.lefts, plan.widths, plan.heights]) for (const n of list) expect(Number.isInteger(n)).toBe(true);
  });
  it('finds the page at a height, and the height of a place, there and back', () => {
    const pages = Array.from({ length: 5000 }, (_, i) => (i % 7 ? A4 : wide));
    const plan = flow(pages, 900, calm(pages, 900));
    for (const page of [0, 1, 2499, 4998, 4999]) for (const down of [0, 0.25, 1]) {
      const place = placeAt(plan, yOf(plan, { page, down }));
      expect(place.page).toBe(page);
      expect(place.down).toBeCloseTo(down, 6);
    }
    expect(placeAt(plan, -50)).toEqual({ page: 0, down: 0 });
    expect(placeAt(plan, plan.height + 999)).toEqual({ page: 4999, down: 1 });
    expect(near(plan, plan.tops[10]! + 5, plan.tops[12]! + 5)).toEqual([10, 12]);
    expect(near(plan, plan.tops[10]! - 4, plan.tops[10]! + 5)[1]).toBe(10);
    expect(near(plan, -500, -400)).toEqual([0, 0]);
  });
  it('is never higher than a browser can scroll', () => {
    const pages = Array.from({ length: 20_000 }, () => A4);
    expect(flow(pages, 1200, fits(pages, 1200) * 6).height).toBeLessThan(16_000_000);
  });
  it('holds nothing for no pages', () => {
    expect(flow([], 900, calm([], 900)).height).toBe(0);
    expect(placeAt(flow([], 900, 1), 0)).toEqual({ page: 0, down: 0 });
  });
});

/** Ten points for each letter, twelve high, one line for each entry. `back` runs from right to left. */
const page = (rows: { text: string; x: number; y: number; back?: boolean }[]): Layer => {
  const all = rows.flatMap(({ text, x, y, back }) => [...[...text].map((char, i) => ({ code: char.codePointAt(0)!, box: back ? [x - (i + 1) * 10, y, x - i * 10, y + 12] : [x + i * 10, y, x + (i + 1) * 10, y + 12], kind: 0 })), { code: 10, box: [0, 0, 0, 0], kind: 1 }]);
  return layerOf({ codes: Uint32Array.from(all.map((a) => a.code)), boxes: Float32Array.from(all.flatMap((a) => a.box)), ways: new Float32Array(all.length), kinds: Uint8Array.from(all.map((a) => a.kind)) });
};

describe('choosing words', () => {
  const two = page([{ text: 'first line', x: 50, y: 100 }, { text: 'second', x: 50, y: 120 }, { text: 'beside', x: 300, y: 100 }]);
  it('takes the letter under the pointer, on its nearer side', () => {
    expect(letterAt(two, 51, 106)).toBe(0);
    expect(letterAt(two, 58, 106)).toBe(1);
    expect(letterAt(two, 149, 106)).toBe(10);
  });
  it('knows the letter itself too, for a double click on the end of a word', () => {
    expect(letterAt(two, 58, 106, true)).toBe(0);
    expect(letterAt(two, 149, 106, true)).toBe(9);
    expect(letterAt(page([{ text: 'שלום', x: 200, y: 100, back: true }]), 161, 105, true)).toBe(3);
  });
  it('takes the nearest line from a margin, a gap or below everything', () => {
    expect(letterAt(two, 5, 126)).toBe(11);
    expect(letterAt(two, 200, 107)).toBe(10);
    expect(letterAt(two, 290, 107)).toBe(18);
    expect(letterAt(two, 400, 700)).toBeGreaterThan(17);
    expect(letterAt(page([]), 10, 10)).toBeNull();
  });
  it('goes the other way where the writing does', () => {
    const hebrew = page([{ text: 'שלום', x: 200, y: 100, back: true }]);
    expect(letterAt(hebrew, 199, 105)).toBe(0);
    expect(letterAt(hebrew, 161, 105)).toBe(4);
    expect(rectsOf(hebrew, 0, 2)).toEqual([{ x: 180, y: 100, width: 20, height: 12 }]);
  });
  it('marks whole lines without holes', () => {
    expect(rectsOf(two, 2, 14)).toEqual([
      { x: 70, y: 100, width: 80, height: 12 },
      { x: 50, y: 120, width: 30, height: 12 },
    ]);
    expect(rectsOf(two, 4, 4)).toEqual([]);
  });
  it('takes a whole word at a double click, in scripts without spaces too', () => {
    const word = (text: string, at: number) => text.slice(...wordAt(text, at));
    expect(word('pay the rent.', 5)).toBe('the');
    expect(word('pay the rent.', 0)).toBe('pay');
    expect(word('the tenant’s share', 7)).toBe('tenant’s');
    expect(word('an exam\u00ad\nple of', 11)).toBe('exam\u00ad\nple');
    expect(word('契約期間は一年', 1).length).toBeLessThan(7);
    expect(word('end', 3)).toBe('end');
    expect(wordAt('', 0)).toEqual([0, 0]);
  });
  it('joins words that a line broke, but not lines', () => {
    expect(copied('an exam\u00ad\nple of\nit')).toBe('an example of\nit');
    // PDFium mostly writes no new line after such a hyphen.
    expect(copied('an agree\u00adment about')).toBe('an agreement about');
    expect(copied('Müller\u00ad\nLüdenscheid, A4\u00ad2026, 10\u00ad12, and a cut agree\u00ad')).toBe('Müller-Lüdenscheid, A4-2026, 10-12, and a cut agree-');
  });
});

describe('contents', () => {
  const lease = [{ title: 'Parties', depth: 0, page: 0, at: null }, { title: 'Rent', depth: 0, page: 2, at: null }, { title: 'Due day', depth: 1, page: 2, at: { x: null, y: 300 } }];
  const leaves = (...all: [string, number][]) => all.map(([source, index]) => ({ source, index }));
  it('of one file are its chapters, for the pages that are there, in their new order', () => {
    const list = chaptersOf(leaves(['a', 2], ['a', 0], ['a', 1]), [{ id: 'a', name: 'Lease.pdf', chapters: lease }]);
    expect(list.map(({ title, depth, leaf }) => [title, depth, leaf])).toEqual([['Rent', 0, 0], ['Due day', 1, 0], ['Parties', 0, 1]]);
    expect(chaptersOf(leaves(['a', 1]), [{ id: 'a', name: 'Lease.pdf', chapters: lease }])).toEqual([]);
  });
  it('of several files stand under the name of each', () => {
    const list = chaptersOf(leaves(['b', 0], ['a', 0], ['a', 1], ['a', 2]), [{ id: 'a', name: 'Lease.pdf', chapters: lease }, { id: 'b', name: 'Plan.pdf', chapters: [] }]);
    expect(list.map(({ title, depth, leaf }) => [title, depth, leaf])).toEqual([['Plan.pdf', 0, 0], ['Lease.pdf', 0, 1], ['Parties', 1, 1], ['Rent', 1, 3], ['Due day', 2, 3]]);
  });
  it('name a scan once, though each of its pages is a file', () => {
    const scan = (id: string, place: number) => ({ id, name: 'Scan 2026-12-26', place, chapters: [] });
    const list = chaptersOf(leaves(['a', 0], ['s1', 0], ['s2', 0], ['t1', 0], ['s3', 0]), [{ id: 'a', name: 'Lease.pdf', place: 0, chapters: lease }, scan('s1', 1), scan('s2', 1), scan('s3', 1), scan('t1', 2)]);
    expect(list.map(({ title, depth, leaf }) => [title, depth, leaf])).toEqual([['Lease.pdf', 0, 0], ['Parties', 1, 0], ['Scan 2026-12-26', 0, 1], ['Scan 2026-12-26', 0, 3]]);
  });
  it('do not tell the words of a page with a black box', () => {
    const list = chaptersOf(leaves(['a', 0], ['a', 1], ['a', 2]).map((l) => ({ ...l, marks: l.index === 2 ? [{}] : [] })), [{ id: 'a', name: 'Lease.pdf', chapters: lease }]);
    expect(list.map(({ title, leaf }) => [title, leaf])).toEqual([['Parties', 0], ['Page 3', 2]]);
  });
  it('say which chapter a page is in', () => {
    const list = chaptersOf(leaves(['a', 0], ['a', 1], ['a', 2]), [{ id: 'a', name: 'Lease.pdf', chapters: lease }]);
    expect([0, 1, 2].map((leaf) => chapterOn(list, leaf))).toEqual([0, 0, 1]);
    expect(chapterOn(list.slice(1), 0)).toBe(-1);
  });
});
