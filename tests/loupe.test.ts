import { describe, expect, it } from 'vitest';
import type { Turn } from '../src/core/recipe.ts';
import { type Area, between, bigEnough, boxAt, fromScreen, mostZoom, nudge, sharpWidth, toPage, toScreen, where, zoomed, zoomStep } from '../src/ui/loupe.ts';

const TURNS: Turn[] = [0, 90, 180, 270];
const near = (a: Area, b: Area) => (['x', 'y', 'width', 'height'] as const).forEach((k) => expect(a[k]).toBeCloseTo(b[k], 9));

describe('the loupe', () => {
  it('finds the right place on a turned page', () => {
    // Turned right, the top left corner of the page lies at the top right of the screen.
    expect(toPage({ x: 1, y: 0 }, 90)).toEqual({ x: 0, y: 0 });
    expect(toPage({ x: 1, y: 1 }, 180)).toEqual({ x: 0, y: 0 });
    expect(toPage({ x: 0, y: 1 }, 270)).toEqual({ x: 0, y: 0 });
    expect(toPage({ x: 0.2, y: 0.3 }, 0)).toEqual({ x: 0.2, y: 0.3 });
  });

  it('gives a box back unchanged after going to the screen and back', () => {
    const box = { x: 0.1, y: 0.25, width: 0.3, height: 0.05 };
    for (const turn of TURNS) near(fromScreen(toScreen(box, turn), turn), box);
    near(toScreen(box, 90), { x: 0.7, y: 0.1, width: 0.05, height: 0.3 });
  });

  it('draws the same box from any corner, and never outside the page', () => {
    const [a, b] = [{ x: 0.2, y: 0.8 }, { x: 0.6, y: 0.5 }];
    near(between(a, b), between(b, a));
    near(between({ x: -3, y: 0.5 }, { x: 0.25, y: 9 }), { x: 0, y: 0.5, width: 0.25, height: 0.5 });
  });

  it('moves and sizes a box the way the arrows point, whichever way the page lies', () => {
    const step = { width: 0.1, height: 0.1 };
    for (const turn of TURNS) {
      const seen = { x: 0.4, y: 0.4, width: 0.2, height: 0.1 };
      const box = fromScreen(seen, turn);
      near(toScreen(nudge(box, turn, [1, 0], step, false), turn), { ...seen, x: 0.5 });
      near(toScreen(nudge(box, turn, [0, -1], step, false), turn), { ...seen, y: 0.3 });
      near(toScreen(nudge(box, turn, [0, 1], step, true), turn), { ...seen, height: 0.2 });
    }
  });

  it('keeps a box on the page and at least one step wide however long an arrow is held', () => {
    const step = { width: 0.07, height: 0.03 };
    for (const turn of TURNS) {
      for (const way of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        for (const resize of [true, false]) {
          let box: Area = { x: 0.3, y: 0.3, width: 0.2, height: 0.2 };
          for (let i = 0; i < 60; i++) box = nudge(box, turn, way, step, resize);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(1 + 1e-9);
          expect(box.y + box.height).toBeLessThanOrEqual(1 + 1e-9);
          expect(Math.min(box.width, box.height)).toBeGreaterThan(0.02);
        }
      }
    }
  });

  it('ignores a slip of the hand', () => {
    const shown = { width: 600, height: 800 };
    expect(bigEnough({ x: 0, y: 0, width: 0.5, height: 0.001 }, 0, shown)).toBe(false);
    expect(bigEnough({ x: 0, y: 0, width: 0.01, height: 0.01 }, 0, shown)).toBe(true);
  });

  it('says where a box is as the person sees it', () => {
    expect(where({ x: 0, y: 0, width: 0.1, height: 0.5 }, 90)).toBe('50% from the left, 0% from the top, 50% wide, 10% high');
  });

  it('steps through the sizes and stops at both ends', () => {
    expect([zoomStep(1, 1, 6), zoomStep(1.7, 1, 6), zoomStep(1.7, -1, 6), zoomStep(1, -1, 6), zoomStep(6, 1, 6), zoomed(40, 6), zoomed(0.2, 6)]).toEqual([1.5, 2, 1.5, 1, 6, 6, 1]);
    // A page that fits a large window, and one in a window too low to read it.
    expect([mostZoom(1), mostZoom(0.3), mostZoom(0.01)]).toEqual([6, expect.closeTo(17.78, 2), 40]);
    expect(zoomStep(14, 1, mostZoom(0.3))).toBeCloseTo(17.78, 2);
  });

  it('never asks for more pixels than a device can hold', () => {
    for (const [width, height] of [[4000, 5600], [9000, 300], [300, 9000]] as const) {
      const across = sharpWidth({ width, height }, 3, 6_000_000);
      expect((across * across * height) / width).toBeLessThanOrEqual(6_000_000 * 1.02);
      expect(across).toBeGreaterThanOrEqual(32);
    }
  });
});

it('a press means the box it is on, or else the nearest within reach', () => {
  const line = (id: string, top: number) => ({ id, left: 100, top, right: 300, bottom: top + 12 });
  const boxes = [line('one', 100), line('two', 118), line('three', 136)];
  for (const reach of [0, 20]) expect([106, 124, 142].map((y) => boxAt(boxes, 200, y, reach))).toEqual(['one', 'two', 'three']);
  expect(boxAt(boxes, 200, 116, 20)).toBe('two');
  expect(boxAt(boxes, 200, 116, 0)).toBe(null);
  expect([boxAt(boxes, 200, 85, 20), boxAt(boxes, 200, 70, 20)]).toEqual(['one', null]);
  // Of two boxes on top of each other, the later one is seen.
  expect(boxAt([line('under', 100), line('over', 105)], 200, 108, 20)).toBe('over');
});
