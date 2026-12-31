import { describe, expect, it } from 'vitest';
import { apply, emptyTable, partOf, type Op, type PageItem, type Scan, type Source } from '../src/core/recipe.ts';
import { alsoPictures, changes, fileNames, filesOn, inUnits, limitName, losses, partName, readSize, sentence, size, sizeNote, type Sized } from '../src/core/words.ts';

const source: Source = {
  id: 'a', place: 0, name: 'Lease.pdf', bytes: 1, pages: [{ width: 1, height: 1 }, { width: 1, height: 1 }],
  facts: { formFields: false, bookmarks: false, signatures: false, attachments: false },
};
const page = (index: number): PageItem => ({ kind: 'page', id: `p${index}`, source: 'a', index, turn: 0, marks: [] });
const add: Op = { do: 'add', sources: [source], pages: [page(0), page(1)], before: null };
const mark = (on: string): Op => ({ do: 'mark', page: on, mark: { id: `m${on}`, x: 0, y: 0, width: 0.5, height: 0.5 } });
const copy: Op = { do: 'copy', ids: ['p0'], as: ['c0'], before: null };
const run = (...ops: Op[]) => ops.reduce(apply, emptyTable);
const said = (table: ReturnType<typeof run>) => losses(table).map((line) => line.text);
const picture = 'Blacked-out pages are saved as pictures, so their text cannot be selected. So are other pages that would give something away.';

describe('what is said about black-outs', () => {
  it('says nothing when nothing is blacked out', () => {
    expect(said(run(add))).toEqual([]);
    expect(said(run(add, mark('p0'), { do: 'unmark', page: 'p0', mark: 'mp0' }))).toEqual([]);
  });
  it('says that the page becomes a picture', () => {
    const table = run(add, mark('p0'));
    expect(said(table)).toEqual([picture]);
    expect(changes(table)).toEqual([{ text: '1 page blacked out', pages: ['p0'] }]);
    expect(fileNames(table)).toEqual(['Lease blacked out.pdf']);
  });
  it('warns when another copy of the page still shows everything', () => {
    const open = 'Lease.pdf: page 1 is there more than once, and not every copy is blacked out.';
    expect(said(run(add, copy, mark('p0')))).toEqual([picture, open]);
    expect(said(run(add, copy, mark('p0'), mark('c0')))).toEqual([picture]);
    expect(said(run(add, copy, mark('p0'), { do: 'remove', ids: ['c0'] }))).toEqual([picture]);
  });
  it('warns when copies of a page are blacked out in different places, because together they show it all', () => {
    const other: Op = { do: 'mark', page: 'c0', mark: { id: 'mc0', x: 0.5, y: 0, width: 0.5, height: 0.5 } };
    expect(said(run(add, copy, mark('p0'), other))).toEqual([picture, 'Lease.pdf: page 1 is there more than once, and its copies are blacked out in different places.']);
  });
  it('says afterwards which other pages became pictures', () => {
    const table = run(add);
    expect(alsoPictures(table, [])).toBe('');
    expect(alsoPictures(table, [{ source: 'a', index: 1 }])).toBe('Page A 2 was saved as a picture too, to be safe. Its text cannot be selected.');
    expect(alsoPictures(table, [{ source: 'a', index: 0 }, { source: 'a', index: 1 }])).toMatch(/^2 more pages were/);
    // Hidden layers were already mentioned before the export.
    const layered = { ...table, sources: [{ ...source, facts: { ...source.facts, pictures: [1] } }] };
    expect(alsoPictures(layered, [{ source: 'a', index: 1 }])).toBe('');
  });
  it('gives a copy made afterwards the same boxes', () => {
    expect(said(run(add, mark('p0'), copy))).toEqual([picture]);
    expect(changes(run(add, mark('p0'), copy))[0]).toEqual({ text: '2 pages blacked out', pages: ['p0', 'c0'] });
  });
});

describe('what is said about things a new file cannot carry', () => {
  type Facts = Partial<Source['facts']>;
  const names = ['Contract.pdf', 'Offer.pdf', 'Deed.pdf'];
  /** One file of two pages for each. */
  const table = (...files: Facts[]) =>
    run({
      do: 'add', before: null,
      sources: files.map((facts, i) => ({ ...source, id: `s${i}`, place: i, name: names[i]!, facts: { ...source.facts, ...facts } })),
      pages: files.flatMap((_, i) => [0, 1].map((index): PageItem => ({ ...page(index), id: `s${i}p${index}`, source: `s${i}` }))),
    });
  const leave = (from: ReturnType<typeof table>, ...ids: string[]) => apply(from, { do: 'remove', ids });

  it('says it in full, the weightiest first', () => {
    expect(said(table({ signatures: true, formFields: true, fields: [1], attachments: true, bookmarks: true }))).toEqual([
      'Contract.pdf: its digital signature will not survive. Where it has to count, send the original file.',
      'Contract.pdf: its form fields become part of the page, so they can no longer be filled in.',
      'Contract.pdf: its attached files are left behind.',
      'Contract.pdf: its bookmarks are left behind.',
    ]);
  });
  it('says when only a stand-in for the form can be seen', () => {
    expect(said(table({ adobeOnly: true }))).toEqual(["Contract.pdf: only Adobe's programs can show this form. What you see here is all that will be saved."]);
  });
  it('says one thing about many files once, and leads to their pages', () => {
    const signed = { signatures: true };
    expect(losses(table(signed, signed, {}))).toEqual([{ text: 'Contract.pdf and Offer.pdf: their digital signatures will not survive. Where they have to count, send the original files.', pages: [] }]);
    expect(losses(table(signed, signed, signed))).toEqual([{ text: '3 files: their digital signatures will not survive. Where they have to count, send the original files.', pages: ['s0p0', 's0p1', 's1p0', 's1p1', 's2p0', 's2p1'] }]);
  });
  it('is quiet about what the export does not touch', () => {
    const form = { formFields: true, fields: [1] };
    expect(said(leave(table(form), 's0p0'))).toHaveLength(1);
    expect(said(leave(table(form), 's0p1'))).toEqual([]);
    expect(said(leave(table({ signatures: true, bookmarks: true }), 's0p0', 's0p1'))).toEqual([]);
  });
  it('speaks up when it is not known which pages have fields', () => {
    expect(said(leave(table({ formFields: true }), 's0p1'))).toHaveLength(1);
  });
});

describe('sizes', () => {
  it('are never said to be smaller than they are', () => {
    expect([999, 1000, 1001, 199_999, 200_000, 200_001, 999_000, 999_001, 1_000_000, 1_969_001, 2_000_000, 2_000_001, 45_678_000, 312_000_001].map(size)).toEqual(
      ['999 bytes', '1 KB', '2 KB', '200 KB', '200 KB', '201 KB', '999 KB', '1 MB', '1 MB', '1.97 MB', '2 MB', '2.01 MB', '45.68 MB', '313 MB']);
  });
  it('are read the way people write them', () => {
    const read = (text: string, unit: 'KB' | 'MB' = 'KB') => readSize(text, unit);
    expect(['500', ' 500 ', '500 KB', '500kb', '1,500', '1.500', '1 500', '1.5 MB', '1,5mb', '2m'].map((text) => read(text))).toEqual(
      [500_000, 500_000, 500_000, 500_000, 1_500_000, 1_500_000, 1_500_000, 1_500_000, 1_500_000, 2_000_000]);
    expect(['1.5', '1,5', '0.25', '2', '300 KB', '1.239'].map((text) => read(text, 'MB'))).toEqual([1_500_000, 1_500_000, 250_000, 2_000_000, 300_000, 1_230_000]);
    for (const text of ['', 'abc', '-5', '0', '9', '1.2.3', '1e3', '5 GB', 'KB', '.', '99999999999']) expect(read(text), text).toBeNull();
  });
  it('come back the way they were typed', () => {
    for (const bytes of [10_000, 200_000, 999_000, 1_000_000, 1_250_000, 2_000_000, 15_500_000]) {
      const { number, unit } = inUnits(bytes);
      expect(readSize(number, unit)).toBe(bytes);
    }
    // A file under the limit is never called larger than it, so a size is rounded down to what can be said.
    for (const typed of ['1024', '2048', '1234', '99999', '150250']) {
      const limit = readSize(typed, 'KB')!;
      expect(limit).toBeLessThanOrEqual(Number(typed) * 1000);
      expect(limit).toBeGreaterThan(Number(typed) * 1000 * 0.99);
      expect(size(limit)).toBe(limitName(limit));
    }
    expect([200_000, 2_000_000, 1_250_000].map(limitName)).toEqual(['200 KB', '2 MB', '1.25 MB']);
  });
  it('are part of the sentence about the export', () => {
    const limit = (bytes: number | null): Op => ({ do: 'job', job: { limit: bytes } });
    expect(sentence(run(add, limit(200_000)))).toBe('One PDF, 2 pages, under 200 KB, no metadata.');
    expect(sentence(run(add, limit(2_000_000), { do: 'cut', id: 'x', before: 'p1' }))).toBe('2 PDFs, 2 pages, each under 2 MB, no metadata.');
    expect(sentence(run(add, limit(200_000), limit(null)))).toBe('One PDF, 2 pages, no metadata.');
  });
});

describe('what is said about reaching a size', () => {
  const file = (more: Partial<Sized> = {}): Sized => ({ size: 150_000, pages: 2, fits: true, dots: null, like: 300, softened: 0, ...more });
  it('says nothing when any size will do', () => expect(sizeNote([file()], null)).toEqual([]));
  it('says when nothing had to change', () => {
    expect(sizeNote([file()], 200_000)).toEqual(['Under 200 KB, without touching a picture.']);
    expect(sizeNote([file(), file()], 200_000)).toEqual(['Each is under 200 KB, without touching a picture.']);
  });
  it('says how many pictures changed, and what the softest looks like', () => {
    expect(sizeNote([file({ softened: 2, dots: 210, like: 208 }), file({ softened: 1, dots: 140, like: 140 }), file()], 200_000)).toEqual(['Each is under 200 KB. 3 pictures packed harder, down to 140 dots per inch: fine on screen, a little soft in print.']);
    expect(sizeNote([file({ softened: 1 })], 200_000)).toEqual(['Under 200 KB. 1 picture packed harder: hard to tell from the original.']);
    // A coarse scan can keep all of its dots and still lose a lot.
    expect(sizeNote([file({ softened: 1, like: 88 })], 200_000)[0]).toContain('check the numbers before you send it');
  });
  it('says why a size was out of reach, and what helps', () => {
    const missed = file({ fits: false, softened: 3, dots: 80, like: 80 });
    expect(sizeNote([missed], 100_000)).toEqual(['Could not get under 100 KB.', '150 KB is the smallest that can still be read.', '3 pictures packed harder, down to 80 dots per inch: small print is hard to read, so check the numbers before you send it.', 'Cut the pages into more files, leave some out, or allow a larger size.']);
    // One page cannot be cut.
    expect(sizeNote([{ ...missed, pages: 1 }], 100_000).at(-1)).toBe('Allow a larger size.');
    expect(sizeNote([file(), file({ fits: false })], 200_000).slice(0, 2)).toEqual(['File 2 of 2 could not get under 200 KB.', 'Only pictures can be made smaller, and this file has none that can.']);
    // The file that did fit was packed down as far as that, and it has to be said although another one missed.
    expect(sizeNote([file({ softened: 1, dots: 80, like: 80 }), file({ fits: false })], 70_000)[2]).toMatch(/^1 picture packed harder, down to 80 dots per inch: small print is hard to read/);
    expect(sizeNote([missed, file(), missed, missed], 200_000).slice(0, 2)).toEqual(['Files 1, 3, and 4 of 4 could not get under 200 KB.', 'Any smaller, and the pictures could not be read.']);
  });
});

describe('scans', () => {
  const facts = { formFields: false, bookmarks: false, signatures: false, attachments: false };
  const corners: Scan['corners'] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const scan = (first: number, place = 1): Op => ({
    do: 'add', before: null, pages: [{ kind: 'page', id: `q${place}${first}`, source: `v${place}${first}`, index: 0, turn: 0, marks: [] }],
    sources: [{ id: `v${place}${first}`, place, name: place === 1 ? 'Scan 2026-12-26' : 'Letter.jpg', bytes: 1, ...(place === 1 && { first }), pages: [{ width: 1, height: 1 }], facts, scan: { photo: `f${first}`, corners, look: 'colour' } }],
  });

  it('of one sitting count as one file, which has no original to be told apart from', () => {
    const table = run(scan(1), scan(2), scan(3));
    expect(fileNames(table)).toEqual(['Scan 2026-12-26.pdf']);
    expect(changes(table)).toEqual([]);
    expect(filesOn(table)).toEqual([{ place: 1, name: 'Scan 2026-12-26', pages: ['q11', 'q12', 'q13'] }]);
  });
  it('are named like the rest when they are mixed, blacked out, or began as a photo', () => {
    expect(fileNames(run(scan(1), scan(2), mark('q11')))).toEqual(['Scan 2026-12-26 blacked out.pdf']);
    expect(fileNames(run(add, scan(1), scan(2)))).toEqual(['Lease and 1 more.pdf']);
    expect(fileNames(run(scan(1, 2)))).toEqual(['Letter edited.pdf']);
  });
  it('are out of order when a later page comes first', () => {
    expect(changes(run(scan(1), scan(2), { do: 'move', ids: ['q12'], before: 'q11' }))).toEqual([{ text: 'Pages rearranged', pages: [] }]);
  });
  it('are called by the number that stands on them', () => {
    const table = run(scan(1), scan(2));
    expect(alsoPictures(table, [{ source: 'v12', index: 0 }])).toMatch(/^Page B 2 was/);
    expect(said(run(scan(1), scan(2), { do: 'copy', ids: ['q12'], as: ['c'], before: null }, mark('q12')))[1]).toBe('Scan 2026-12-26: page 2 is there more than once, and not every copy is blacked out.');
  });
  it('lie beside files whose pages are all gone', () => {
    expect(filesOn(run(add, scan(1), { do: 'remove', ids: ['p0', 'p1'] }))).toEqual([{ place: 0, name: 'Lease.pdf', pages: [] }, { place: 1, name: 'Scan 2026-12-26', pages: ['q11'] }]);
  });
});

describe('a new PDF of some pages', () => {
  const long: Source = { ...source, pages: Array.from({ length: 100 }, () => ({ width: 1, height: 1 })) };
  const all = run({ do: 'add', sources: [long], pages: long.pages.map((_, i) => page(i)), before: null });
  const named = (...numbers: number[]) => partName(partOf(all, new Set(numbers.map((n) => `p${n - 1}`))));
  it('says which pages, as long as that is short', () => {
    expect(named(7)).toBe('Lease page 7.pdf');
    expect(named(3, 17, 40)).toBe('Lease pages 3, 17, 40.pdf');
    expect(named(4, 5, 6, 9)).toBe('Lease pages 4-6, 9.pdf');
    expect(named(...Array.from({ length: 20 }, (_, i) => i * 4 + 1))).toBe('Lease 20 pages.pdf');
  });
  it('says that something is blacked out, or that there are more files', () => {
    const black = run(add, mark('p1'));
    expect(partName(partOf(black, new Set(['p1'])))).toBe('Lease page 2 blacked out.pdf');
    const two = run(add, { do: 'add', sources: [{ ...source, id: 'b', place: 1, name: 'Plan.pdf' }], pages: [{ ...page(0), id: 'q0', source: 'b' }], before: null });
    expect(partName(partOf(two, new Set(['p0', 'q0'])))).toBe('Lease and 1 more.pdf');
  });
  it('is one file in the order of the table, whatever was cut', () => {
    const cut = run(add, { do: 'cut', id: 'x', before: 'p1' }, { do: 'move', ids: ['p1'], before: 'p0' });
    expect(partOf(cut, new Set(['p0', 'p1'])).items.map((i) => i.id)).toEqual(['p1', 'p0']);
  });
});
