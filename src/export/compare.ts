/** Decides whether a file whose pictures were packed harder may be saved. */
import { changesBetween } from '../engine/changes.ts';
import { bytesSource, type PdfDocument, type Pdfium, type Pixels, type Size } from '../engine/pdfium.ts';
import { inspect } from '../engine/scrub.ts';
import { isStrict, type Request } from './compile.ts';
import { isBlack, untidy } from './verify.ts';

/**
 * How far a picture may be off, measured on hundreds of photos, scans, screenshots and drawings in Chrome and in Safari's
 * engine down to the last step that is used. Noise evens out over a tile of 16 by 16 pixels. A wrong or moved picture does
 * not. Browsers keep one colour for every four dots, so letters in a strong colour lose a lot of it and still look right.
 * That is why light counts for more than colour.
 */
const TILE = 16;
const PICTURE = { light: 16, colour: 44, mean: 11, detail: 0.5 };
/** Two pages of print are alike in such large tiles, so letters and lines are compared in smaller ones. */
const SMALL = 4;
/**
 * What stands out this much from its surroundings counts as a letter or a line. Grain does not. At the last steps two pages of
 * the same form that differ in a few digits still pass for each other. `album.ts` finds pictures by all of their bytes, so
 * it cannot mix them up.
 */
const STANDS_OUT = 24;
/** The same for a whole page drawn small. */
const PAGE = { side: 320, light: 13, colour: 40 };
/** Colour from beside a box spreads further into it than before, but never deeper than 16 pixels. Single dots and the box as a whole tell nothing here, so they are not limited. */
const BLACK = { inset: 2, core: 6, pixel: 255, patch: 115, box: 255 };
/** No picture is made coarser than this. */
const FEWEST_DOTS = 70;

/**
 * Compares the file with the same file before that, which has passed every check in `verify.ts`. So nothing here has to look
 * for secrets again: it is enough that nothing changed but how the pictures are packed.
 */
export async function compare(engine: Pdfium, before: Uint8Array, after: Uint8Array, request: Request, onPage: (done: number, of: number) => void = () => {}): Promise<string[]> {
  const structure = await inspect(after, isStrict(request));
  const problems = untidy(after, structure, request.scrub || isStrict(request));
  const { others, pictures } = await changesBetween(before, after);
  const unseen = new Set(pictures.map((both) => both.map(sumOf).join()));
  if (others) problems.push(`${others} things changed that are not pictures.`);
  const [sharp, soft] = [engine.open(bytesSource(before)), engine.open(bytesSource(after))];
  const good = new Set<string>();
  try {
    if (sharp.pageCount !== request.pages.length || soft.pageCount !== request.pages.length) return [...problems, 'Pages were lost.'];
    for (const [i, page] of request.pages.entries()) {
      onPage(i, request.pages.length);
      const complain = (what: string) => problems.push(`Page ${i + 1} ${what}`);
      const [had, has] = [picturesOn(sharp, i), picturesOn(soft, i)];
      if (had.length !== has.length) {
        complain('lost a picture.');
        continue;
      }
      /** Which picture became which. */
      const pairs = has.map(({ bytes }, n) => `${had[n]!.bytes},${bytes}`);
      for (const pair of pairs) unseen.delete(pair);
      const changed = has.flatMap(({ bytes }, n) => (bytes === had[n]!.bytes ? [] : [n]));
      if (!changed.length) continue;
      const unit = structure.units[i] ?? 1;
      if (changed.some((n) => has[n]!.dots / unit < FEWEST_DOTS && has[n]!.dots < had[n]!.dots * 0.99)) complain('has a picture that is too coarse to read.');

      const fresh = changed.filter((n) => !good.has(pairs[n]!));
      const sizes = new Map(fresh.map((n) => [n, tiles(has[n]!.pixels)] as const));
      const [wanted, seen] = [drawn(sharp, i, sizes), drawn(soft, i, sizes)];
      if (fresh.every((n) => isAlike(wanted.get(n), seen.get(n)))) for (const n of fresh) good.add(pairs[n]!);
      else complain('has a picture that does not look like the original.');

      const { width, height } = sharp.size(i);
      // Never with more dots than its pictures have, or a tile would hold only a few of them.
      const scale = Math.min(PAGE.side / Math.max(width, height), Math.min(...changed.map((n) => has[n]!.dots)) / 72);
      const size = [Math.max(TILE, Math.round(width * scale)), Math.max(TILE, Math.round(height * scale))] as const;
      const off = worstTile(sharp.render(i, ...size), soft.render(i, ...size));
      if (off.light > PAGE.light || off.colour > PAGE.colour) complain('does not look like the original.');

      if (!page.marks.length) continue;
      // A page with a black-out is one picture. It is drawn at the size of that picture, because noise is a matter of its own pixels.
      const own = has[0]!.pixels;
      const upright = soft.render(i, own.width, own.height, (360 - page.turn) % 360);
      if (!page.marks.every((mark) => isBlack(upright, mark, BLACK))) complain('has a black-out that is not solid.');
    }
  } finally {
    sharp.close();
    soft.close();
  }
  // A picture in a pattern, a note or a mask is not looked at here, so it may not have changed.
  if (unseen.size) problems.push(`${unseen.size} pictures changed that no page shows by themselves.`);
  return problems;
}

interface Found {
  pixels: Size;
  dots: number;
  /** Stands for the bytes of the picture. */
  bytes: string;
}

/** Every picture on a page, in the order they are drawn. */
function picturesOn(file: PdfDocument, index: number): Found[] {
  const found: Found[] = [];
  file.eachShown(index, (shown) => {
    const { pixels, place } = shown;
    found.push({ pixels, dots: Math.min(pixels.width / place.width, pixels.height / place.height) * 72, bytes: sumOf(shown.raw()) });
  });
  return found;
}

function sumOf(bytes: Uint8Array): string {
  let [a, b] = [1, 0];
  for (const byte of bytes) {
    a = (Math.imul(a, 31) + byte) | 0;
    b = (Math.imul(b, 131) + a) | 0;
  }
  return `${bytes.length} ${a} ${b}`;
}

const tiles = ({ width, height }: Size): Size => ({ width: Math.max(1, Math.round(width / SMALL)), height: Math.max(1, Math.round(height / SMALL)) });

/** Some of the pictures on a page, each at a size of its own. */
function drawn(file: PdfDocument, index: number, sizes: Map<number, Size>): Map<number, Pixels> {
  const found = new Map<number, Pixels>();
  file.eachShown(index, (shown, n) => {
    const size = sizes.get(n);
    const pixels = size && shown.draw(size.width, size.height);
    if (pixels) found.set(n, pixels);
  });
  return found;
}

/** Compares two pictures of which every pixel stands for a small tile. One that could not be drawn is like no other. */
export function isAlike(a: Pixels | undefined, b: Pixels | undefined): boolean {
  if (!a || !b || a.data.length !== b.data.length) return false;
  const off = distance(a, b);
  return off.light <= PICTURE.light && off.colour <= PICTURE.colour && off.mean <= PICTURE.mean && off.detail <= PICTURE.detail;
}

/** `light`, `colour`: the worst large tile. `mean`: over all of them. `detail`: the share of letters and lines that is not where it was. */
export function distance(a: Pixels, b: Pixels): Record<keyof typeof PICTURE, number> {
  const each = TILE / SMALL;
  const off = { light: 0, colour: 0, mean: 0, detail: 0 };
  let [large, there, moved] = [0, 0, 0];
  const lightOf = ({ data }: Pixels, at: number) => data[at]! * 0.299 + data[at + 1]! * 0.587 + data[at + 2]! * 0.114;
  for (let top = 0; top < a.height; top += each) {
    for (let left = 0; left < a.width; left += each) {
      const [one, two] = [[0, 0, 0], [0, 0, 0]] as [number[], number[]];
      const small: number[] = [];
      for (let y = top; y < Math.min(a.height, top + each); y++) for (let x = left; x < Math.min(a.width, left + each); x++) small.push((y * a.width + x) * 4);
      for (const at of small) {
        for (const c of [0, 1, 2]) {
          one[c]! += a.data[at + c]! / small.length;
          two[c]! += b.data[at + c]! / small.length;
        }
      }
      const [red, green, blue] = [0, 1, 2].map((c) => one[c]! - two[c]!) as [number, number, number];
      off.light = Math.max(off.light, Math.abs(red * 0.299 + green * 0.587 + blue * 0.114));
      off.colour = Math.max(off.colour, Math.abs(red), Math.abs(green), Math.abs(blue));
      off.mean += (Math.abs(red) + Math.abs(green) + Math.abs(blue)) / 3;
      large++;
      const around = one[0]! * 0.299 + one[1]! * 0.587 + one[2]! * 0.114;
      for (const at of small) {
        const before = lightOf(a, at);
        if (Math.abs(before - around) < STANDS_OUT) continue;
        there += Math.abs(before - around);
        moved += Math.abs(before - lightOf(b, at));
      }
    }
  }
  off.mean /= large;
  off.detail = there ? moved / there : 0;
  return off;
}

/** How far a tile is off in light and in one colour, where that is worst. Tiles at the right and bottom edge may overlap others. */
export function worstTile(a: Pixels, b: Pixels): { light: number; colour: number } {
  const starts = (length: number) => Array.from({ length: Math.ceil(length / TILE) }, (_, i) => Math.max(0, Math.min(i * TILE, length - TILE)));
  let [light, colour] = [0, 0];
  for (const top of starts(a.height)) {
    for (const left of starts(a.width)) {
      const [red, green, blue] = [0, 1, 2].map((c) => {
        let sum = 0;
        for (let y = top; y < top + TILE; y++) for (let x = left; x < left + TILE; x++) sum += a.data[(y * a.width + x) * 4 + c]! - b.data[(y * a.width + x) * 4 + c]!;
        return sum / TILE ** 2;
      }) as [number, number, number];
      light = Math.max(light, Math.abs(red * 0.299 + green * 0.587 + blue * 0.114));
      colour = Math.max(colour, Math.abs(red), Math.abs(green), Math.abs(blue));
    }
  }
  return { light, colour };
}
