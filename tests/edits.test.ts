import { beforeAll, describe, expect, it } from 'vitest';
import type { Marked } from '../src/core/marker.ts';
import { back, bitsIn, changesIn, editsOf, forth, keepEdits, lift, NONE, set, type Change, type Edits } from '../src/core/edits.ts';
import { layerOf, type Layer } from '../src/engine/lines.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { carry } from '../src/ui/carry.ts';
import { rectsOf } from '../src/ui/reading.ts';
import { page, pdf } from '../fixtures/lines.ts';
import { loadEngine } from './tools.ts';

const to = (text: string, old = 'One', page = 0): Change => ({ page, at: [10, 20], old, text });
const texts = ({ done }: Edits) => done.map(({ change }) => change!.text);
const shelf = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), kept };
};

describe('the list of changes', () => {
  it('goes back and forth, and a new change ends what could come forth', () => {
    let edits = set(set(NONE, 0, to('Two')), 1, to('Three', 'Two'));
    expect(texts(edits)).toEqual(['Two', 'Three']);
    edits = back(edits);
    expect(texts(edits)).toEqual(['Two']);
    expect(texts(forth(edits))).toEqual(['Two', 'Three']);
    expect(set(edits, 1, to('Four', 'Two')).undone).toEqual([]);
    expect(back(NONE)).toBe(NONE);
    expect(forth(NONE)).toBe(NONE);
  });
  it('keeps one change for one visit to a line, and none when the old words are back', () => {
    const first = set(NONE, 0, to('T'));
    expect(texts(set(first, 0, to('Two')))).toEqual(['Two']);
    expect(set(first, 0, to('One')).done).toEqual([]);
    expect(set(first, 0, to(' One ')).done).toEqual([]);
  });
  it('takes watermarks off in between, and brings back changes that went along', () => {
    const off = { bits: [{ is: 'a', x: 1, y: 2, width: 3, height: 4 }], pages: [0, 1] };
    const first = set(NONE, 0, to('Two'));
    const edits = lift(first, off);
    expect(bitsIn(edits.done)).toEqual(off.bits);
    expect(changesIn(edits.done)).toEqual([to('Two')]);
    expect(back(edits).done).toEqual(first.done);
    expect(forth(back(edits)).done).toEqual(edits.done);
    const alone = back({ ...edits, done: [{ off, gone: first.done }] });
    expect(texts(alone)).toEqual(['Two']);
    expect(alone.undone).toEqual([{ off }]);
    const store = shelf();
    keepEdits('w', edits, store);
    expect(editsOf('w', store)).toEqual(edits);
    store.setItem('lantern-pdf-edits/w', JSON.stringify({ ...edits, done: [{ off: { bits: [{ is: 'a', x: null }], pages: [0] } }] }));
    expect(editsOf('w', store)).toBe(NONE);
  });
  it('knows whether a finished file has the changes', () => {
    const out = { ...set(NONE, 0, to('Two')), out: true };
    const more = set(out, 1, to('Three', 'Two'));
    expect(more.out).toBe(false);
    expect(back({ ...more, out: true }).out).toBe(false);
    // Nothing is changed any more, so there is nothing to download.
    expect(back(set(NONE, 0, to('Two'))).out).toBe(true);
  });
  it('comes back from the device, and only what is whole does', () => {
    const store = shelf();
    const edits = set(NONE, 0, to('Two'));
    expect(keepEdits('a', edits, store)).toBe(true);
    expect(editsOf('a', store)).toEqual(edits);
    expect(editsOf('b', store)).toBe(NONE);
    for (const bad of ['{', '7', '{"done":7}', '{"done":[{"change":{"page":-1,"at":[1,2],"old":"a","text":"b"}}],"undone":[]}', '{"done":[{"change":{"page":0,"at":[1],"old":"a","text":"b"}}],"undone":[]}']) {
      store.setItem('lantern-pdf-edits/a', bad);
      expect(editsOf('a', store).done).toEqual([]);
    }
    keepEdits('a', NONE, store);
    expect(store.kept.size).toBe(0);
    expect(keepEdits('a', edits, { ...store, setItem: () => { throw new Error('full'); } })).toBe(false);
  });
});

describe('marks on a line that changes', () => {
  let engine: Pdfium;
  beforeAll(async () => void (engine = await loadEngine()));
  const layer = (lines: string[]): Layer => layerOf(engine.open(bytesSource(pdf([page(lines)]))).glyphs(0));
  const on = (at: Layer, words: string, note = '', id = words): Marked => {
    const from = at.text.indexOf(words);
    const to = from + words.length;
    return { id, index: 0, from, to, areas: rectsOf(at, from, to).map(({ x, y, width, height }) => [x, y, width, height]), colour: 'yellow', note };
  };
  const says = (at: Layer, { from, to }: Marked) => at.text.slice(from, to);

  it('go along with their words', () => {
    const [before, after] = [layer(['First line', 'The old price is ten', 'Last line']), layer(['First line', 'The very much newer price is ten', 'Last line'])];
    const marks = [on(before, 'First'), on(before, 'price is'), on(before, 'Last'), { ...on(before, 'First'), id: 'other', index: 3 }];
    const { kept, lost } = carry(marks, 0, before, after);
    expect(lost).toEqual([]);
    expect(kept.slice(0, 3).map((m) => says(after, m))).toEqual(['First', 'price is', 'Last']);
    expect(kept[1]!.areas[0]![0]).toBeGreaterThan(marks[1]!.areas[0]![0] + 30);
    expect(kept[0]!.areas).toEqual(marks[0]!.areas);
    expect(kept[3]).toBe(marks[3]);
  });
  it('cover what took the place of their words, and go when nothing did', () => {
    const [before, after, gone] = [layer(['Pay ten euros today', 'Below']), layer(['Pay twenty euros today', 'Below']), layer(['Pay euros today', 'Below'])];
    expect(carry([on(before, 'ten')], 0, before, after).kept.map((m) => says(after, m))).toEqual(['twenty']);
    const left = carry([on(before, 'ten'), on(before, 'ten', 'why?', 'noted')], 0, before, gone);
    expect(left.lost.map((m) => m.id)).toEqual(['ten']);
    // Something written on it stays, where it was.
    expect(left.kept.map((m) => [m.id, m.note, m.areas])).toEqual([['noted', 'why?', on(before, 'ten').areas]]);
  });
});
