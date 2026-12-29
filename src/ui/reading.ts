/** The arithmetic of reading: where pages lie in one long scroll, which letters a pointer means, and the contents. */
import type { Id, PageSize } from '../core/recipe.ts';
import { SOFT, type Layer } from '../engine/lines.ts';
import type { Chapter, Spot } from '../engine/pdfium.ts';

/** Between two pages, and above the first and below the last. */
export const GAP = 14;
/** Wider than this, lines get too long to follow. */
const CALM = 900;
/** Pixels for each point. Small papers are not blown up. */
const LARGEST_CALM = 2;
/** Browsers stop scrolling somewhat beyond this. */
const HIGHEST = 15_500_000;

export interface Flow {
  tops: Float64Array;
  lefts: Float64Array;
  widths: Float64Array;
  heights: Float64Array;
  width: number;
  height: number;
}

/** The width most pages have. Others are drawn to the same scale. */
export function usual(pages: PageSize[]): number {
  const widths = pages.map((p) => p.width).sort((a, b) => a - b);
  return widths[(widths.length - 1) >> 1] ?? 1;
}
/** Pixels for each point at which a usual page is as wide as the room. */
export const fits = (usual: number, room: number): number => Math.max(room, 1) / usual;
/** Pixels for each point to start with. */
export const calm = (usual: number, room: number): number => Math.min(fits(usual, Math.min(room, CALM)), LARGEST_CALM);

/** A page wider than the others is never wider than the room, unless everything is enlarged. All of it lies on whole pixels. */
/** `lead` is the room above the first page, `tail` that below the last. */
export function flow(pages: PageSize[], usual: number, room: number, scale: number, lead = GAP, tail = GAP): Flow {
  const n = pages.length;
  const plan: Flow = { tops: new Float64Array(n), lefts: new Float64Array(n), widths: new Float64Array(n), heights: new Float64Array(n), width: room, height: 0 };
  if (!n) return plan;
  const most = room * Math.max(1, scale / fits(usual, room));
  let points = 0;
  for (let i = 0; i < n; i++) {
    plan.widths[i] = Math.max(1, Math.min(pages[i]!.width * scale, most));
    points += plan.heights[i] = Math.max(1, (plan.widths[i]! * pages[i]!.height) / pages[i]!.width);
  }
  const less = Math.min(1, (HIGHEST - GAP * (n - 1) - lead - tail) / points);
  let y = lead;
  for (let i = 0; i < n; i++) {
    plan.widths[i] = Math.max(1, Math.round(plan.widths[i]! * less));
    plan.heights[i] = Math.max(1, Math.round(plan.heights[i]! * less));
    plan.tops[i] = y;
    y += plan.heights[i]! + GAP;
    plan.width = Math.max(plan.width, plan.widths[i]!);
  }
  for (let i = 0; i < n; i++) plan.lefts[i] = Math.round((plan.width - plan.widths[i]!) / 2);
  plan.height = y - GAP + tail;
  return plan;
}

/** The last page that starts at or above a height. */
function pageAt({ tops }: Flow, y: number): number {
  let [low, high] = [0, tops.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (tops[middle]! <= y) low = middle;
    else high = middle - 1;
  }
  return Math.max(low, 0);
}
export interface InFlow {
  page: number;
  down: number;
}
export function placeAt(plan: Flow, y: number): InFlow {
  if (!plan.tops.length) return { page: 0, down: 0 };
  const page = pageAt(plan, y);
  return { page, down: Math.min(Math.max((y - plan.tops[page]!) / plan.heights[page]!, 0), 1) };
}
export const yOf = (plan: Flow, { page, down }: InFlow): number => (plan.tops.length ? plan.tops[Math.min(page, plan.tops.length - 1)]! + down * plan.heights[Math.min(page, plan.tops.length - 1)]! : 0);

/** First and last page between two heights. */
export function near(plan: Flow, top: number, bottom: number): [number, number] {
  let first = pageAt(plan, top);
  if (first < plan.tops.length - 1 && plan.tops[first]! + plan.heights[first]! < top) first++;
  return [first, Math.max(first, pageAt(plan, bottom))];
}

// Words

const BACKWARDS = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/**
 * The place between two letters that is nearest to a point on the page, in points from its corner. Null where there are no words.
 * With `itself` it is the letter under the point, on whichever side of it the point lies.
 */
export function letterAt({ text, boxes, lines }: Layer, x: number, y: number, itself = false): number | null {
  let [best, far] = [null as (typeof lines)[number] | null, Infinity];
  for (const line of lines) {
    const [aside, off] = [Math.max(line.x - x, 0, x - line.x - line.width), Math.max(line.y - y, 0, y - line.y - line.height)];
    const distance = Math.hypot(aside, off);
    if (distance < far) [best, far] = [line, distance];
  }
  if (!best) return null;
  const flat = best.way % 180 === 0;
  const [from, to, point] = flat ? [0, 2, x] : [1, 3, y];
  let [nearest, off] = [best.at, Infinity];
  for (let i = best.at; i < best.to; i++) {
    const distance = Math.max(boxes[i * 4 + from]! - point, 0, point - boxes[i * 4 + to]!);
    if (distance < off) [nearest, off] = [i, distance];
  }
  if (itself) return nearest;
  const beyond = point > (boxes[nearest * 4 + from]! + boxes[nearest * 4 + to]!) / 2;
  const back = BACKWARDS.test(text[nearest]!) !== (best.way === 180 || best.way === 270);
  const pair = /[\ud800-\udbff]/.test(text[nearest]!) ? 2 : 1;
  return beyond === back ? nearest : nearest + pair;
}

const breaks = 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
/** The word around a place in the text, as from and to. */
export function wordAt(text: string, at: number): [number, number] {
  if (!text) return [0, 0];
  const here = Math.min(at, text.length - 1);
  const joined = (i: number) => text[i] === SOFT || (text[i] === '\n' && text[i - 1] === SOFT);
  const part = (i: number): [number, number] => {
    // Only the line around it, because a page is long and this is asked on every click.
    const from = text.lastIndexOf('\n', i - 1) + 1;
    const end = text.indexOf('\n', i);
    const line = text.slice(from, end < 0 ? text.length : end);
    const found = line && breaks?.segment(line).containing(Math.min(i - from, line.length - 1));
    return found ? [from + found.index, from + found.index + found.segment.length] : [i, i + 1];
  };
  let [from, to] = joined(here) ? [here, here + 1] : part(here);
  while (joined(from - 1)) from = joined(from - 2) ? from - 2 : from - 1, ([from] = from > 0 ? part(from - 1) : [from]);
  while (joined(to) && to < text.length) to = text[to] === SOFT && text[to + 1] === '\n' ? to + 2 : to + 1, ([, to] = to < text.length ? part(to) : [0, to]);
  return [from, to];
}

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** What to colour for some of the letters: one area for each line, as high as the line. */
export function rectsOf({ boxes, lines }: Layer, from: number, to: number): Area[] {
  const areas: Area[] = [];
  for (const line of lines) {
    const flat = line.way % 180 === 0;
    const [near, far, high] = flat ? [0, 2, line.height] : [1, 3, line.width];
    let open: [number, number] | null = null;
    const end = () => {
      if (open && open[1] > open[0]) areas.push(flat ? { x: open[0], y: line.y, width: open[1] - open[0], height: line.height } : { x: line.x, y: open[0], width: line.width, height: open[1] - open[0] });
      open = null;
    };
    for (let i = Math.max(line.at, from); i < Math.min(line.to, to); i++) {
      const [a, b] = [boxes[i * 4 + near]!, boxes[i * 4 + far]!];
      if (open && a <= open[1] + high * 0.5 && b >= open[0] - high * 0.5) open = [Math.min(open[0], a), Math.max(open[1], b)];
      else end(), (open = [a, b]);
    }
    end();
  }
  return areas;
}

/** Words that were broken at the end of a line come out whole. Before a capital or a number the hyphen is likely their own. */
export const copied = (text: string): string => text.replace(/(?<=\p{L})\u00ad\n?(?=\p{Ll})/gu, '').replace(/\u00ad\n?/g, '-');

// Contents

export interface Entry {
  title: string;
  depth: number;
  /** Its page in the scroll. */
  leaf: number;
  at: Spot | null;
}
/**
 * The chapters of what is being read. Those whose page is not there are left out. Several files each stand under their name, and the pages of one scan under one.
 * A title often repeats a line of its page, so a page with a black box keeps it to itself.
 */
export function chaptersOf(leaves: { source: Id; index: number; marks?: unknown[] }[], files: { id: Id; name: string; place?: number; chapters: Chapter[] }[]): Entry[] {
  const used = [...new Set(leaves.map((l) => l.source))].map((id) => files.find((f) => f.id === id)!);
  if (!used.some((f) => f.chapters.length)) return [];
  return used.flatMap(({ id, name, place, chapters }, nth) => {
    const first = new Map<number, number>();
    leaves.forEach(({ source, index }, leaf) => source === id && !first.has(index) && first.set(index, leaf));
    const under = used.length > 1 ? 1 : 0;
    const own = chapters.flatMap(({ title, depth, page, at }, i): Entry[] => {
      const leaf = first.get(page);
      if (leaf === undefined) return [];
      const hidden = !!leaves[leaf]!.marks?.length;
      if (hidden && chapters.findIndex((c) => c.page === page) < i) return [];
      return [{ title: hidden ? `Page ${leaf + 1}` : title, depth: depth + under, leaf, at: hidden ? null : at }];
    });
    const order = [...first.keys()];
    if (order.some((index, i) => i && index < order[i - 1]!)) own.sort((a, b) => a.leaf - b.leaf);
    if (place !== undefined && used.findIndex((f) => f.place === place) < nth) return own;
    return under ? [{ title: name, depth: 0, leaf: Math.min(...first.values()), at: null }, ...own] : own;
  });
}

/** The chapter that a page is in: the first that starts there, or else the last that started before. */
export function chapterOn(entries: Entry[], leaf: number): number {
  let best = -1;
  entries.forEach((entry, i) => {
    if (entry.leaf > leaf) return;
    const now = best < 0 ? -1 : entries[best]!.leaf;
    if (entry.leaf > now || (entry.leaf === now && now < leaf)) best = i;
  });
  return best;
}
