import { describe, expect, it } from 'vitest';
import { apply, emptyTable, files, fromPhoto, History, letter, numberOf, type Item, type Op, type PageItem, type Source, type Table, withFacts } from '../src/core/recipe.ts';
import { filesIn } from '../src/core/session.ts';

const source = (id: string, place: number, count: number): Source => ({
  id, place, name: `${id}.pdf`, bytes: 1, pages: Array.from({ length: count }, () => ({ width: 1, height: 1 })),
  facts: { formFields: false, bookmarks: false, signatures: false, attachments: false },
});
const pages = (id: string, count: number): PageItem[] =>
  Array.from({ length: count }, (_, index) => ({ kind: 'page', id: `${id}${index + 1}`, source: id, index, turn: 0, marks: [] }));
const add = (id: string, count: number, before: string | null = null, place = 0): Op => ({ do: 'add', sources: [source(id, place, count)], pages: pages(id, count), before });
const order = (t: Table) => t.items.map((i) => (i.kind === 'cut' ? '|' : i.id)).join(' ');
const run = (...ops: Op[]) => ops.reduce(apply, emptyTable);

describe('moving pages', () => {
  it('puts pages in a gap and keeps their order', () => {
    expect(order(run(add('a', 5), { do: 'move', ids: ['a4', 'a2'], before: 'a1' }))).toBe('a2 a4 a1 a3 a5');
    expect(order(run(add('a', 5), { do: 'move', ids: ['a1'], before: null }))).toBe('a2 a3 a4 a5 a1');
  });
  it('lands next to the right neighbour when the gap is among the lifted pages', () => {
    expect(order(run(add('a', 5), { do: 'move', ids: ['a2', 'a3'], before: 'a3' }))).toBe('a1 a2 a3 a4 a5');
    expect(order(run(add('a', 4), { do: 'move', ids: ['a1', 'a3', 'a4'], before: 'a4' }))).toBe('a2 a1 a3 a4');
  });
  it('drops a second file into the middle of the first', () => {
    expect(order(run(add('a', 2), add('b', 2, 'a2')))).toBe('a1 b1 b2 a2');
  });
});

it('taking off a box that is already gone changes nothing, so it cannot be undone by accident', () => {
  const marked = run(add('a', 1), { do: 'mark', page: 'a1', mark: { id: 'm', x: 0, y: 0, width: 1, height: 1 } });
  expect(apply(marked, { do: 'unmark', page: 'a1', mark: 'other' })).toBe(marked);
  expect(apply(marked, { do: 'unmark', page: 'a1', mark: 'm' })).not.toBe(marked);
});

describe('cuts', () => {
  it('splits the output and disappears when it stops separating pages', () => {
    const cut = run(add('a', 4), { do: 'cut', id: 'x', before: 'a3' });
    expect(files(cut).map((f) => f.map((p) => p.id))).toEqual([['a1', 'a2'], ['a3', 'a4']]);
    expect(order(apply(cut, { do: 'remove', ids: ['a3', 'a4'] }))).toBe('a1 a2');
    expect(order(apply(cut, { do: 'cut', id: 'y', before: 'a3' }))).toBe('a1 a2 | a3 a4');
    expect(order(apply(cut, { do: 'cut', id: 'y', before: 'a1' }))).toBe('a1 a2 | a3 a4');
  });
});

describe('scans', () => {
  const scan = (id: string, photo: string, first: number): Source => ({
    ...source(id, 1, 1), name: 'Scan', first, scan: { photo, corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], look: 'colour' },
  });
  const one: Op = { do: 'add', sources: [scan('v1', 'f1', 1)], pages: pages('v1', 1), before: null };
  const two: Op = { do: 'add', sources: [scan('w1', 'f2', 2)], pages: pages('w1', 1), before: 'a2' };
  const again: Op = { do: 'scan', old: 'v1', source: scan('v2', 'f1', 1) };

  it('share a letter and count on', () => {
    const { sources } = run(add('a', 2), one, two);
    expect(sources.map((s) => `${letter(s.place)}${numberOf(s, 0)}`)).toEqual(['A1', 'B1', 'B2']);
    expect(numberOf(sources[0]!, 1)).toBe(2);
  });
  it('can be made again: every copy changes, and keeps its place and its turn', () => {
    const table = run(add('a', 1), one, { do: 'turn', ids: ['v11'], by: 90 }, { do: 'copy', ids: ['v11'], as: ['c'], before: 'a1' }, again);
    expect(table.items.map((i) => i.kind === 'page' && [i.id, i.source, i.index, i.turn])).toEqual([['c', 'v2', 0, 90], ['a1', 'a', 0, 0], ['v11', 'v2', 0, 90]]);
    expect(table.sources.map((s) => s.id)).toEqual(['a', 'v2']);
  });
  it('that were turned on the table are made again as they were seen, and their copies stay as they are', () => {
    const table = run(add('a', 1), one, { do: 'turn', ids: ['v11'], by: 90 }, { do: 'copy', ids: ['v11'], as: ['c'], before: 'a1' }, { do: 'turn', ids: ['c'], by: 90 }, { do: 'turn', ids: ['c'], by: 90 }, { ...again, turned: 90 });
    expect(table.items.map((i) => i.kind === 'page' && [i.id, i.turn])).toEqual([['c', 180], ['a1', 0], ['v11', 0]]);
  });
  it('that are made again can be undone in one step', () => {
    const before = History.empty.do(add('a', 1)).do(one);
    const after = before.do(again);
    expect(after).not.toBe(before);
    expect(after.undo().now).toBe(before.now);
  });
  it('change nothing when the page they replace is not there', () => {
    const table = run(add('a', 1));
    expect(apply(table, again)).toBe(table);
  });
  it('keep their photos and every version that undo can bring back', () => {
    expect(filesIn(History.empty.do(add('a', 1)).do(one).do(two).do(again).recipe).sort()).toEqual(['a', 'f1', 'f2', 'v1', 'v2', 'w1']);
  });
  it('learn what is known about their files now', () => {
    const known = { formFields: false, bookmarks: true, signatures: false, attachments: false };
    expect(History.replay(withFacts(History.empty.do(one).do(again).recipe, new Map([['v2', known]]))).now.sources[0]!.facts).toEqual(known);
  });
  it('can be made from photos and scans, not from PDFs', () => {
    expect([source('a', 0, 1), scan('v', 'f', 1), { ...source('b', 0, 1), name: 'IMG_1.JPG' }].map(fromPhoto)).toEqual([false, true, true]);
  });
});

it('names sources past the end of the alphabet', () => {
  expect([0, 25, 26, 27, 51, 52, 702].map(letter)).toEqual(['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'AAA']);
});

/** Small repeatable random numbers, so a failure can be replayed from its seed. */
const random = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

it('random sessions: undo returns every earlier state, replay rebuilds the same one', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const next = random(seed);
    const pick = <T,>(list: T[]): T => list[Math.floor(next() * list.length)]!;
    let history = History.empty;
    const seen: Table[] = [history.now];
    let made = 0;
    for (let step = 0; step < 40; step++) {
      const items = history.now.items;
      const some = items.filter(() => next() < 0.3).map((i: Item) => i.id);
      const before = items.length && next() < 0.8 ? pick(items).id : null;
      const page = items.find((i) => i.kind === 'page');
      const op = pick<Op | null>([
        history.now.sources.length < 4 ? add(`s${made++}_`, 1 + Math.floor(next() * 4), before) : null,
        { do: 'move', ids: some, before },
        { do: 'copy', ids: some, as: some.map(() => `c${made++}`), before },
        next() < 0.4 ? { do: 'remove', ids: some } : null,
        { do: 'turn', ids: some, by: pick([90, 270]) },
        before ? { do: 'cut', id: `x${made++}`, before } : null,
        page ? { do: 'mark', page: page.id, mark: { id: `m${made++}`, x: 0, y: 0, width: 0.5, height: 0.1 } } : null,
        { do: 'job', job: { limit: pick([null, 200_000]) } },
        history.now.sources.length ? ((old, id) => ({ do: 'scan' as const, old: old.id, source: { ...old, id } }))(pick(history.now.sources), `n${made++}`) : null,
      ]);
      if (!op) continue;
      const after = history.do(op);
      if (after !== history) seen.push(after.now);
      history = after;
      const ids = history.now.items.map((i) => i.id);
      expect(new Set(ids).size, `seed ${seed}: duplicate ids`).toBe(ids.length);
      const shape = history.now.items.map((i) => i.kind[0]).join('');
      expect(shape, `seed ${seed}: stray cut`).not.toMatch(/^c|c$|cc/);
      const known = new Set(history.now.sources.map((s) => s.id));
      expect(history.now.items.every((i) => i.kind === 'cut' || known.has(i.source)), `seed ${seed}: a page without its file`).toBe(true);
    }
    const end = history;
    expect(History.replay(JSON.parse(JSON.stringify(end.recipe))).now).toEqual(end.now);
    for (let i = seen.length - 1; i >= 0; i--) {
      expect(history.now).toBe(seen[i]);
      history = history.undo();
    }
    expect(history.now).toBe(emptyTable);
    while (history.canRedo) history = history.redo();
    expect(history.now).toBe(end.now);
  }
});

it('a table kept by an older version learns what is known about its files now, also those that were undone', () => {
  const past = History.empty.do(add('a', 2)).do(add('b', 1, null, 1)).do({ do: 'turn', ids: ['a1'], by: 90 }).undo().undo();
  const signed = { formFields: false, bookmarks: false, signatures: true, attachments: false };
  const recipe = withFacts(past.recipe, new Map([['b', signed]]));
  const back = History.replay(recipe);
  expect(back.now).toEqual(past.now);
  expect(back.redo().now.sources.map((s) => s.facts.signatures)).toEqual([false, true]);
  expect(back.redo().redo().now.items).toEqual(past.redo().redo().now.items);
  // The recipe that was handed in stays as it was.
  expect(past.redo().now.sources.map((s) => s.facts.signatures)).toEqual([false, false]);
});
