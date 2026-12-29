import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, pdf } from '../fixtures/lines.ts';
import { readFileSync } from 'node:fs';
import { changesIn, editsOf } from '../src/core/edits.ts';
import { marksOf } from '../src/core/marker.ts';
import { Draft } from '../src/engine/draft.ts';
import { layerOf } from '../src/engine/lines.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import type { PagesWorker } from '../src/engine/pages.worker.ts';
import type { Remote } from '../src/engine/rpc.ts';
import type { HostBridge } from '../src/host/bridge.ts';
import { Book } from '../src/ui/book.svelte.ts';
import type { Lender } from '../src/ui/lender.ts';
import { onPage } from '../src/ui/spots.ts';
import { rectsOf } from '../src/ui/reading.ts';
import type { Thumbs } from '../src/ui/thumbs.ts';
import { loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));
const kept = new Map<string, string>();
/** Something that goes wrong once. */
let fault: 'clean' | 'shape' | '' = '';
const fails = (at: typeof fault) => { if (fault === at) { fault = ''; throw new Error('No room.'); } };
beforeEach(() => {
  fault = '';
  kept.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});

/** A file in the reader, with the real engines behind it instead of a worker. */
async function reading(bytes: Uint8Array, slow = 0, host: Partial<HostBridge> = {}) {
  const file = engine.open(bytesSource(bytes));
  let draft: Draft;
  const calls: string[] = [];
  const at = (index: number) => draft?.pageOf(index) ?? ([file, index] as const);
  const layer = (index: number) => ((([own, n]) => layerOf(own.glyphs(n)))(at(index)));
  const remote = {
    chapters: async () => [],
    words: async (_: string, index: number) => ({ ...layer(index), links: [] }),
    plain: async (_: string, index: number) => layer(index).text,
    write: async () => ((draft = new Draft(engine, file, bytes)), { signed: false }),
    lend: async (_: string, fonts: never[]) => draft.lend(fonts),
    shape: async (_: string, index: number, changes: never[]) => (fails('shape'), calls.push(`shape ${index}`), await new Promise((r) => setTimeout(r, slow)), { ...draft.shape(index, changes), fields: false }),
    watermarks: async () => draft.watermarks(),
    under: async (_: string, ...args: Parameters<Draft['under']>) => draft.under(...args),
    clean: async (_: string, bits: never[]) => (fails('clean'), draft.clean(bits)),
    edited: async (_: string, changes: never[]) => ({ pdf: new Blob([draft.whole(changes)]), signed: false }),
  } as unknown as Remote<PagesWorker>;
  const leaves = Array.from({ length: file.pageCount }, (_, index) => ({ source: 'r', index, turn: 0 as const, marks: [], upright: file.size(index), size: file.size(index), page: null }));
  const book = new Book(remote, { id: 'r', name: 'Bill.pdf', pdf: new Blob([bytes as Uint8Array<ArrayBuffer>]), locked: false, print: 'p' }, leaves, new Map(), { page: 0, down: 0 });
  const pen = await book.write({ kind: 'web', ...host } as HostBridge, { renew() {} } as unknown as Thumbs);
  /** Presses on some words, before the letter `nth` of them. */
  const press = async (words: string, nth = 0, index = 0) => {
    await pen.look(index);
    const line = pen.lines.get(index)!.find((l) => l.text.includes(words))!;
    const [x, y] = onPage(line, line.edges[line.text.indexOf(words) + nth]!, 3);
    return pen.press(index, x, y, 4);
  };
  const write = async (text: string) => (pen.type(text, text.length), await pen.rest());
  const words = (index = 0) => book.text(index).then((t) => t.split(/\s*\n/).filter(Boolean));
  const out = () => remote.edited('r', changesIn(pen.edits.done) as never[], '' as never);
  return { book, pen, press, write, words, calls, out };
}
const bill = () => pdf([page(['Bill number 1', 'Same', 'Same', 'Total 40 euros']), page(['Terms'])]);

describe('writing on a page', () => {
  it('opens a line where it was pressed, and follows each letter', async () => {
    const { pen, press, write, words } = await reading(bill());
    expect(await press('number', 3)).toBe(true);
    expect([pen.text, pen.from]).toEqual(['Bill number 1', 8]);
    await write('Bill number 12');
    expect(pen.shown?.text).toBe('Bill number 12');
    await write('Bill number 123 ');
    expect(pen.shown?.text).toBe('Bill number 123');
    await pen.close();
    expect(await words()).toEqual(['Bill number 123', 'Same', 'Same', 'Total 40 euros']);
    expect(pen.edits.done).toHaveLength(1);
  });
  it('takes a line away and brings it back', async () => {
    const { pen, press, words } = await reading(bill());
    await press('Same');
    pen.clear();
    await vi.waitFor(() => expect(pen.open).toBeNull());
    expect(await words()).toEqual(['Bill number 1', 'Same', 'Total 40 euros']);
    expect(await pen.undo()).toBe(0);
    expect(await words()).toEqual(['Bill number 1', 'Same', 'Same', 'Total 40 euros']);
    await pen.redo();
    expect(await words()).toHaveLength(3);
  });
  it('never falls behind: while one page is made, only the newest words wait', async () => {
    const { pen, press, calls } = await reading(bill(), 20);
    await press('Terms', 5, 1);
    calls.length = 0;
    for (let i = 1; i <= 30; i++) pen.type(`Terms ${'x'.repeat(i)}`, 6 + i);
    await pen.rest();
    expect(calls.length).toBeLessThanOrEqual(3);
    expect(pen.shown?.text).toBe(`Terms ${'x'.repeat(30)}`);
  });
  it('leaves out a letter that no font has, and keeps what was typed around it', async () => {
    const { pen, press, write } = await reading(bill());
    await press('Terms', 5, 1);
    await write('Terms ⛴ok');
    expect(pen.text).toBe('Terms ok');
    expect(pen.shown?.text).toBe('Terms ok');
    expect(pen.note?.text).toContain('⛴');
  });
  it('takes back what it said once that is no longer so', async () => {
    const { pen, press, write } = await reading(bill());
    await press('Bill');
    let similar = true;
    // What the pen works with is its own business, except here.
    const { lender, remote } = pen as unknown as { lender: Lender; remote: Remote<PagesWorker> };
    lender.close = () => (similar ? { text: 'Some letters come from Arimo.' } : null);
    lender.find = async () => false;
    const { shape } = remote;
    remote.shape = async (...all) => { const made = await shape(...all); return { ...made, needs: [{ name: 'Arial', letters: 'Q', family: 'Helvetica', bold: false, italic: false, widths: {} }] }; };
    await write('Bill Q');
    expect(pen.note?.text).toBe('Some letters come from Arimo.');
    similar = false;
    await write('Bill QQ');
    expect(pen.note).toBeNull();
    // What something else said stays.
    pen.say('Saved.');
    await write('Bill QQQ');
    expect(pen.note?.text).toBe('Saved.');
  });
  it('undoes in the line first, a word at a time, and then line by line', async () => {
    const { pen, press, write, words } = await reading(bill());
    await press('Total', 14);
    for (const text of ['Total 40 euros n', 'Total 40 euros no', 'Total 40 euros now', 'Total 40 euros now ', 'Total 40 euros now o']) await write(text);
    await pen.undo();
    await pen.rest();
    expect(pen.text).toBe('Total 40 euros now');
    await pen.redo();
    await pen.rest();
    expect(pen.text).toBe('Total 40 euros now o');
    await pen.close();
    await press('Bill', 0);
    await write('Invoice number 1');
    await pen.close();
    await pen.undo();
    expect((await words())[0]).toBe('Bill number 1');
    await pen.undo();
    expect((await words()).at(-1)).toBe('Total 40 euros');
    expect(await pen.undo()).toBeNull();
  });
  it('changes a changed line again', async () => {
    const { pen, press, write, words } = await reading(bill());
    await press('Bill');
    await write('Invoice 1');
    await pen.close();
    await press('Invoice');
    await write('Invoice 22');
    await pen.close();
    expect((await words())[0]).toBe('Invoice 22');
    expect(pen.edits.done).toHaveLength(2);
    await pen.undo();
    expect((await words())[0]).toBe('Invoice 1');
  });
  it('goes up and down with the arrow keys', async () => {
    const { pen, press } = await reading(bill());
    await press('Bill', 2);
    await pen.step(1);
    expect(pen.text).toBe('Same');
    await pen.step(1);
    await pen.step(1);
    expect(pen.text).toBe('Total 40 euros');
    await pen.step(1);
    expect(pen.text).toBe('Total 40 euros');
    expect(pen.edits.done).toEqual([]);
  });
  it('says so where there is nothing to change', async () => {
    const { pen } = await reading(pdf([{ content: '0 0 1 rg 50 50 200 200 re f' }]));
    await pen.look(0);
    expect(await pen.press(0, 100, 100, 5)).toBe(false);
    expect(pen.note?.text).toContain('picture');
  });
});

describe('what stays on the device', () => {
  it('has the last letter even when the app is closed in the middle of a word', async () => {
    const one = await reading(bill(), 30);
    await one.press('Terms', 5, 1);
    one.pen.type('Terms of u', 10);
    one.book.close();
    expect(editsOf('p').done[0]!.change!.text).toBe('Terms of u');
    const again = await reading(bill());
    expect((await again.words(1))[0]).toBe('Terms of u');
    // It goes out like that too.
    expect(again.pen.edits.out).toBe(false);
    const { pdf: made } = await again.book.out();
    expect(layerOf(engine.open(bytesSource(new Uint8Array(await made.arrayBuffer()))).glyphs(1)).text).toContain('Terms of u');
    again.pen.left();
    expect(editsOf('p').out).toBe(true);
  });
  it('drops a change that finds no place, and says so', async () => {
    kept.set('lantern-pdf-edits/p', JSON.stringify({ done: [{ change: { page: 0, at: [1, 2], old: 'Nowhere', text: 'x' } }], undone: [], out: false }));
    const { pen, words } = await reading(bill());
    expect(pen.edits.done).toEqual([]);
    expect(pen.note?.text).toContain('old words are back');
    expect((await words())[0]).toBe('Bill number 1');
  });
  it('goes back to the original, and from there forward again', async () => {
    const { pen, press, write, words, book } = await reading(bill());
    await press('Bill');
    await write('Invoice 1');
    await press('Terms', 0, 1);
    await write('Rules');
    await pen.restore();
    expect([(await words())[0], (await words(1))[0]]).toEqual(['Bill number 1', 'Terms']);
    expect((await book.out()).pdf).toBe(book.file!.pdf);
    await pen.redo();
    expect([(await words())[0], (await words(1))[0]]).toEqual(['Invoice 1', 'Terms']);
  });
});

describe('marks', () => {
  it('go along, go away with their words, and come back', async () => {
    const { pen, press, write, book } = await reading(bill());
    const layer = await book.read(0);
    const mark = (words: string) => {
      const from = layer.text.indexOf(words);
      return { id: words, index: 0, from, to: from + words.length, areas: rectsOf(layer, from, from + words.length).map(({ x, y, width, height }) => [x, y, width, height] as [number, number, number, number]), colour: 'yellow' as const, note: '' };
    };
    book.mark([mark('number'), mark('euros')]);
    const says = async () => {
      const { text } = await book.read(0);
      return book.marked.map((m) => text.slice(m.from, m.to));
    };
    await press('Bill');
    await write('Invoice number 1');
    await pen.close();
    expect(await says()).toEqual(['number', 'euros']);
    await press('Total');
    await write('Total 40');
    await pen.close();
    expect(await says()).toEqual(['number']);
    await pen.undo();
    expect(await says()).toEqual(['number', 'euros']);
    expect(marksOf('p')).toHaveLength(2);
  });
});

describe('taking watermarks off', () => {
  const stamp = 'q 0.8 g BT /F1 90 Tf 0.7071 0.7071 -0.7071 0.7071 150 200 Tm (DRAFT) Tj ET Q';
  const marked = () => pdf([1, 2, 3].map((n) => page([`Part ${n}`, 'The same words', `Lamps ${n * 7}`], { extra: stamp })));
  it('finds it, takes it off every page, and brings it back', async () => {
    const { pen, book, words } = await reading(marked());
    pen.on = true;
    await pen.seek(0);
    expect(pen.found.map(({ text, likely, pages }) => [text, likely, pages.length])).toEqual([['DRAFT', true, 3], ['The same words', false, 3]]);
    await pen.lift(pen.found[0]!);
    expect(pen.note?.text).toBe('Removed from 3 pages.');
    expect(pen.found.map(({ text }) => text)).toEqual(['The same words']);
    for (const n of [0, 1, 2]) expect(await words(n)).toEqual([`Part ${n + 1}`, 'The same words', `Lamps ${(n + 1) * 7}`]);
    const { pdf: out } = await book.out();
    const file = engine.open(bytesSource(new Uint8Array(await out.arrayBuffer())));
    expect(layerOf(file.glyphs(1)).text).not.toContain('DRAFT');
    file.close();
    await pen.undo();
    expect((await words(2)).join()).toContain('DRAFT');
    expect(pen.found).toHaveLength(2);
    await pen.redo();
    expect((await words(2)).join()).not.toContain('DRAFT');
  });
  it('goes together with changed words, in any order', async () => {
    const { pen, press, write, words } = await reading(marked());
    await press('Lamps 14', 0, 1);
    await write('Lanterns 15');
    await pen.close();
    await pen.seek(1);
    await pen.lift(pen.found[0]!);
    expect(await words(1)).toEqual(['Part 2', 'The same words', 'Lanterns 15']);
    pen.end();
    await press('Part 2', 0, 1);
    await write('Piece 2');
    await pen.close();
    expect(await words(1)).toEqual(['Piece 2', 'The same words', 'Lanterns 15']);
    await pen.undo();
    await pen.undo();
    expect((await words(1)).join()).toContain('DRAFT');
    expect((await words(1)).join()).toContain('Lanterns 15');
    await pen.redo();
    await pen.redo();
    expect(await words(1)).toEqual(['Piece 2', 'The same words', 'Lanterns 15']);
    await pen.restore();
    expect((await words(1)).join()).toMatch(/DRAFT.*Part 2|Part 2.*DRAFT/);
  });
  it('takes its own changed words along, and brings them back', async () => {
    const { pen, press, write, words } = await reading(marked());
    await press('DRAFT', 0, 0);
    await write('FINAL');
    await pen.close();
    expect((await words(0)).join()).toContain('FINAL');
    await pen.seek(0);
    await pen.lift(pen.found[0]!);
    expect((await words(0)).join()).not.toMatch(/FINAL|DRAFT/);
    expect(pen.edits.done).toHaveLength(1);
    await pen.undo();
    expect((await words(0)).join()).toContain('FINAL');
    expect((await words(1)).join()).toContain('DRAFT');
  });
  it('the way back to the original forgets nothing', async () => {
    const { pen, press, write, words } = await reading(marked());
    await press('DRAFT', 0, 0);
    await write('FINAL');
    await pen.close();
    await pen.seek(0);
    await pen.lift(pen.found[0]!);
    await pen.restore();
    expect((await words(0)).join()).toContain('DRAFT');
    await pen.redo();
    expect((await words(0)).join()).toContain('FINAL');
    await pen.redo();
    expect((await words(0)).join()).not.toMatch(/FINAL|DRAFT/);
    await pen.undo();
    expect((await words(0)).join()).toContain('FINAL');
  });
  it('one fault while the file opens does not forget it for good', async () => {
    const one = await reading(marked());
    await one.pen.seek(0);
    await one.pen.lift(one.pen.found[0]!);
    one.book.close();
    fault = 'clean';
    const again = await reading(marked());
    expect(again.pen.note?.text).toContain('just now');
    expect((await again.words(0)).join()).toContain('DRAFT');
    again.book.close();
    expect((await (await reading(marked())).words(0)).join()).not.toContain('DRAFT');
  });
  it.each(['clean', 'shape'] as const)('after a fault half way (%s) the pages are what the list says', async (at) => {
    const { pen, press, write, words } = await reading(marked());
    await press('Part 1', 0, 0);
    await write('Piece 1');
    await pen.close();
    await pen.seek(0);
    fault = at;
    await pen.lift(pen.found[0]!);
    expect(pen.edits.done).toHaveLength(1);
    expect((await words(0)).join()).toMatch(/Piece 1.*DRAFT|DRAFT.*Piece 1/);
    expect((await words(1)).join()).toContain('DRAFT');
    await pen.lift(pen.found[0]!);
    expect(await words(0)).toEqual(['Piece 1', 'The same words', 'Lamps 7']);
  });
  it('is still off when the file is opened again', async () => {
    const one = await reading(marked());
    await one.pen.seek(0);
    await one.pen.lift(one.pen.found[0]!);
    one.book.close();
    const again = await reading(marked());
    expect((await again.words(2)).join()).not.toContain('DRAFT');
    expect(again.pen.edits.done).toHaveLength(1);
  });
  it('a press picks what lies there, and pressed again what lies below', async () => {
    const { pen } = await reading(marked());
    await pen.seek(0);
    await pen.pick(0, 80, 124, 4);
    expect(pen.hunt!.picked).toMatchObject({ text: 'Part 1', pages: [0] });
    pen.drop();
    await pen.pick(0, 590, 790, 4);
    expect(pen.hunt!.picked).toBeNull();
    expect(pen.note?.text).toBe('There is nothing here that can be taken off.');
  });
  it('marks on the words stay with them', async () => {
    const { pen, book } = await reading(marked());
    const layer = await book.read(1);
    const from = layer.text.indexOf('Lamps 14');
    const areas = rectsOf(layer, from, from + 8).map(({ x, y, width, height }) => [x, y, width, height] as [number, number, number, number]);
    book.mark([{ id: 'm', index: 1, from, to: from + 8, areas, colour: 'yellow', note: '' }]);
    await pen.seek(0);
    await pen.lift(pen.found[0]!);
    const [mark] = book.marked;
    expect((await book.read(1)).text.slice(mark!.from, mark!.to)).toBe('Lamps 14');
  });
});

describe('letters from the free fonts', () => {
  let online = true;
  const web = async (url: string) => { if (!online) throw new TypeError('offline'); return new Response(readFileSync(url.replace(/^\//, ''))); };
  beforeEach(() => { online = true; vi.stubGlobal('fetch', web); });
  const two = () => pdf([page(['Lamp oil', 'Total 40'], { font: 'Cambria' }), page(['Terms here'], { font: 'Cambria' })]);
  const texts = () => editsOf('p').done.map(({ change }) => change?.text);

  it('a change that waits for its font stays kept, whatever is changed or saved meanwhile', async () => {
    const day = await reading(two());
    await day.press('Lamp');
    await day.write('Lamp \u0159');
    await day.pen.close();
    online = false;
    const next = await reading(two());
    expect(next.pen.note?.text).toContain('could not be loaded');
    expect(await next.words()).toEqual(['Lamp oil', 'Total 40']);
    next.pen.left();
    expect(texts()).toEqual(['Lamp \u0159']);
    expect(editsOf('p').out).toBe(false);
    await next.press('Total');
    await next.write('Total 44');
    await next.pen.close();
    expect(texts().sort()).toEqual(['Lamp \u0159', 'Total 44']);
    online = true;
    const last = await reading(two());
    expect(await last.words()).toEqual(['Lamp \u0159', 'Total 44']);
    expect(last.pen.note).toBeNull();
  });
  it('a waiting change goes with the way back to the original, and when its line is written anew', async () => {
    const day = await reading(two());
    await day.press('Lamp');
    await day.write('Lamp \u0159');
    await day.pen.close();
    online = false;
    const next = await reading(two());
    await next.press('Lamp');
    await next.write('Lamp too');
    expect(texts()).toEqual(['Lamp too']);
    await next.pen.close();
    await next.pen.restore();
    expect(texts()).toEqual([]);
  });
  it('the fonts of this computer come on every page, and what they lack stays', async () => {
    let allowed = false;
    // It has no rupee sign, like many a real one.
    const own = new Uint8Array(readFileSync('fonts/Caladea-Regular.ttf'));
    const { pen, press, write, words, out } = await reading(two(), 0, { fonts: { open: async () => allowed, ask: async () => (allowed = true), find: async () => own } });
    await press('Lamp');
    await write('Lamp \u20b95');
    await press('Terms', 0, 1);
    await write('Terms \u0159');
    const { does } = pen.note!;
    await pen.close();
    does!.run();
    await vi.waitFor(() => expect(pen.note).toBeNull());
    await pen.rest();
    expect([await words(0), await words(1)]).toEqual([['Lamp \u20b95', 'Total 40'], ['Terms \u0159']]);
    await expect(out()).resolves.toBeTruthy();
  });
});

describe('another window', () => {
  it('that only shows the file takes one change after the other, and never writes', async () => {
    const heard: ((event: { key: string }) => void)[] = [];
    vi.stubGlobal('addEventListener', (_: string, one: never) => void heard.push(one));
    const b = await reading(bill());
    heard.length = 0;
    const a = await reading(bill(), 40);
    const tell = (event: { key: string }) => { for (const one of heard) one(event); };
    const stores = vi.spyOn(localStorage, 'setItem');
    await b.press('Bill');
    for (const text of ['Bill x', 'Bill xy', 'Bill xyz']) { b.pen.type(text, text.length); tell({ key: 'lantern-pdf-edits/p' }); await new Promise((r) => setTimeout(r, 15)); }
    await b.pen.rest();
    await b.press('Total');
    await b.write('Total 5');
    const wrote = stores.mock.calls.length;
    tell({ key: 'lantern-pdf-edits/p' });
    await vi.waitFor(async () => expect(await a.words()).toEqual(['Bill xyz', 'Same', 'Same', 'Total 5']), 3000);
    await new Promise((r) => setTimeout(r, 200));
    expect(stores.mock.calls.length).toBe(wrote);
    expect(a.pen.note).toBeNull();
    expect(editsOf('p').done).toHaveLength(2);
  });
});
