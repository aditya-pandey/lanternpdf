/** Where things are on a line of text that can be changed. A line may lie any way on its page, so everything goes through its frame. */
import type { EditLine } from '../engine/draft.ts';

/** A place on the page, in the measure of the line: along it, and up from it. */
export function onLine({ frame: [a, b, c, d, e, f] }: Pick<EditLine, 'frame'>, x: number, y: number): [number, number] {
  const [dx, dy, whole] = [x - e, y - f, a * d - b * c];
  return [(d * dx - c * dy) / whole, (a * dy - b * dx) / whole];
}
export const onPage = ({ frame: [a, b, c, d, e, f] }: Pick<EditLine, 'frame'>, along: number, up: number): [number, number] => [a * along + c * up + e, b * along + d * up + f];

/** The place between two letters that is nearest. It never falls inside a letter that takes two units. */
export function placeAt({ edges, text }: Pick<EditLine, 'edges' | 'text'>, along: number): number {
  let best = 0;
  edges.forEach((edge, i) => {
    if (/[\udc00-\udfff]/.test(text[i] ?? '') || Math.abs(edge - along) >= Math.abs(edges[best]! - along)) return;
    best = i;
  });
  return best;
}
/** The line under a point of the page, or the nearest within `slack` points. */
export function lineAt(lines: EditLine[], x: number, y: number, slack = 0): { line: EditLine; at: number } | null {
  let [found, far]: [EditLine | null, number] = [null, Infinity];
  for (const line of lines) {
    const [along, up] = onLine(line, x, y);
    const [a, b] = [Math.max(line.edges[0]! - along, along - line.edges.at(-1)!, 0), Math.max(up - line.up, -line.down - up, 0)];
    const by = Math.hypot(line.frame[0], line.frame[1]) * Math.hypot(a, b);
    if (by <= slack && by < far) [found, far] = [line, by];
  }
  return found && { line: found, at: placeAt(found, onLine(found, x, y)[0]) };
}
/** The next line above or below a point, as the arrow keys go. */
export function lineBeside(lines: EditLine[], from: EditLine, along: number, by: 1 | -1): { line: EditLine; at: number } | null {
  const [x, y] = onPage(from, along, from.up / 3);
  let [found, far]: [EditLine | null, number] = [null, Infinity];
  for (const line of lines) {
    if (line === from || line.stuck) continue;
    const near = Math.min(Math.max(onLine(line, x, y)[0], line.edges[0]!), line.edges.at(-1)!);
    const [ax, ay] = onPage(line, near, line.up / 3);
    const down = (ay - y) * by;
    if (down < from.up * 0.3) continue;
    const off = down + Math.abs(ax - x) * 2;
    if (off < far) [found, far] = [line, off];
  }
  return found && { line: found, at: placeAt(found, onLine(found, x, y)[0]) };
}

/** What is typed can have more spaces than what comes to stand on the page. This leads from one to the other. */
export function settledAt(typed: string, at: number): number {
  const before = typed.slice(0, at).replace(/\s+/g, ' ').trimStart().length;
  return Math.min(before, typed.replace(/\s+/g, ' ').trim().length);
}
export function typedAt(typed: string, at: number): number {
  for (let i = 0; i <= typed.length; i++) if (settledAt(typed, i) >= at) return i;
  return typed.length;
}
/** Where the cursor stands along the line. Spaces at the end are not on the page yet, but the cursor goes on. */
export function cursorOn({ edges, up }: Pick<EditLine, 'edges' | 'up'>, typed: string, at: number): number {
  const place = settledAt(typed, at);
  const behind = at - typed.trimEnd().length;
  return edges[Math.min(place, edges.length - 1)]! + (typed.trim() && behind > 0 ? behind * up * 0.33 : 0);
}
