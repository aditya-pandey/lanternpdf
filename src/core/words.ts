/** Says what is on the table in plain words. */
import { inRuns } from './pick.ts';
import { files, isBlackedOut, letter, numberOf, willScrub, type Facts, type PageItem, type Source, type Table } from './recipe.ts';

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Always rounded up, so a file is never said to be smaller than it is. */
export function size(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes <= 999_000) return `${Math.ceil(bytes / 1000)} KB`;
  return `${bytes < 100_000_000 ? Math.ceil(bytes / 10_000) / 100 : Math.ceil(bytes / 1_000_000)} MB`;
}

export type Unit = 'KB' | 'MB';
const BYTES: Record<Unit, number> = { KB: 1000, MB: 1_000_000 };
const SMALLEST = 10_000;

/** A size the way people write it. */
export function inUnits(bytes: number): { number: string; unit: Unit } {
  const unit = bytes < 1_000_000 ? 'KB' : 'MB';
  return { number: String(Math.round((bytes / BYTES[unit]) * 100) / 100), unit };
}
export const limitName = (bytes: number): string => Object.values(inUnits(bytes)).join(' ');

/**
 * Reads a size someone typed, with a point or a comma, and with a unit of its own if they wrote one. It is rounded down to
 * what `size` can say, so a file that fits is never called larger than the limit.
 */
export function readSize(text: string, unit: Unit): number | null {
  const [, digits, own] = /^([\d.,]+)([km]b?)?$/i.exec(text.replace(/\s/g, '')) ?? [];
  if (!digits) return null;
  const by = own ? (/^k/i.test(own) ? 'KB' : 'MB') : unit;
  // Nobody writes thousandths of a kilobyte, so there 1,500 means fifteen hundred.
  const plain = (by === 'KB' ? digits.replace(/[.,](?=\d{3}(?:\D|$))/g, '') : digits).replace(',', '.');
  const exact = Number(plain) * BYTES[by];
  const step = exact < 1_000_000 ? 1000 : exact < 100_000_000 ? 10_000 : 1_000_000;
  const bytes = Math.floor(exact / step + 1e-6) * step;
  return bytes >= SMALLEST && bytes < 1e12 ? bytes : null;
}

export interface Line {
  text: string;
  /** Pages this line is about, so pressing it can lift them. */
  pages: string[];
}

export function changes(table: Table): Line[] {
  const pages = table.items.filter((i): i is PageItem => i.kind === 'page');
  const lines: Line[] = [];
  const say = (text: string, about: PageItem[] = []) => lines.push({ text, pages: about.map((p) => p.id) });

  const turned = pages.filter((p) => p.turn !== 0);
  if (turned.length) say(`${count(turned.length, 'page')} turned`, turned);
  const black = pages.filter((p) => p.marks.length);
  if (black.length) say(`${count(black.length, 'page')} blacked out`, black);

  const seen = new Set<string>();
  const copies = pages.filter((p) => {
    const key = `${p.source} ${p.index}`;
    return seen.size === seen.add(key).size;
  });
  if (copies.length) say(`${count(copies.length, 'page')} copied`, copies);
  const left = table.sources.reduce((sum, s) => sum + s.pages.length, 0) - seen.size;
  if (left) say(`${count(left, 'page')} left out`);

  const from = new Map(table.sources.map((s) => [s.id, s]));
  const moved = pages.some((p, i) => {
    const before = pages[i - 1];
    if (!before) return false;
    const [a, b] = [from.get(before.source)!, from.get(p.source)!];
    return b.place < a.place || (a.place === b.place && numberOf(b, p.index) < numberOf(a, before.index));
  });
  if (moved) say('Pages rearranged');
  const outputs = files(table).length;
  if (outputs > 1) say(`Cut into ${outputs} files`);
  return lines;
}

/** What lies on the table, with the pages of each. Pages that were scanned one after another are one file to people. */
export function filesOn(table: Table): { place: number; name: string; pages: string[] }[] {
  const found = new Map<number, { place: number; name: string; pages: string[] }>();
  for (const { place, name } of table.sources) if (!found.has(place)) found.set(place, { place, name, pages: [] });
  const place = new Map(table.sources.map((s) => [s.id, s.place]));
  for (const item of table.items) if (item.kind === 'page') found.get(place.get(item.source)!)!.pages.push(item.id);
  return [...found.values()];
}

/** The export, said as one sentence. */
export function sentence(table: Table): string {
  const outputs = files(table).length;
  const parts = [outputs === 1 ? 'One PDF' : `${outputs} PDFs`, count(table.items.filter((i) => i.kind === 'page').length, 'page')];
  if (table.job.limit) parts.push(`${outputs > 1 ? 'each ' : ''}under ${limitName(table.job.limit)}`);
  if (willScrub(table)) parts.push('no metadata');
  return `${parts.join(', ')}.`;
}

/** Pages that become pictures, because the author hid a layer on them. */
function asPictures(table: Table, source: Source): string[] {
  const { id, facts } = source;
  const used = new Set(table.items.flatMap((i) => (i.kind === 'page' && i.source === id ? [i.index] : [])));
  const pages = (facts.pictures ?? []).filter((index) => used.has(index));
  if (!pages.length) return [];
  const why = 'because of a hidden layer, so';
  return [pages.length === 1 ? `page ${numberOf(source, pages[0]!)} is saved as a picture ${why} its text cannot be selected.` : `${pages.length} pages are saved as pictures ${why} their text cannot be selected.`];
}

/** Pages the export had to turn into pictures for a reason that only shows while it is built. `pages` are those of one file. */
export function alsoPictures(table: Table, pages: { source: string; index: number }[]): string {
  const known = new Map(table.sources.map((s) => [s.id, new Set(s.facts.pictures ?? [])]));
  const extra = pages.filter((page) => !known.get(page.source)?.has(page.index));
  if (!extra.length) return '';
  const [first] = extra;
  const source = table.sources.find((s) => s.id === first!.source)!;
  return extra.length === 1
    ? `Page ${letter(source.place)} ${numberOf(source, first!.index)} was saved as a picture too, to be safe. Its text cannot be selected.`
    : `${extra.length} more pages were saved as pictures too, to be safe. Their text cannot be selected.`;
}

/** Black-outs belong to one page on the table. A copy of that page still shows everything. */
function openCopies(table: Table, source: Source): string[] {
  const pages = table.items.filter((i): i is PageItem => i.kind === 'page' && i.source === source.id);
  const black = new Set(pages.filter((p) => p.marks.length).map((p) => p.index));
  const boxes = ({ marks }: PageItem) => marks.map(({ x, y, width, height }) => [x, y, width, height].join()).sort().join(' ');
  return [...black].flatMap((index) => {
    const copies = pages.filter((p) => p.index === index);
    const many = `page ${numberOf(source, index)} is there more than once, and`;
    if (copies.some((p) => !p.marks.length)) return [`${many} not every copy is blacked out.`];
    return new Set(copies.map(boxes)).size > 1 ? [`${many} its copies are blacked out in different places.`] : [];
  });
}

/** What a new file cannot carry over, the weightiest first: when it applies, and how to say it of one file and of several. */
const LEFT: [(facts: Facts, pages: PageItem[]) => boolean, string, string][] = [
  [({ adobeOnly }) => !!adobeOnly, "only Adobe's programs can show this form. What you see here is all that will be saved.", "only Adobe's programs can show these forms. What you see here is all that will be saved."],
  [({ signatures }) => signatures, 'its digital signature will not survive. Where it has to count, send the original file.', 'their digital signatures will not survive. Where they have to count, send the original files.'],
  [
    ({ adobeOnly, formFields, fields }, pages) => !adobeOnly && formFields && (!fields || pages.some((p) => fields.includes(p.index))),
    'its form fields become part of the page, so they can no longer be filled in.',
    'their form fields become part of the page, so they can no longer be filled in.',
  ],
  [({ attachments }) => attachments, 'its attached files are left behind.', 'their attached files are left behind.'],
  [({ bookmarks }) => bookmarks, 'its bookmarks are left behind.', 'their bookmarks are left behind.'],
];

/** What the export cannot carry over, said before it happens. The same about several files is said once. */
export function losses(table: Table): Line[] {
  const pagesOf = new Map<string, PageItem[]>();
  for (const item of table.items) {
    if (item.kind !== 'page') continue;
    const pages = pagesOf.get(item.source);
    if (pages) pages.push(item);
    else pagesOf.set(item.source, [item]);
  }
  const used = table.sources.filter((s) => pagesOf.has(s.id));
  const lines = isBlackedOut(table) ? ['Blacked-out pages are saved as pictures, so their text cannot be selected. So are other pages that would give something away.'] : [];
  for (const source of used) lines.push(...[...openCopies(table, source), ...asPictures(table, source)].map((text) => `${source.name}: ${text}`));
  return [
    ...lines.map((text) => ({ text, pages: [] })),
    ...LEFT.flatMap(([applies, one, several]) => {
      const about = used.filter((s) => applies(s.facts, pagesOf.get(s.id)!));
      if (!about.length) return [];
      // Two names fit in a sentence. For more, pressing the line lifts their pages.
      const many = about.length > 2;
      const who = many ? count(about.length, 'file') : about.map((s) => s.name).join(' and ');
      return [{ text: `${who}: ${about.length > 1 ? several : one}`, pages: many ? about.flatMap((s) => pagesOf.get(s.id)!.map((p) => p.id)) : [] }];
    }),
  ];
}

/** Disks allow 255 bytes for a name. This leaves room for what is added to it. */
function shorten(name: string): string {
  const letters = [...name];
  while (new TextEncoder().encode(letters.join('')).length > 200) letters.pop();
  return letters.join('').trim();
}

export function fileNames(table: Table): string[] {
  const outputs = files(table);
  const from = new Map(table.sources.map((s) => [s.id, s]));
  const first = from.get(outputs[0]?.[0]?.source ?? '');
  const base = shorten(first?.name.replace(/\.[^.]+$/, '') ?? '') || 'Untitled';
  const several = new Set(outputs.flat().map((p) => from.get(p.source)!.place)).size;
  // Any other file has an original somewhere, and the new one must not look like it.
  const apart = isBlackedOut(table) ? ' blacked out' : first?.first ? '' : ' edited';
  const whole = several > 1 ? `${base} and ${several - 1} more` : `${base}${apart}`;
  return outputs.length === 1 ? [`${whole}.pdf`] : outputs.map((_, i) => `${whole} ${String(i + 1).padStart(String(outputs.length).length, '0')}.pdf`);
}

/** For a new PDF of some pages: it says which, as long as that is short. `table` holds only those. */
export function partName(table: Table): string {
  const pages = table.items.filter((i): i is PageItem => i.kind === 'page');
  const from = new Map(table.sources.map((s) => [s.id, s]));
  if (new Set(pages.map((p) => from.get(p.source)!.place)).size > 1) return fileNames(table)[0]!;
  const which = inRuns(pages.map(({ source, index }) => numberOf(from.get(source)!, index)));
  const black = isBlackedOut(table) ? ' blacked out' : '';
  return fileNames(table)[0]!.replace(/(?: edited| blacked out)?\.pdf$/, ` ${which.length > 30 ? count(pages.length, 'page') : `page${pages.length > 1 ? 's' : ''} ${which}`}${black}.pdf`);
}

/** How a finished file came out next to the size it was meant to have. */
export interface Sized {
  size: number;
  pages: number;
  fits: boolean;
  /** Pictures that were packed again. */
  softened: number;
  /** Dots per inch of the coarsest one that was made coarser. */
  dots: number | null;
  /** The softest one looks like a good scan with this many dots per inch. */
  like: number;
}

/** What a number of dots per inch looks like. */
function looks(dots: number): string {
  if (dots >= 225) return 'hard to tell from the original';
  if (dots >= 173) return 'sharp enough to print';
  if (dots >= 133) return 'fine on screen, a little soft in print';
  if (dots >= 105) return 'readable on screen, but small print is soft';
  return 'small print is hard to read, so check the numbers before you send it';
}

/** What reaching a size did to the pictures, or why it could not be reached. */
export function sizeNote(files: Sized[], limit: number | null): string[] {
  if (!limit) return [];
  const missed = files.flatMap((f, i) => (f.fits ? [] : [{ ...f, name: String(i + 1) }]));
  const softened = files.filter((f) => f.softened);
  const coarser = softened.flatMap((f) => f.dots ?? []);
  const down = coarser.length ? `, down to ${Math.min(...coarser)} dots per inch` : '';
  const pictures = count(softened.reduce((sum, f) => sum + f.softened, 0), 'picture');
  const packed = softened.length ? [`${pictures} packed harder${down}: ${looks(Math.min(...softened.map((f) => f.like)))}.`] : [];
  if (!missed.length) {
    const under = `${files.length > 1 ? 'Each is under' : 'Under'} ${limitName(limit)}`;
    return [packed.length ? `${under}. ${packed[0]}` : `${under}, without touching a picture.`];
  }
  const names = new Intl.ListFormat('en').format(missed.map((f) => f.name));
  const which = files.length > 1 ? `${missed.length > 1 ? 'Files' : 'File'} ${names} of ${files.length} could` : 'Could';
  const smallest = missed.length > 1 ? 'Any smaller, and the pictures could not be read.' : `${size(missed[0]!.size)} is the smallest that can still be read.`;
  const why = missed.some((f) => f.softened) ? smallest : `Only pictures can be made smaller, and ${missed.length > 1 ? 'these files have' : 'this file has'} none that can.`;
  const help = missed.some((f) => f.pages > 1) ? 'Cut the pages into more files, leave some out, or allow a larger size.' : 'Allow a larger size.';
  return [`${which} not get under ${limitName(limit)}.`, why, ...packed, help];
}
