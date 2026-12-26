/** The arithmetic of the loupe: where a finger on a turned and enlarged page is on the page itself. */
import type { Mark, PageSize, Turn } from '../core/recipe.ts';

export interface Spot {
  x: number;
  y: number;
}
export type Area = Omit<Mark, 'id'>;

/** Times the size at which the whole page shows. The last ones are for low windows, where that size is small. */
const ZOOMS = [1, 1.5, 2, 3, 4, 6, 9, 14, 20, 30, 40];
/** Close enough to place a box between two lines of small print: four times the size on paper, or six times the whole view. */
export const mostZoom = (pixelsPerPoint: number): number => Math.min(Math.max(6, (4 * 96) / 72 / pixelsPerPoint), ZOOMS[ZOOMS.length - 1]!);
/** Smaller than this on the screen is a slip of the hand, not a box. */
const SMALLEST = 4;

export const zoomed = (zoom: number, most: number): number => Math.min(Math.max(zoom, 1), most);
export const zoomStep = (zoom: number, by: 1 | -1, most: number): number =>
  zoomed((by > 0 ? ZOOMS.find((z) => z > zoom + 0.01) : ZOOMS.findLast((z) => z < zoom - 0.01)) ?? (by > 0 ? most : 1), most);

/** From the page as it lies on the screen to the page as its own file shows it. Both run from 0 to 1. */
export function toPage({ x, y }: Spot, turn: Turn): Spot {
  if (turn === 90) return { x: y, y: 1 - x };
  if (turn === 180) return { x: 1 - x, y: 1 - y };
  if (turn === 270) return { x: 1 - y, y: x };
  return { x, y };
}
const back = (turn: Turn) => ((360 - turn) % 360) as Turn;

/** The box between two corners, whichever way it was drawn. It never leaves the page. */
export function between(a: Spot, b: Spot): Area {
  const inside = (n: number) => Math.min(Math.max(n, 0), 1);
  const [left, right] = [inside(Math.min(a.x, b.x)), inside(Math.max(a.x, b.x))];
  const [top, bottom] = [inside(Math.min(a.y, b.y)), inside(Math.max(a.y, b.y))];
  return { x: left, y: top, width: right - left, height: bottom - top };
}

const corners = ({ x, y, width, height }: Area): [Spot, Spot] => [{ x, y }, { x: x + width, y: y + height }];
const map = (area: Area, turn: Turn): Area => {
  const [a, b] = corners(area);
  return between(toPage(a, turn), toPage(b, turn));
};
/** A box as it lies on the screen, and back again. */
export const toScreen = (area: Area, turn: Turn): Area => map(area, back(turn));
export const fromScreen = (area: Area, turn: Turn): Area => map(area, turn);

/** Moves a box, or its right and bottom edges, as seen on the screen. `step` is one press, as a share of the page. */
export function nudge(area: Area, turn: Turn, [right, down]: readonly [number, number], step: PageSize, resize: boolean): Area {
  const seen = toScreen(area, turn);
  const stay = (n: number, from: number, to: number) => Math.min(Math.max(n, from), to);
  const moved = resize
    ? { ...seen, width: stay(seen.width + right * step.width, step.width, 1 - seen.x), height: stay(seen.height + down * step.height, step.height, 1 - seen.y) }
    : { ...seen, x: stay(seen.x + right * step.width, 0, 1 - seen.width), y: stay(seen.y + down * step.height, 0, 1 - seen.height) };
  return fromScreen(moved, turn);
}

export const bigEnough = (area: Area, turn: Turn, shown: PageSize): boolean => {
  const { width, height } = toScreen(area, turn);
  return width * shown.width >= SMALLEST && height * shown.height >= SMALLEST;
};

/** The box at a point on the screen: the one on top there, or else the nearest a finger could have meant. Null is none. */
export function boxAt(boxes: readonly { id: string; left: number; top: number; right: number; bottom: number }[], x: number, y: number, reach: number): string | null {
  let best: { id: string; far: number } | null = null;
  for (const { id, left, top, right, bottom } of boxes) {
    const far = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
    if (far <= reach && (!best || far <= best.far)) best = { id, far };
  }
  return best?.id ?? null;
}

/** Said aloud, for people who place a box without seeing it. */
export function where(area: Area, turn: Turn): string {
  const { x, y, width, height } = toScreen(area, turn);
  const share = (n: number) => `${Math.round(n * 100)}%`;
  return `${share(x)} from the left, ${share(y)} from the top, ${share(width)} wide, ${share(height)} high`;
}

/** How many pixels across to draw. Steps of 32, so small changes in size do not draw the page again. */
export function sharpWidth(upright: PageSize, ratio: number, mostPixels: number): number {
  const limit = Math.sqrt((mostPixels * upright.width) / upright.height);
  return Math.max(32, Math.min(Math.ceil((upright.width * ratio) / 32) * 32, Math.floor(limit / 32) * 32));
}
