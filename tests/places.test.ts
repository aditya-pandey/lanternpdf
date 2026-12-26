import { beforeEach, describe, expect, it } from 'vitest';
import { keepPlace, placeOf, printOf } from '../src/core/places.ts';

const kept = new Map<string, string>();
const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
beforeEach(() => kept.clear());

describe('where reading stopped', () => {
  it('comes back for the same file', () => {
    keepPlace('a', { page: 12, down: 0.4 }, store);
    keepPlace('b', { page: 3, down: 0 }, store);
    expect(placeOf('a', store)).toEqual({ page: 12, down: 0.4 });
    keepPlace('a', { page: 2, down: 0.123456 }, store);
    expect(placeOf('a', store)).toEqual({ page: 2, down: 0.123 });
    expect(placeOf('c', store)).toBeNull();
  });
  it('is not worth keeping at the very start', () => {
    keepPlace('a', { page: 5, down: 0 }, store);
    keepPlace('a', { page: 0, down: 0.01 }, store);
    expect(placeOf('a', store)).toBeNull();
  });
  it('is forgotten for the oldest files first', () => {
    for (let i = 0; i < 260; i++) keepPlace(`f${i}`, { page: i + 1, down: 0 }, store);
    expect(placeOf('f0', store)).toBeNull();
    expect(placeOf('f259', store)).toEqual({ page: 260, down: 0 });
    expect([...kept.values()].join('').length).toBeLessThan(12_000);
  });
  it('survives a store that is broken, full or shut', () => {
    kept.set('lantern-pdf-places', '{oops');
    expect(placeOf('a', store)).toBeNull();
    keepPlace('a', { page: 1, down: 0 }, store);
    expect(placeOf('a', store)).toEqual({ page: 1, down: 0 });
    const shut = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(placeOf('a', shut)).toBeNull();
    expect(() => keepPlace('a', { page: 1, down: 0 }, shut)).not.toThrow();
  });
  it('is known by the file itself and never by its name', async () => {
    const bytes = new Uint8Array(200_000).map((_, i) => (i * 7) % 251);
    const print = await printOf(new Blob([bytes]));
    expect(await printOf(new Blob([bytes]))).toBe(print);
    expect(print).toMatch(/^[0-9a-z-]+$/);
    for (const change of [5, 199_990]) {
      const other = bytes.slice();
      other[change]!++;
      expect(await printOf(new Blob([other]))).not.toBe(print);
    }
    expect(await printOf(new Blob([bytes.slice(0, 199_999)]))).not.toBe(print);
  });
});
