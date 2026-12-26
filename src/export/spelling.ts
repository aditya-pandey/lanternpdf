/**
 * A font can give away covered words. Programs put in only the letters a document uses, and many number them in the order
 * they first appear, so the list inside the font reads like the text itself. A page that keeps such a font would pass it on.
 */
import type { Area, Original } from '../engine/layers.ts';
import type { Letter, PdfDocument } from '../engine/pdfium.ts';
import type { Placed } from './compile.ts';

type Where = Pick<Placed, 'source' | 'index' | 'marks'>;

/** Spaces, brackets, quotes and dashes. They are everywhere, and tell nothing about the words between them. */
const SAYS_NOTHING = /^[\s\p{Ps}\p{Pe}\p{Pi}\p{Pf}\p{Pd}.,:;"'!?]$/u;

/**
 * True when the numbers rise as the letters appear. They are never in perfect order, because pages may be missing here and
 * columns are read in another order. By chance alone, about half of all pairs rise.
 */
function followsText(numbers: number[]): boolean {
  let rising = 0;
  let pairs = 0;
  for (let i = 0; i < numbers.length; i++) for (let j = i + 1; j < numbers.length; j++, pairs++) if (numbers[j]! > numbers[i]!) rising++;
  return pairs > 0 && rising / pairs > (numbers.length < 12 ? 0.5 : 0.65);
}

/** The positions of pages with a font that tells something about the letters under a box. */
export function tellingPages(
  pages: Where[],
  elsewhere: Where[],
  original: (source: string) => Original | undefined,
  sources: Map<string, PdfDocument>,
): number[] {
  const all = [...pages, ...elsewhere];
  const size = (page: Where) => sources.get(page.source)!.original?.size;
  // The same file may have been added twice. Then both copies hold the same fonts.
  const concerned = new Set(all.filter((page) => page.marks.length).map(size));
  const files = [...sources.keys()];
  const read = new Map<Where, Letter[]>();
  for (const page of all) {
    if (!concerned.has(size(page))) continue;
    const file = sources.get(page.source)!;
    read.set(page, file.letters(page.index, page.marks.map((mark): Area => file.areaOf(page.index, mark))));
  }

  const shown = new Map<string, Set<string>>();
  const covered = new Map<string, Set<string>>();
  /** The letters of each font in the order they first appear, and the fonts where one of them does so under a box. */
  const order = new Map<string, Set<string>>();
  const coveredFirst = new Set<string>();
  const add = (to: Map<string, Set<string>>, { font, char }: Letter) => to.set(font, (to.get(font) ?? new Set()).add(char));
  for (const [, letters] of [...read].sort(([a], [b]) => a.index - b.index || files.indexOf(a.source) - files.indexOf(b.source))) {
    for (const letter of letters) {
      if (SAYS_NOTHING.test(letter.char)) continue;
      add(order, letter);
      if (!letter.under) add(shown, letter);
      else {
        add(covered, letter);
        if (!shown.get(letter.font)?.has(letter.char)) coveredFirst.add(letter.font);
      }
    }
  }
  /** Fonts with a letter that no page in the finished file shows. A letter the font cannot name may be any. */
  const only = new Set([...covered].filter(([font, letters]) => [...letters].some((l) => !l || !shown.get(font)?.has(l))).map(([font]) => font));

  const found: number[] = [];
  for (const [position, page] of pages.entries()) {
    const letters = read.get(page);
    if (page.marks.length || !letters) continue;
    const fonts = new Set(letters.map((l) => l.font).filter((font) => only.has(font) || coveredFirst.has(font)));
    if (!fonts.size) continue;
    const telling = original(page.source)!.fonts(page.index);
    const spells = (font: string) => {
      const numbers = telling.get(font);
      return numbers === null || (coveredFirst.has(font) && followsText([...(order.get(font) ?? [])].flatMap((letter) => numbers?.get(letter) ?? [])));
    };
    if ([...fonts].some((font) => telling.has(font) && (only.has(font) || spells(font)))) found.push(position);
  }
  return found;
}
