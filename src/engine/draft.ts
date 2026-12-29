/** A file whose text is being changed. It holds the bytes, shows each changed page as it comes to be, and makes the finished file. Loaded when somebody starts to edit. */
import { edit, linesOf, watermarkAt, watermarksOf, withoutWatermarks, type Bit, type Change, type Corners, type EditLine, type Given, type Gone, type Need, type Told, type Watermark } from '../../text/engine.js';
import { settled } from '../core/edits.ts';
import { bytesSource, type PdfDocument, type Pdfium, type Pixels } from './pdfium.ts';

export type { Bit, EditLine, Need, Told, Watermark } from '../../text/engine.js';
export interface Shaped {
  lines: EditLine[];
  told: Told[];
  needs: Need[];
}
type Box = [left: number, top: number, right: number, bottom: number];

/** Pixels for each point when pages are compared, and how far apart two colours may be. */
const [FINE, SAME] = [1.5, 12];
/** So many pages without a watermark are compared at once, and before the file goes out. */
const [FEW, MANY] = [6, 40];

export class Draft {
  private readonly pages = new Map<number, PdfDocument>();
  private readonly bytes: Uint8Array;
  /** Fonts of this device and of the app, for letters that the file lacks. */
  private lent: Given[] = [];
  /** The file without the watermarks that were taken off. */
  private bare: { key: string; bytes: Uint8Array; file: PdfDocument; gone: Gone[]; seen: Set<number> } | null = null;

  constructor(private readonly engine: Pdfium, private readonly file: PdfDocument, bytes: Uint8Array) {
    if (file.guarded()) throw new Error('This file is protected against changes, so its text stays as it is.');
    this.bytes = this.ordered(bytes);
  }
  /** The text engine takes only files that are written by the book. PDFium reads the others too, and writes them properly. */
  private ordered(bytes: Uint8Array): Uint8Array {
    try {
      return linesOf(bytes, 0), bytes;
    } catch {
      const again = this.file.save();
      try {
        return linesOf(again, 0), again;
      } catch {
        throw new Error('The text of this file cannot be changed.');
      }
    }
  }

  /** Fonts by the names of those they serve. They take the place of what was lent under these names before. With none, all are given back. */
  lend(fonts: Given[]): void {
    this.lent = fonts.length ? [...this.lent.filter(({ name }) => !fonts.some((font) => font.name === name)), ...fonts] : [];
  }

  /** Where a page is drawn from now: the file, or the page alone with its changes. */
  pageOf(index: number): [PdfDocument, number] {
    const own = this.pages.get(index);
    return own ? [own, 0] : [this.bare?.file ?? this.file, index];
  }
  private get now(): Uint8Array {
    return this.bare?.bytes ?? this.bytes;
  }

  watermarks(): Watermark[] {
    return watermarksOf(this.bytes);
  }
  under(index: number, x: number, y: number, off: Bit[]): Watermark[] {
    return watermarkAt(this.bytes, index, x, y, off);
  }
  /** From now on the file is without these. The changed pages have to be shaped again. Throws, and leaves all as it was, when anything else would look different. */
  clean(bits: Bit[]): number[] {
    const key = JSON.stringify(bits);
    if (key === (this.bare?.key ?? '[]')) return this.bare?.gone.map(({ page }) => page) ?? [];
    let next: Draft['bare'] = null;
    if (bits.length) {
      const { bytes, gone } = withoutWatermarks(this.bytes, bits);
      if (!gone.length) throw new Error('Something else would look different, so the watermark stays.');
      const file = this.engine.open(bytesSource(bytes));
      next = { key, bytes, file, gone, seen: new Set() };
      try {
        if (file.pageCount !== this.file.pageCount) throw new Error('A page would be missing, so the watermark stays.');
        this.compare(next, FEW);
      } catch (error) {
        file.close();
        throw error;
      }
    }
    for (const index of [...this.pages.keys()]) this.drop(index);
    this.bare?.file.close();
    this.bare = next;
    return next?.gone.map(({ page }) => page) ?? [];
  }
  /** Compares pages from all over the file with how they came. Only where the watermark lay may anything look different. */
  private compare({ file, gone, seen }: NonNullable<Draft['bare']>, most: number): void {
    const left = gone.filter(({ page }) => !seen.has(page));
    const step = Math.max(1, left.length / most);
    for (let at = 0; at < left.length; at += step) {
      const { page, area } = left[Math.floor(at)]!;
      const [before, after, by] = this.both(this.file, file, page);
      if (differs(before, after, [], covered(before, area, by))) throw new Error(`Something else on page ${page + 1} would look different, so the watermark stays.`);
      seen.add(page);
    }
  }
  private both(a: PdfDocument, b: PdfDocument, index: number): [Pixels, Pixels, number] {
    const { width, height } = this.file.size(index);
    const by = Math.min(FINE, 2400 / Math.max(width, height));
    const [across, down] = [Math.ceil(width * by), Math.ceil(height * by)];
    return [a.render(index, across, down), b.render(index, across, down), by];
  }
  /** Makes one page with its changes, and says what its lines are then. */
  shape(index: number, changes: Change[]): Shaped {
    const own = changes.filter((c) => c.page === index);
    if (!own.length) {
      const lines = linesOf(this.now, index);
      this.drop(index);
      return { lines, told: [], needs: [] };
    }
    const { bytes, told, needs } = edit(this.now, own, this.lent, index);
    const lines = linesOf(bytes, 0);
    const document = this.engine.open(bytesSource(bytes));
    this.drop(index);
    this.pages.set(index, document);
    return { lines, told, needs };
  }
  private drop(index: number): void {
    this.pages.get(index)?.close();
    this.pages.delete(index);
  }

  /** The finished file. Throws when a change is not in it, or when anything else would be different. */
  whole(changes: Change[]): Uint8Array<ArrayBuffer> {
    const { bytes, told } = changes.length ? edit(this.now, changes, this.lent) : { bytes: this.now.slice(), told: [] };
    const left = changes.find((_, i) => !told[i]!.ok);
    if (left) throw new Error(`A change on page ${left.page + 1} did not get into the file, so nothing was saved. Undo it and try again.`);
    if (this.bare) this.compare(this.bare, MANY);
    if (changes.length) this.check(bytes, changes);
    return bytes;
  }
  /** Compares every changed page, and those beside it, with the file before the changes. Only on the changed lines may anything look different. */
  check(bytes: Uint8Array, changes: Change[]): void {
    const made = this.engine.open(bytesSource(bytes));
    const old = this.bare?.file ?? this.file;
    try {
      const { pageCount } = this.file;
      if (made.pageCount !== pageCount) throw new Error('A page would be missing, so nothing was saved.');
      const changed = new Set(changes.map((c) => c.page));
      const beside = [...changed].flatMap((n) => [n - 1, n + 1]).filter((n) => n >= 0 && n < pageCount);
      for (const index of new Set([...changed, ...beside])) {
        const [before, after, by] = this.both(old, made, index);
        const own = changes.filter((c) => c.page === index);
        const free = own.length ? [...boxesOf(linesOf(this.now, index), own, 'old'), ...boxesOf(linesOf(bytes, index), own, 'text')] : [];
        if (differs(before, after, free.map((box) => box.map((v) => v * by) as Box)))
          throw new Error(`Something else on page ${index + 1} would look different, so nothing was saved. Undo the last change on that page and try again.`);
      }
    } finally {
      made.close();
    }
  }
  close(): void {
    for (const index of [...this.pages.keys()]) this.drop(index);
    this.bare?.file.close();
    this.bare = null;
  }
}

/** The dots where a watermark lay, with room for letters that reach out of their boxes. */
function covered({ width, height }: Pixels, area: Corners[], by: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (const corners of area) {
    const points = corners.map(([x, y]) => [x * by, y * by] as const);
    const [[ax, ay], , , [dx, dy]] = points as [readonly [number, number], unknown, unknown, readonly [number, number]];
    const room = 3 + Math.min(30, 0.35 * Math.hypot(ax - dx, ay - dy));
    const sides = points.map(([x, y], i) => {
      const [nx, ny] = points[(i + 1) % 4]!;
      const long = Math.hypot(nx - x, ny - y) || 1;
      return [(ny - y) / long, (x - nx) / long, x, y] as const;
    });
    // Which side is inside depends on whether the page or the thing is mirrored.
    const [mx, my] = [points.reduce((sum, [x]) => sum + x, 0) / 4, points.reduce((sum, [, y]) => sum + y, 0) / 4];
    const signs = sides.map(([a, b, x, y]) => Math.sign(a * (mx - x) + b * (my - y)) || 1);
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    const [left, right] = [Math.max(0, Math.floor(Math.min(...xs) - room)), Math.min(width - 1, Math.ceil(Math.max(...xs) + room))];
    for (let y = Math.max(0, Math.floor(Math.min(...ys) - room)); y <= Math.min(height - 1, Math.max(...ys) + room); y++)
      for (let x = left; x <= right; x++) if (sides.every(([a, b, px, py], i) => signs[i]! * (a * (x - px) + b * (y - py)) >= -room)) out[y * width + x] = 1;
  }
  return out;
}

/** Where the lines lie that were changed, with room for letters that reach out of them. */
function boxesOf(lines: EditLine[], changes: Change[], side: 'old' | 'text'): Box[] {
  const words = new Set(changes.map((c) => settled(c[side])));
  return lines.filter((l) => words.has(l.text)).map(({ frame: [a, b, c, d, e, f], edges, up, down }) => {
    const [out, high] = [up * 0.6, up * 0.5];
    const corners = [edges[0]! - out, edges.at(-1)! + out].flatMap((x) => [-down - high, up + high].map((y) => [a * x + c * y + e, b * x + d * y + f] as const));
    const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
}
/** Whether two pictures of a page are different anywhere outside the boxes and the marked dots. */
export function differs(before: Pixels, after: Pixels, free: Box[], marked?: Uint8Array): boolean {
  const { width, height, data } = before;
  const others = after.data;
  const [a, b] = [new Uint32Array(data.buffer, data.byteOffset, width * height), new Uint32Array(others.buffer, others.byteOffset, width * height)];
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      if (a[i] === b[i] || marked?.[i]) continue;
      const far = [0, 1, 2].some((k) => Math.abs(data[i * 4 + k]! - others[i * 4 + k]!) > SAME);
      if (far && !free.some(([left, top, right, bottom]) => x >= left - 1 && x <= right + 1 && y >= top - 1 && y <= bottom + 1)) return true;
    }
  return false;
}
