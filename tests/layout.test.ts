import { expect, it } from 'vitest';
import type { Item, PageItem } from '../src/core/recipe.ts';
import { emptyTable } from '../src/core/recipe.ts';
import { changes, fileNames, size } from '../src/core/words.ts';
import { CUT, edge, GAP, gapAt, layout, stay, target, vertical, visible } from '../src/ui/layout.ts';

const page = (id: string, turn: PageItem['turn'] = 0): Item => ({ kind: 'page', id, source: 's', index: 0, turn, marks: [] });
const a4 = () => ({ width: 595, height: 842 });
const items: Item[] = [page('1'), page('2'), page('3'), page('4', 90), { kind: 'cut', id: 'x' }, page('5')];
const table = layout(items, a4, 600, 200, 20);

it('fills rows, gives a cut its own row, never overlaps or overflows', () => {
  expect(table.rows.map((r) => [r.first, r.last])).toEqual([[0, 2], [3, 3], [4, 4], [5, 5]]);
  expect(table.cells[4]!.height).toBe(CUT);
  for (const [i, a] of table.cells.entries()) {
    expect(a.x + a.width).toBeLessThanOrEqual(580.01);
    const b = table.cells[i + 1];
    if (b && b.row === a.row) expect(b.x - (a.x + a.width)).toBeCloseTo(GAP);
  }
});

it('every gap it draws is the gap it finds', () => {
  for (const [i, cell] of table.cells.entries()) {
    if (cell.item.kind === 'cut') continue;
    for (const left of [true, false]) {
      const gap = edge(table.cells, i, left);
      const found = gapAt(table, gap.x + (left ? 1 : -1), gap.y + 20)!;
      expect(found.before, `${cell.item.id} ${left ? 'left' : 'right'}`).toBe(gap.before);
    }
  }
  expect(gapAt(table, 9999, 9999)!.before).toBeNull();
  expect(gapAt(table, 0, -50)!.before).toBe('1');
  const cut = table.cells[4]!;
  expect(gapAt(table, 100, cut.y + 2)!.before).toBe('x');
  expect(gapAt(table, 100, cut.y + CUT - 2)!.before).toBe('5');
});

it('gives every gap 44 px on the table, and leaves the middle of every page alone', () => {
  const strip = () => ({ width: 40, height: 842 });
  for (const width of [320, 390, 768]) {
    for (const size of [a4, strip]) {
      const { cells } = layout(items, size, width, Math.floor((width - 32 - GAP * 2) / 3 / 0.708), 16);
      for (const [i, cell] of cells.entries()) {
        if (cell.item.kind === 'cut') continue;
        const [left, right] = [true, false].map((side) => target(edge(cells, i, side), cell, width));
        for (const t of [left!, right!]) {
          expect(t.left).toBeGreaterThanOrEqual(0);
          expect(t.left + t.width).toBeLessThanOrEqual(width);
          if (size === a4) expect(t.width).toBe(44);
        }
        const middle = cell.x + cell.width / 2;
        expect(left!.left + left!.width).toBeLessThan(middle);
        expect(right!.left).toBeGreaterThan(middle);
      }
    }
  }
});

it('keeps what you look at on the screen when the page size changes', () => {
  const many = Array.from({ length: 400 }, (_, i) => page(String(i)));
  const at = (side: number, width = 900) => layout(many, a4, width, side, 32);
  const seen = (plan: ReturnType<typeof at>, top: number) => plan.cells.filter((c) => c.y >= top && c.y + c.height <= top + 700).map((c) => c.item.id);
  const [small, large] = [at(180), at(240)];
  const lifted = seen(small, 8000).at(-1)!;
  expect(seen(large, stay(small, large, 8000, 700, [lifted]))).toContain(lifted);
  expect(seen(large, stay(small, large, 8000, 700, []))).toContain(seen(small, 8000)[0]);
  expect(stay(small, large, 0, 700, ['0'])).toBe(0);
  expect(stay(small, small, 8000, 700, [])).toBe(8000);
});

it('finds what is on screen and what is above and below', () => {
  expect(visible(table, 0, 100).map((c) => c.item.id)).toEqual(['1', '2', '3']);
  expect(vertical(table, 0, 1)).toBe(3);
  expect(vertical(table, 3, 1)).toBe(5);
  expect(vertical(table, 0, -1)).toBe(0);
});

it('speaks plainly', () => {
  expect([999, 1000, 199_600, 999_499, 999_500, 1_249_000, 12_400_000].map(size)).toEqual(['999 bytes', '1 KB', '200 KB', '1 MB', '1 MB', '1.25 MB', '12.4 MB']);
  const facts = { formFields: false, bookmarks: false, signatures: false, attachments: false };
  const source = { id: 's', name: 'Tax 2026.pdf', place: 0, bytes: 1, pages: [a4(), a4(), a4()], facts };
  const p = (id: string, index: number, turn: PageItem['turn'] = 0): Item => ({ kind: 'page', id, source: 's', index, turn, marks: [] });
  const now = { ...emptyTable, sources: [source], items: [p('a', 1), p('b', 0, 90), { kind: 'cut' as const, id: 'x' }, p('c', 1)] };
  expect(changes(now).map((l) => l.text)).toEqual(['1 page turned', '1 page copied', '1 page left out', 'Pages rearranged', 'Cut into 2 files']);
  expect(fileNames(now)).toEqual(['Tax 2026 edited 1.pdf', 'Tax 2026 edited 2.pdf']);
});
