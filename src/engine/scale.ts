/** Makes pictures smaller. Uses no browser APIs, so every device gets the same dots. */
import type { Pixels } from './pdfium.ts';

/** Pixels as they lie in memory: grey, or blue, green, red and perhaps one byte nobody uses. */
export interface Raster {
  width: number;
  height: number;
  /** Bytes from one row to the next. */
  stride: number;
  channels: 1 | 3 | 4;
  /** Whether red comes first. */
  rgb: boolean;
  data: Uint8Array | Uint8ClampedArray;
}

export const rasterOf = ({ width, height, data }: Pixels): Raster => ({ width, height, stride: width * 4, channels: 4, rgb: true, data });

/** For each new pixel, where its share of the old ones begins and ends, and how much each of them counts. */
function shares(from: number, to: number): { starts: Int32Array; ends: Int32Array; weights: Float32Array; most: number } {
  const step = from / to;
  const most = Math.ceil(step) + 2;
  const [starts, ends, weights] = [new Int32Array(to), new Int32Array(to), new Float32Array(to * most)];
  for (let i = 0; i < to; i++) {
    const [begin, end] = [i * step, Math.min(from, (i + 1) * step)];
    starts[i] = Math.min(from - 1, Math.floor(begin + 1e-6));
    ends[i] = Math.max(starts[i]! + 1, Math.min(from, Math.ceil(end - 1e-6)));
    let sum = 0;
    for (let at = starts[i]!; at < ends[i]!; at++) sum += weights[i * most + at - starts[i]!] = Math.max(0, Math.min(at + 1, end) - Math.max(at, begin));
    for (let at = 0; at < most; at++) weights[i * most + at]! /= sum;
  }
  return { starts, ends, weights, most };
}

/** Every old pixel counts by how much of it falls into a new one, so nothing is skipped and nothing moves. */
export function scaleDown(from: Raster, width: number, height: number): Pixels {
  const { data, stride, channels, rgb } = from;
  const out = new Uint8ClampedArray(width * height * 4);
  const [red, green, blue] = channels === 1 ? [0, 0, 0] : rgb ? [0, 1, 2] : [2, 1, 0];
  if (width === from.width && height === from.height) {
    for (let y = 0, to = 0; y < height; y++) {
      for (let at = y * stride, end = at + width * channels; at < end; at += channels, to += 4) {
        out[to] = data[at + red]!;
        out[to + 1] = data[at + green]!;
        out[to + 2] = data[at + blue]!;
        out[to + 3] = 255;
      }
    }
    return { width, height, data: out };
  }
  const { starts, ends, weights, most } = shares(from.width, width);
  const down = shares(from.height, height);
  // Whole rows are joined first, and each of them only once. That is far less work than going pixel by pixel.
  const [reds, greens, blues] = [new Float32Array(from.width), new Float32Array(from.width), new Float32Array(from.width)] as const;
  for (let y = 0, to = 0; y < height; y++) {
    reds.fill(0);
    greens.fill(0);
    blues.fill(0);
    for (let line = down.starts[y]!; line < down.ends[y]!; line++) {
      const share = down.weights[y * down.most + line - down.starts[y]!]!;
      for (let x = 0, at = line * stride; x < from.width; x++, at += channels) {
        reds[x]! += data[at + red]! * share;
        greens[x]! += data[at + green]! * share;
        blues[x]! += data[at + blue]! * share;
      }
    }
    for (let x = 0; x < width; x++, to += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let at = starts[x]!, weight = x * most; at < ends[x]!; at++, weight++) {
        r += reds[at]! * weights[weight]!;
        g += greens[at]! * weights[weight]!;
        b += blues[at]! * weights[weight]!;
      }
      out[to] = r;
      out[to + 1] = g;
      out[to + 2] = b;
      out[to + 3] = 255;
    }
  }
  return { width, height, data: out };
}
