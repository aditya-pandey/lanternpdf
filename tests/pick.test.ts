import { describe, expect, it } from 'vitest';
import { example, pick, spelled } from '../src/core/pick.ts';
import { apply, emptyTable, type Op, type Source } from '../src/core/recipe.ts';

const facts = { formFields: false, bookmarks: false, signatures: false, attachments: false };
const add = (id: string, place: number, many: number, first?: number): Op => ({
  do: 'add', before: null,
  sources: [{ id, place, name: `${id}.pdf`, bytes: 1, pages: Array.from({ length: many }, () => ({ width: 1, height: 1 })), facts, ...(first && { first }) } as Source],
  pages: Array.from({ length: many }, (_, index) => ({ kind: 'page' as const, id: `${id}${index + (first ?? 1)}`, source: id, index, turn: 0 as const, marks: [] })),
});
const run = (...ops: Op[]) => ops.reduce(apply, emptyTable);
const long = run(add('a', 0, 100));
const two = run(add('a', 0, 9), add('b', 1, 4));
const ids = (table: typeof long, text: string) => { const found = pick(table, text); return 'ids' in found ? found.ids.join(' ') : found.problem; };

describe('pages by their numbers', () => {
  it('takes numbers and ranges, however they are written', () => {
    for (const text of ['3, 17, 40-42', '3 17 40-42', '3;17;40 - 42', ' 40–42,3 , 17,', '3,17,42-40', 'a3, 17, A40-a42', '3, 17, 40 to 42', '3,3,17,40,41,42'])
      expect([text, ids(long, text)]).toEqual([text, 'a3 a17 a40 a41 a42']);
  });
  it('asks for the file when there are several, and stays in it until another one is named', () => {
    expect(ids(two, 'A 3, 5, b2-4')).toBe('a3 a5 b2 b3 b4');
    expect(ids(two, '3')).toBe('Say which file, like A 1, B 1-3.');
    expect(ids(two, 'C 1')).toBe('There is no file C here. Type numbers like A 1, B 1-3.');
    expect(ids(two, 'A 3 - B 2')).toBe('One range stays in one file, like A 1, B 1-3.');
  });
  it('leaves nothing out in silence', () => {
    expect(ids(long, '3, 120')).toBe('There is no page 120. The last one is 100.');
    expect(ids(long, '90-120')).toBe('There is no page 120. The last one is 100.');
    expect(ids(two, 'B 9')).toBe('There is no page B 9. The last one is B 4.');
    expect(ids(long, '0-3')).toMatch(/^There is no page 0/);
    expect(ids(long, '3, x')).toBe('“x” is not a page. Type numbers like 3, 17, 40-42.');
    expect(ids(long, '3.5')).toMatch(/is not a page/);
    expect(ids(long, '3-')).toMatch(/is not a page/);
    expect(ids(long, ' , ')).toMatch(/^Type page numbers/);
    expect(ids(long, '')).toBe('Type page numbers, like 3, 17, 40-42.');
    expect(ids(long, '9'.repeat(400))).toMatch(/^There is no page/);
  });
  it('knows pages that were removed, moved or duplicated', () => {
    const now = [{ do: 'remove', ids: ['a5'] }, { do: 'move', ids: ['a7'], before: 'a1' }, { do: 'copy', ids: ['a3'], as: ['c'], before: null }].reduce((t, op) => apply(t, op as Op), long);
    expect(ids(now, '4-7')).toBe('a7 a4 a6');
    expect(ids(now, '5')).toBe('There is no page 5 here.');
    expect(ids(now, '3')).toBe('a3 c');
  });
  it('counts scans the way they are labelled', () => {
    expect(ids(run(add('s', 0, 1), add('t', 0, 1, 2), add('u', 0, 1, 3)), '2-3')).toBe('t2 u3');
  });
  it('spells what is lifted, so that it can be typed again', () => {
    expect(spelled(long, new Set(['a40', 'a3', 'a41', 'a42']))).toBe('3, 40-42');
    expect(spelled(two, new Set(['b2', 'a3', 'b3']))).toBe('A 3, B 2-3');
    expect(ids(two, spelled(two, new Set(['b2', 'a3', 'b3'])))).toBe('a3 b2 b3');
    expect(spelled(two, new Set())).toBe('');
  });
  it('shows an example that works', () => {
    for (const table of [long, two, run(add('a', 0, 2)), run(add('a', 0, 1), add('b', 1, 1)), apply(two, { do: 'remove', ids: ['a1', 'b1', 'b3'] } as Op)]) expect(pick(table, example(table))).toHaveProperty('ids');
  });
});
