/** Where everything on the table sits. Pure arithmetic, so hit-testing works for pages that are not on screen. */
import type { Id, Item, PageItem, PageSize } from '../core/recipe.ts';

export const GAP = 28;
export const LABEL = 26;
const ROW_SPACE = 22;
export const CUT = 48;
const NARROWEST = 48;
/** Kept free under a page that is brought into view, because the lifted bar lies there. */
export const BELOW = 156;
const TARGET = 44;

export interface Cell {
  item: Item;
  /** Position among pages, from 0. Cuts carry the position of the page after them. */
  nth: number;
  x: number;
  y: number;
  width: number;
  height: number;
  row: number;
}
export interface Row {
  top: number;
  bottom: number;
  first: number;
  last: number;
}
/** A place pages can land. `before` is the item that will follow, or null at the end. */
export interface Gap {
  before: Id | null;
  x: number;
  y: number;
  height: number;
}
export interface Layout {
  cells: Cell[];
  rows: Row[];
  height: number;
}

/** Fits a page, as turned, into a square of the given side. */
export function fit(size: PageSize, turn: number, side: number): PageSize {
  const [w, h] = turn % 180 ? [size.height, size.width] : [size.width, size.height];
  const scale = side / Math.max(w, h);
  return { width: Math.max(4, w * scale), height: Math.max(4, h * scale) };
}

export function layout(items: Item[], sizeOf: (page: PageItem) => PageSize, width: number, side: number, margin: number): Layout {
  const cells: Cell[] = [];
  const rows: Row[] = [];
  let y = margin;
  let x = margin;
  let first = 0;
  let nth = 0;
  const endRow = (last: number) => {
    if (last < first) return;
    rows.push({ top: y, bottom: y + side + LABEL, first, last });
    y += side + LABEL + ROW_SPACE;
    x = margin;
    first = last + 1;
  };
  items.forEach((item, i) => {
    if (item.kind === 'cut') {
      endRow(i - 1);
      cells.push({ item, nth, x: margin, y, width: width - margin * 2, height: CUT, row: rows.length });
      rows.push({ top: y, bottom: y + CUT, first: i, last: i });
      y += CUT + ROW_SPACE;
      first = i + 1;
      return;
    }
    const size = fit(sizeOf(item), item.turn, side);
    const cellWidth = Math.max(size.width, NARROWEST);
    if (i > first && x + cellWidth > width - margin) endRow(i - 1);
    cells.push({ item, nth: nth++, x, y, width: cellWidth, height: side, row: rows.length });
    x += cellWidth + GAP;
  });
  endRow(items.length - 1);
  return { cells, rows, height: y + margin };
}

/** The nearest landing place to a point. */
export function gapAt({ cells, rows }: Layout, px: number, py: number): Gap | null {
  if (!rows.length) return null;
  const row = rows.find((r) => py < r.bottom + ROW_SPACE / 2) ?? rows[rows.length - 1]!;
  const lead = cells[row.first]!;
  if (lead.item.kind === 'cut') return edge(cells, py < (row.top + row.bottom) / 2 ? row.first - 1 : row.first + 1, py >= (row.top + row.bottom) / 2);
  for (let i = row.first; i <= row.last; i++) {
    const cell = cells[i]!;
    if (px < cell.x + cell.width / 2) return edge(cells, i, true);
  }
  return edge(cells, row.last, false);
}

/** The gap on the left or right side of one cell. */
export function edge(cells: Cell[], index: number, left: boolean): Gap {
  const cell = cells[Math.min(Math.max(index, 0), cells.length - 1)]!;
  return {
    before: left ? cell.item.id : (cells[index + 1]?.item.id ?? null),
    x: left ? cell.x - GAP / 2 : cell.x + cell.width + GAP / 2,
    y: cell.y,
    height: cell.height,
  };
}

/** Where a press counts for a gap: 44 px wide and all on the table, but never the middle of the page beside it. */
export function target(gap: Gap, page: Cell, width: number): { left: number; width: number } {
  const left = Math.max(0, Math.min(gap.x - TARGET / 2, width - TARGET));
  const right = left + TARGET;
  if (gap.x < page.x) return { left, width: Math.min(right, page.x + page.width * 0.4) - left };
  const from = Math.max(left, page.x + page.width * 0.6);
  return { left: from, width: right - from };
}

/** Where to scroll after a new layout, so that the page being looked at stays where it was on the screen. */
export function stay(old: Layout, now: Layout, top: number, tall: number, ids: (Id | null)[]): number {
  const seen = old.cells.filter((c) => c.y + c.height > top && c.y < top + tall);
  const chosen = seen.find((c) => ids.includes(c.item.id));
  const from = chosen ?? seen[0];
  const to = now.cells.find((c) => c.item.id === from?.item.id);
  if (!from || !to) return top;
  const hidden = top - from.y;
  const next = top && to.y + (hidden > 0 ? (hidden * to.height) / from.height : hidden);
  return chosen ? Math.max(next, Math.min(to.y, to.y + to.height + BELOW - tall)) : next;
}

export function visible({ cells, rows }: Layout, top: number, bottom: number): Cell[] {
  const shown = rows.filter((r) => r.bottom >= top && r.top <= bottom);
  return shown.length ? cells.slice(shown[0]!.first, shown[shown.length - 1]!.last + 1) : [];
}

/** The page above or below, for arrow keys. */
export function vertical({ cells, rows }: Layout, index: number, step: 1 | -1): number {
  const from = cells[index]!;
  const middle = from.x + from.width / 2;
  for (let r = from.row + step; r >= 0 && r < rows.length; r += step) {
    const row = rows[r]!;
    if (cells[row.first]!.item.kind === 'cut') continue;
    let best = row.first;
    for (let i = row.first; i <= row.last; i++) {
      const off = (n: number) => Math.abs(cells[n]!.x + cells[n]!.width / 2 - middle);
      if (off(i) < off(best)) best = i;
    }
    return best;
  }
  return index;
}
