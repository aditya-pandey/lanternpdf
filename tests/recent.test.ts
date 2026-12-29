import { describe, expect, it } from 'vitest';
import { dayOf, staying, type Recent } from '../src/core/recent.ts';

const one = (print: string, at: number, bytes = 1000): Recent => ({ print, name: `${print}.pdf`, pages: 1, bytes, at });

describe('recent files', () => {
  it('stand newest first, and only the last ten stay', () => {
    const all = Array.from({ length: 14 }, (_, i) => one(`f${i}`, i));
    expect(staying(all).map((r) => r.print)).toEqual(['f13', 'f12', 'f11', 'f10', 'f9', 'f8', 'f7', 'f6', 'f5', 'f4']);
  });
  it('make room for newer ones when they are large', () => {
    const big = 90_000_000;
    expect(staying([one('a', 1, big), one('b', 2, big), one('c', 3, big), one('d', 4, big)]).map((r) => r.print)).toEqual(['d', 'c', 'b']);
  });
  it('say the day by the calendar and not by the hours', () => {
    const now = new Date(2026, 11, 28, 0, 30);
    expect(dayOf(new Date(2026, 11, 28, 0, 5).getTime(), now)).toBe('Today');
    expect(dayOf(new Date(2026, 11, 27, 23, 50).getTime(), now)).toBe('Yesterday');
    expect(dayOf(new Date(2026, 11, 24, 12).getTime(), now)).toBe('24 Dec');
    expect(dayOf(new Date(2025, 11, 24, 12).getTime(), now)).toBe('24 Dec 2025');
    expect(dayOf(new Date(2026, 11, 28, 9).getTime(), now)).toBe('Today');
  });
});
