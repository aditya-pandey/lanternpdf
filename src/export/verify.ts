/** Opens a finished file as a stranger would and looks for anything that should not be there. */
import type { Mark } from '../core/recipe.ts';
import { fingerprint, Original } from '../engine/layers.ts';
import { bytesSource, type PdfDocument, type Pdfium, type Pixels, type Size } from '../engine/pdfium.ts';
import { inspect, type Structure } from '../engine/scrub.ts';
import { isStrict, onlyAsPictures, type Request } from './compile.ts';
import { copyFault, worstPatch } from './look.ts';

export interface Report {
  /** Empty means the file is safe to save. */
  problems: string[];
  blackouts: number;
  /** Positions of pages that were saved as pictures without being blacked out. */
  pictures: number[];
}

/** Mean difference allowed in any small patch of a picture of a page, out of 255. A missing letter scores over 100, the noise a JPEG leaves around it far less. */
const PICTURE_LIMIT = 40;
/** The same for how light a patch is as a whole. JPEG noise evens out, a shade that was lost does not. */
const SHADE_LIMIT = 16;
/**
 * How light a black-out may be. A JPEG carries colour from beside a box at most 16 pixels into it, so further in it has to
 * be black. In the rim real photos reached 27 in one pixel, 12 in the mean of a few, and 5 in the mean of the whole box.
 */
const RIM = 17;
const LIGHTEST = { inset: 4, core: 6, pixel: 70, patch: 30, box: 8 };
/** Fewer dots per inch than this only for pages with more pixels than one picture should have. */
const [FEWEST_DOTS, MANY_PIXELS] = [290, 15_000_000];

/**
 * Which columns and rows of pixels a box covers, worked out on its own and not with the arithmetic that painted it.
 * A pixel counts when any part of it lies inside. `less` makes the box that many pixels smaller on every side.
 */
function covers(mark: Mark, { width, height }: Size, less = 0): { columns: number[]; rows: number[] } {
  const inside = (count: number, from: number, length: number) =>
    Array.from({ length: count }, (_, i) => i).filter((i) => i + 1 > from * count + less && i < (from + length) * count - less);
  return { columns: inside(width, mark.x, mark.width), rows: inside(height, mark.y, mark.height) };
}

export async function verify(
  engine: Pdfium,
  bytes: Uint8Array,
  request: Request,
  sources: Map<string, PdfDocument>,
  onPage: (done: number) => void = () => {},
): Promise<Report> {
  const problems: string[] = [];
  const complain = (page: number, what: string) => problems.push(`Page ${page + 1} ${what}`);
  const strict = isStrict(request);
  const scrubbed = request.scrub || strict;

  const structure = await inspect(bytes, strict);
  problems.push(...untidy(bytes, structure, scrubbed));
  if (strict) problems.push(...(await leftovers(structure, request, sources)));

  const { only, units } = await onlyAsPictures(request, sources);
  const pictures: number[] = [];
  const blackouts = request.pages.reduce((sum, p) => sum + p.marks.length, 0);
  const file = engine.open(bytesSource(bytes));
  try {
    if (file.pageCount !== request.pages.length) {
      problems.push(`Expected ${request.pages.length} pages, found ${file.pageCount}.`);
      return { problems, blackouts, pictures };
    }
    for (const [i, page] of request.pages.entries()) {
      onPage(i);
      const source = sources.get(page.source)!;
      const from = source.size(page.index);
      const to = file.size(i);
      const sideways = page.turn % 180 !== 0;
      if (Math.abs(to.width - (sideways ? from.height : from.width)) > 1 || Math.abs(to.height - (sideways ? from.width : from.height)) > 1) {
        complain(i, 'changed size.');
        continue;
      }
      if (structure.units[i] !== units[i]) complain(i, 'changed its scale.');
      const picture = structure.pictures[i]!;
      if (only.has(i) || (picture && !isBare(source, page.index))) {
        const { objects, images, annotations } = file.inventory(i);
        if (objects !== 1 || images !== 1) complain(i, 'holds more than its picture.');
        if (annotations || !picture) complain(i, 'still carries hidden parts.');
        if (file.text(i).trim()) complain(i, 'still has text behind its picture.');
        // Drawn at the size of the picture, so that thin lines are as strong in both.
        const { width, height } = picture ?? { width: 320, height: Math.round((320 * from.height) / from.width) };
        const dots = (width * 72) / (from.width * (units[i] ?? 1));
        if (picture && dots < FEWEST_DOTS && width * height < MANY_PIXELS) complain(i, 'is a picture that is too coarse.');
        const seen = file.render(i, width, height, (360 - page.turn) % 360);
        const wanted = source.render(page.index, width, height);
        const dots32 = new Uint32Array(wanted.data.buffer);
        for (const { columns, rows } of page.marks.map((mark) => covers(mark, seen))) {
          for (const y of rows) for (const x of columns) dots32[y * width + x] = 0xff000000;
        }
        // Three pixels in from the edge, because scaling and JPEG blend the edge with its surroundings.
        if (!page.marks.every((mark) => isBlack(seen, mark))) complain(i, 'has a black-out that is not solid.');
        // On a small page the picture may sit half a pixel off.
        if (worstPatch(wanted, seen, [], 1) > PICTURE_LIMIT || worstShade(wanted, seen) > SHADE_LIMIT) complain(i, 'does not look like the original.');
        if (!page.marks.length) pictures.push(i);
        continue;
      }
      const fault = copyFault(source, page.index, page.turn, file, i, scrubbed);
      if (fault) complain(i, fault);
      if (strict && file.hidesOutside(i)) complain(i, 'holds something outside its edges.');
    }
  } finally {
    file.close();
  }
  return { problems, blackouts, pictures };
}

/** Anything in a file that belongs to no page. */
export function untidy(bytes: Uint8Array, structure: Structure, scrubbed: boolean): string[] {
  const problems: string[] = [];
  if (countOf(bytes, 'startxref') !== 1) problems.push('The file still holds an earlier version of itself.');
  if (structure.orphans) problems.push(`${structure.orphans} unused objects were left in the file.`);
  if (structure.catalog.some((k) => k !== 'Type' && k !== 'Pages')) problems.push('The file carries extra document data.');
  if (structure.info) problems.push('The file still has a title or author record.');
  if (structure.layers) problems.push('A layer in it could still be switched off.');
  if (scrubbed && structure.privateKeys.length) problems.push(`Hidden data is still there: ${structure.privateKeys.join(', ')}.`);
  if (structure.spare.length) problems.push('Something is listed in the file but never shown.');
  return problems;
}

function countOf(bytes: Uint8Array, word: string): number {
  const first = word.charCodeAt(0);
  let count = 0;
  for (let at = bytes.indexOf(first); at >= 0; at = bytes.indexOf(first, at + 1)) {
    let i = 1;
    while (i < word.length && bytes[at + i] === word.charCodeAt(i)) i++;
    if (i === word.length) count++;
  }
  return count;
}

/** A scan, for one: a page that was a picture and nothing else to begin with. */
function isBare(source: PdfDocument, index: number): boolean {
  const { objects, images, annotations } = source.inventory(index);
  return objects === 1 && images === 1 && !annotations;
}

export function isBlack(seen: Pixels, mark: Mark, lightest = LIGHTEST): boolean {
  const { data, width } = seen;
  const { columns, rows } = covers(mark, seen, lightest.inset);
  const core = covers(mark, seen, RIM);
  const [inColumns, inRows] = [new Set(core.columns), new Set(core.rows)];
  const size = 4;
  let whole = 0;
  for (let top = 0; top < rows.length; top += size) {
    for (let left = 0; left < columns.length; left += size) {
      let [sum, count] = [0, 0];
      for (const y of rows.slice(top, top + size)) {
        for (const x of columns.slice(left, left + size)) {
          const at = (y * width + x) * 4;
          const light = Math.max(data[at]!, data[at + 1]!, data[at + 2]!);
          if (light > lightest.pixel || (light > lightest.core && inColumns.has(x) && inRows.has(y))) return false;
          sum += light;
          count++;
        }
      }
      if (sum / count > lightest.patch) return false;
      whole += sum;
    }
  }
  return whole <= lightest.box * columns.length * rows.length;
}

/** How much lighter or darker a patch became as a whole. */
export function worstShade(a: Pixels, b: Pixels): number {
  const size = 16;
  let worst = 0;
  for (let top = 0; top + size <= a.height; top += size) {
    for (let left = 0; left + size <= a.width; left += size) {
      let sum = 0;
      for (let y = top; y < top + size; y++) {
        for (let at = (y * a.width + left) * 4, end = at + size * 4; at < end; at += 4) {
          sum += a.data[at]! + a.data[at + 1]! + a.data[at + 2]! - b.data[at]! - b.data[at + 1]! - b.data[at + 2]!;
        }
      }
      worst = Math.max(worst, Math.abs(sum) / (size * size * 3));
    }
  }
  return worst;
}

/** Looks through the whole file for anything that was under a box: the content and pictures there, and letters only used there. */
async function leftovers({ prints, letters }: Structure, { pages, elsewhere = [] }: Request, sources: Map<string, PdfDocument>): Promise<string[]> {
  const found: string[] = [];
  const everywhere = [...pages, ...elsewhere];
  const shown = new Map<string, Set<string>>();
  const covered = new Map<string, Set<string>>();
  for (const id of new Set(everywhere.filter((p) => p.marks.length).map((p) => p.source))) {
    const file = sources.get(id)!;
    const here = everywhere.filter((p) => p.source === id);
    const original = await Original.read(file, [...new Set(here.map((p) => p.index))]);
    for (const { index, marks } of here) {
      const areas = marks.map((mark) => file.areaOf(index, mark));
      if (marks.length && original.under(index, areas).some(({ stream }) => prints.has(fingerprint(stream.dict.context, stream)))) found.push('Something from under a black-out is still in the file.');
      for (const { char, font, under } of file.letters(index, areas)) {
        const into = under ? covered : shown;
        if (!into.has(font)) into.set(font, new Set());
        into.get(font)!.add(char);
      }
    }
  }
  for (const [font, chars] of covered) {
    if ([...chars].some((char) => /[\p{L}\p{N}\p{S}]/u.test(char) && !shown.get(font)?.has(char) && letters.get(font)?.has(char))) found.push('A font still lists letters that were blacked out.');
  }
  return [...new Set(found)];
}
