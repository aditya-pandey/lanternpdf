import { describe, expect, it } from 'vitest';
import type { EditLine } from '../src/engine/draft.ts';
import { cursorOn, lineAt, lineBeside, onLine, onPage, placeAt, settledAt, typedAt } from '../src/ui/spots.ts';

const line = (text: string, frame: EditLine['frame']): EditLine => ({ at: [0, 0], text, frame, edges: Array.from({ length: text.length + 1 }, (_, i) => i * 5), up: 8, down: 2, font: 'F', size: 10, bold: false, italic: false, color: '#000' });
const flat = line('Hello', [1, 0, 0, -1, 100, 50]);
const turned = line('Side', [0, -2, -2, 0, 300, 400]);

describe('places on a line', () => {
  it('lead to the page and back, however the line lies', () => {
    for (const one of [flat, turned]) expect(onLine(one, ...onPage(one, 7, 3)).map(Math.round)).toEqual([7, 3]);
    expect(onPage(flat, 5, 8)).toEqual([105, 42]);
  });
  it('find the line and the nearest gap between letters', () => {
    expect(lineAt([flat, turned], 111, 46)).toEqual({ line: flat, at: 2 });
    expect(lineAt([flat, turned], 297, 380)).toEqual({ line: turned, at: 2 });
    expect(lineAt([flat], 111, 60)).toBeNull();
    expect(lineAt([flat], 111, 60, 10)?.at).toBe(2);
    expect(lineAt([flat], 400, 46, 5)).toBeNull();
  });
  it('never fall inside a letter of two units', () => expect(placeAt({ text: 'a😀b', edges: [0, 5, 7.5, 10, 15] }, 7.4)).not.toBe(2));
  it('go up and down', () => {
    const [above, below, far] = [line('Above', [1, 0, 0, -1, 100, 30]), line('Below', [1, 0, 0, -1, 100, 70]), line('Far', [1, 0, 0, -1, 400, 65])];
    expect(lineBeside([above, flat, below, far], flat, 10, 1)).toEqual({ line: below, at: 2 });
    expect(lineBeside([above, flat, below], flat, 25, -1)).toEqual({ line: above, at: 5 });
    expect(lineBeside([flat], flat, 0, 1)).toBeNull();
    expect(lineBeside([flat, { ...below, stuck: 'script' }], flat, 0, 1)).toBeNull();
  });
  it('know the spaces that are typed but not drawn', () => {
    expect([0, 1, 2, 3, 4, 5].map((i) => settledAt(' a  b', i))).toEqual([0, 0, 1, 2, 2, 3]);
    expect(typedAt('a  b', 2)).toBe(2);
    expect(typedAt('ab', 9)).toBe(2);
    expect(cursorOn(flat, 'Hello', 5)).toBe(25);
    expect(cursorOn(flat, 'Hello ', 6)).toBeGreaterThan(26);
    expect(cursorOn(flat, '  ', 2)).toBe(0);
  });
});
