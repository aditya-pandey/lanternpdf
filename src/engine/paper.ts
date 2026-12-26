/**
 * Finds the sheet of paper in a photo, without a trained model.
 * Long straight edges are gathered, all fours of them that could be a sheet are weighed against each other, and the sides of the best four are then placed exactly.
 */
import type { Corner, Corners } from '../core/recipe.ts';
import { fromSquare, usable } from './flatten.ts';
import type { Pixels, Size } from './pdfium.ts';
import { rasterOf, scaleDown } from './scale.ts';

/** The longer side of the small copy in which edges are looked for. All lengths below are in its dots. */
const SMALL = 448;
/** An edge counts by how far it stands out from what is usual this near to it. So a faint rim on a white table counts, and the grain of wood does not. */
const AROUND = 14;
/** The most lines taken from each of the two pictures of edges. */
const LINES = 30;
/** Fewer votes than this are no line: about as many dots, or more that are faint. */
const VOTES = 16;
/** Where the photo ends, a side may be there without being seen. It counts as much as a poor edge. */
const BORDER = 0.4;
/** A side needs this much of its length to look like an edge. */
const FAINTEST = 0.25;
/** How far corners may lie outside the photo, and how short a side may be, as shares of its longer side. */
const [OUTSIDE, SHORTEST] = [0.12, 0.09];
/** The fours that are looked at closely. */
const CLOSER = 48;

/** What speaks for a four being the sheet. Each is a mean over the sides, or a sum, or the worst of them. */
interface Marks {
  /** How much of the poorest side is edge. */
  least: number;
  /** Lighter and greyer inside than outside. */
  contrast: number;
  /** Any difference of colour between inside and right outside. */
  apart: number;
  /** The same, but between inside and a little further out: on both sides of a drawn line or a joint between tiles there is none. */
  beyond: number;
  /** The two edges that run on furthest past a corner. Paper stops there, tables and tiles do not. */
  runOn: number;
  /** Both neighbours of a side run on past it: it is a line across the sheet, such as the end of a coloured header. */
  across: number;
  /** The three poorest of the eight ends of sides at the corners. */
  ends: number;
  /** The longest gap in a side. */
  gap: number;
  /** Along the inside of the sides the colour stays the same. */
  steady: number;
  /** A long edge near a side, but askew: the rim of another sheet. */
  askew: number;
  /** The logarithm of its share of the photo. */
  size: number;
  /** Sides that are only the end of the photo. */
  borders: number;
  /** How light it is. */
  light: number;
  /** How strongly coloured the middle one of its places is. */
  colour: number;
}

/** Fitted to 1200 made-up photos of paper from fixtures/photos.ts, so that the right four comes first as often as possible. */
const WEIGHTS: Partial<Marks> = { contrast: 2.3, apart: 6.2, runOn: -2.7, across: -3.7, ends: 2.0, gap: -5.4, steady: 17.7, askew: -2.3, size: 3.5, borders: -1.8, light: 10.7 };
/** Below this the whole photo is the better guess. More is asked where a side would be the end of the photo: mostly, such a page fills it. */
const [PLAUSIBLE, FILLS] = [14, 22];
/** What it takes to be sure. A side that is only the end of the photo is never enough edge. A drawn frame and a joint between tiles have the same colour on both sides, a cup is small, a phone is dark, and the cover of a book is coloured. */
const SURE = { score: 22, ahead: 4, least: 0.5, beyond: 0.15, size: Math.log(0.06), light: 0.25, colour: 0.5 };

const WHOLE: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

const clamp = (x: number, low: number, high: number) => (x < low ? low : x > high ? high : x);
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);

// ---- The small copy, and its edges

/** Red, green and blue on their own, in sixteenths. */
interface Planes extends Size {
  planes: [Int16Array, Int16Array, Int16Array];
}

/** A little softened against noise: each dot counts four times, those beside it twice, those across once. */
function planesOf({ width, height, data }: Pixels): Planes {
  const across = new Int16Array(width * height);
  const planes = [0, 1, 2].map((n) => {
    for (let y = 0, at = 0; y < height; y++) {
      for (let x = 0; x < width; x++, at++) across[at] = data[(x ? at - 1 : at) * 4 + n]! + 2 * data[at * 4 + n]! + data[(x < width - 1 ? at + 1 : at) * 4 + n]!;
    }
    const plane = new Int16Array(across.length);
    for (let at = 0; at < plane.length; at++) plane[at] = across[at < width ? at : at - width]! + 2 * across[at]! + across[at + width < plane.length ? at + width : at]!;
    return plane;
  });
  return { width, height, planes: planes as Planes['planes'] };
}

/** Every dot becomes the larger (or the smaller) of itself and the one `step` further on, within runs of `run` dots. */
function pass(from: Int16Array, to: Int16Array, step: number, run: number, larger: boolean): void {
  for (let start = 0; start < from.length; start += run) {
    const end = start + run - step;
    for (let i = start; i < end; i++) {
      const a = from[i]!;
      const b = from[i + step]!;
      to[i] = a > b === larger ? a : b;
    }
    for (let i = Math.max(start, end); i < start + run; i++) to[i] = from[i]!;
  }
}

/** The same picture without anything dark that is less than seven dots wide: letters and thin lines go, edges stay where they are. */
function withoutInk({ width, height, planes }: Planes): Planes {
  const all = width * height;
  const [a, b] = [new Int16Array(all), new Int16Array(all)];
  /** Three passes see seven dots: one further on, then two more, then three more. */
  const seven = (from: Int16Array, to: Int16Array, larger: boolean) => {
    pass(from, a, 1, width, larger);
    pass(a, b, 2, width, larger);
    pass(b, a, 3, width, larger);
    pass(a, b, width, all, larger);
    pass(b, a, 2 * width, all, larger);
    pass(a, to, 3 * width, all, larger);
  };
  const closed = planes.map((plane) => {
    const out = new Int16Array(all);
    seven(plane, out, true);
    // Back again the other way, so nothing has moved in the end.
    out.reverse();
    seven(out, out, false);
    return out.reverse();
  });
  return { width, height, planes: closed as Planes['planes'] };
}

/** For each dot the mean of the square around it. */
function meansOf(values: Float32Array, width: number, height: number): Float32Array {
  const wide = width + 1;
  const sums = new Float64Array(wide * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += values[y * width + x]!;
      sums[(y + 1) * wide + x + 1] = sums[y * wide + x + 1]! + row;
    }
  }
  const out = new Float32Array(values.length);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - AROUND);
    const bottom = Math.min(height, y + AROUND + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - AROUND);
      const right = Math.min(width, x + AROUND + 1);
      const sum = sums[bottom * wide + right]! - sums[top * wide + right]! - sums[bottom * wide + left]! + sums[top * wide + left]!;
      out[y * width + x] = sum / ((bottom - top) * (right - left));
    }
  }
  return out;
}

interface Edges {
  /** From 0 to 1, and more than 0 only on the ridge of an edge. */
  strength: Float32Array;
  /** The direction in which the colour changes, one long. */
  nx: Float32Array;
  ny: Float32Array;
  /** The same for the dots that have an edge, one after another and counted from the middle of the photo: x, y, nx, ny, strength. */
  dots: Float32Array;
}

function edgesOf({ width, height, planes }: Planes): Edges {
  const all = width * height;
  const [steep, roots, nx, ny, strength] = [new Float32Array(all), new Float32Array(all), new Float32Array(all), new Float32Array(all), new Float32Array(all)];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1, at = y * width + 1; x < width - 1; x++, at++) {
      let most = 0;
      let bestAcross = 0;
      let bestDown = 0;
      for (let n = 0; n < 3; n++) {
        const plane = planes[n]!;
        // Sobel's way: straight across counts twice, the diagonals once.
        const falling = plane[at + width + 1]! - plane[at - width - 1]!;
        const rising = plane[at - width + 1]! - plane[at + width - 1]!;
        const across = falling + rising + 2 * (plane[at + 1]! - plane[at - 1]!);
        const down = falling - rising + 2 * (plane[at + width]! - plane[at - width]!);
        const square = across * across + down * down;
        if (square <= most) continue;
        most = square;
        bestAcross = across;
        bestDown = down;
      }
      // Eight times the change from one dot to the next, in sixteenths.
      steep[at] = Math.sqrt(most) / 128;
      roots[at] = Math.sqrt(steep[at]!);
      nx[at] = bestAcross / 128;
      ny[at] = bestDown / 128;
    }
  }
  // Roots keep one strong edge from drowning the faint ones beside it.
  const usual = meansOf(roots, width, height);
  const noise = Float32Array.from({ length: 2000 }, (_, i) => steep[Math.floor((i / 2000) * all)]!).sort()[1000]!;
  const dots = new Float32Array(all * 5);
  let end = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1, at = y * width + 1; x < width - 1; x++, at++) {
      const here = steep[at]!;
      if (!here) continue;
      const ux = nx[at]! / here;
      const uy = ny[at]! / here;
      const next = Math.abs(ux) > 0.924 ? 1 : Math.abs(uy) > 0.924 ? width : ux * uy > 0 ? width + 1 : width - 1;
      if (here < steep[at - next]! || here <= steep[at + next]!) continue;
      const s = (here / (1.2 * usual[at]! * usual[at]! + 0.35 + 0.7 * noise) - 1) / 2;
      if (s <= 0) continue;
      strength[at] = Math.min(1, s);
      nx[at] = ux;
      ny[at] = uy;
      dots[end++] = x + 0.5 - width / 2;
      dots[end++] = y + 0.5 - height / 2;
      dots[end++] = ux;
      dots[end++] = uy;
      dots[end++] = strength[at]!;
    }
  }
  return { strength, nx, ny, dots: dots.slice(0, end) };
}

// ---- Straight lines

/** All places where x * nx + y * ny is `off`, counted from the middle of the photo. */
interface Line {
  nx: number;
  ny: number;
  off: number;
  /** The end of the photo, not an edge in it. */
  border: boolean;
}

/** Each dot of an edge votes for the lines through it that run its way. The lines with the most votes, as far as they are not in `known`. */
function linesOf({ dots }: Edges, { width, height }: Size, known: Line[]): Line[] {
  const half = Math.ceil(Math.hypot(width, height) / 2) + 2;
  const wide = 2 * half + 1;
  const [cos, sin] = [Math.cos, Math.sin].map((f) => Float32Array.from({ length: 180 }, (_, d) => f((d * Math.PI) / 180))) as [Float32Array, Float32Array];
  const votes = new Float32Array(180 * wide);
  for (let i = 0; i < dots.length; i += 5) {
    const x = dots[i]!;
    const y = dots[i + 1]!;
    const strength = dots[i + 4]!;
    if (strength < 0.15) continue;
    const way = Math.round((Math.atan2(dots[i + 3]!, dots[i + 2]!) * 180) / Math.PI) + 180;
    for (let k = -2; k <= 2; k++) {
      const d = (way + k) % 180;
      votes[d * wide + half + Math.round(x * cos[d]! + y * sin[d]!)]! += strength;
    }
  }
  const sums = new Float32Array(votes.length);
  for (let i = 1; i < votes.length - 1; i++) sums[i] = 0.7 * votes[i - 1]! + votes[i]! + 0.7 * votes[i + 1]!;
  /** No neighbour has more votes. Past 180 degrees the table goes on upside down. */
  const top = (d: number, r: number, most: number) => {
    for (let e = d - 2; e <= d + 2; e++) {
      const over = e < 0 || e > 179;
      const row = ((e + 180) % 180) * wide;
      for (let s = r - 2; s <= r + 2; s++) {
        const other = sums[row + (over ? wide - 1 - s : s)]!;
        if (other > most || (other === most && (e < d || (e === d && s < r)))) return false;
      }
    }
    return true;
  };
  const peaks: { d: number; r: number; most: number }[] = [];
  for (let d = 0; d < 180; d++) {
    for (let r = 2; r < wide - 2; r++) {
      const most = sums[d * wide + r]!;
      if (most >= VOTES && top(d, r, most)) peaks.push({ d, r, most });
    }
  }
  peaks.sort((a, b) => b.most - a.most);
  const found: Line[] = [];
  for (const { d, r } of peaks) {
    if (found.length >= LINES) break;
    let line: Line = { nx: cos[d]!, ny: sin[d]!, off: r - half, border: false };
    for (const reach of [2.5, 1.5]) line = through(line, dots, reach);
    const same = (other: Line) => {
      const turned = line.nx * other.nx + line.ny * other.ny;
      return Math.abs(turned) > 0.9997 && Math.abs(line.off - Math.sign(turned) * other.off) < 1.6;
    };
    if (!known.some(same) && !found.some(same)) found.push(line);
  }
  return found;
}

/** The line laid as well as possible through the edges that lie within `reach` of it. */
function through(line: Line, dots: Float32Array, reach: number): Line {
  const { nx, ny, off } = line;
  let [n, sx, sy, sxx, syy, sxy] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < dots.length; i += 5) {
    const x = dots[i]!;
    const y = dots[i + 1]!;
    if (Math.abs(x * nx + y * ny - off) > reach || Math.abs(dots[i + 2]! * nx + dots[i + 3]! * ny) < 0.96) continue;
    const s = dots[i + 4]!;
    n += s;
    sx += s * x;
    sy += s * y;
    sxx += s * x * x;
    syy += s * y * y;
    sxy += s * x * y;
  }
  if (n < VOTES / 2) return line;
  const [mx, my] = [sx / n, sy / n];
  const turn = 0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - syy / n + my * my) + Math.PI / 2;
  const way = Math.cos(turn) * nx + Math.sin(turn) * ny < 0 ? -1 : 1;
  const [ux, uy] = [way * Math.cos(turn), way * Math.sin(turn)];
  return { nx: ux, ny: uy, off: mx * ux + my * uy, border: false };
}

/** What a line meets on its way through the photo, as running sums. So any piece of it is known at once. */
interface Track extends Line {
  /** Dots inside the photo. */
  seen: Float32Array;
  /** How much of an edge there is. */
  support: Float32Array;
  /** How much lighter and greyer it is on the side that nx and ny point to. */
  contrast: Float32Array;
}

function trackOf(line: Line, maps: Edges[], light: Float32Array, { width, height }: Size): Track {
  const { nx, ny, off, border } = line;
  const half = halfOf({ width, height });
  const [seen, support, contrast] = [new Float32Array(2 * half + 2), new Float32Array(2 * half + 2), new Float32Array(2 * half + 2)];
  for (let i = 0; i <= 2 * half; i++) {
    const x = width / 2 + nx * off - ny * (i - half);
    const y = height / 2 + ny * off + nx * (i - half);
    seen[i + 1] = seen[i]!;
    support[i + 1] = support[i]!;
    contrast[i + 1] = contrast[i]!;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    seen[i + 1]! += 1;
    if (border) {
      support[i + 1]! += BORDER;
      continue;
    }
    let best = 0;
    for (let o = -2; o <= 2; o++) {
      const px = Math.floor(x + nx * o);
      const py = Math.floor(y + ny * o);
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const at = py * width + px;
      for (const map of maps) if (map.strength[at]! > best && Math.abs(map.nx[at]! * nx + map.ny[at]! * ny) > 0.93) best = map.strength[at]!;
    }
    support[i + 1]! += best;
    const near = (d: number) => light[clamp(Math.floor(y + ny * d), 0, height - 1) * width + clamp(Math.floor(x + nx * d), 0, width - 1)]!;
    contrast[i + 1]! += lighter(near(5), near(-5));
  }
  return { ...line, seen, support, contrast };
}

const halfOf = ({ width, height }: Size) => Math.ceil(Math.hypot(width, height) / 2) + 1;
/** From -1 to 1, and the same in shade and in bright light. */
const lighter = (a: number, b: number) => clamp((4 * (a - b)) / (a + b + 16), -1, 1);
/** The part of a running sum between two places on the line, counted from its middle. */
const piece = (sums: Float32Array, from: number, to: number) => {
  const half = sums.length / 2 - 1;
  return sums[clamp(Math.round(to) + half, 0, sums.length - 1)]! - sums[clamp(Math.round(from) + half, 0, sums.length - 1)]!;
};
const along = ({ nx, ny }: Line, { x, y }: Corner) => nx * y - ny * x;

// ---- Fours of lines

interface Four {
  /** Clockwise. Counted from the middle of the photo. */
  corners: [Corner, Corner, Corner, Corner];
  /** The line under each side. The first side goes from the first corner to the second. */
  sides: [Track, Track, Track, Track];
  borders: number;
  /** Share of the photo. */
  share: number;
  score: number;
}

/** All fours that could be a sheet, the likeliest first. This only sorts out the hopeless ones, by what the running sums tell. */
function foursOf(tracks: Track[], { width, height }: Size): Four[] {
  const count = tracks.length;
  const long = Math.max(width, height);
  // Where every two lines cross: the place, and how far along the first of them.
  const [xs, ys, at] = [new Float32Array(count * count), new Float32Array(count * count), new Float32Array(count * count).fill(NaN)];
  const [first, second]: [number[], number[]] = [[], []];
  tracks.forEach((a, i) =>
    tracks.forEach((b, k) => {
      if (k > i && Math.abs(a.nx * b.nx + a.ny * b.ny) > 0.7) {
        first.push(i);
        second.push(k);
      }
      const cross = a.nx * b.ny - a.ny * b.nx;
      if (Math.abs(cross) < 0.64) return;
      const place = { x: (a.off * b.ny - b.off * a.ny) / cross, y: (a.nx * b.off - b.nx * a.off) / cross };
      if (Math.abs(place.x) > width / 2 + OUTSIDE * long || Math.abs(place.y) > height / 2 + OUTSIDE * long) return;
      xs[i * count + k] = place.x;
      ys[i * count + k] = place.y;
      at[i * count + k] = along(a, place);
    }),
  );
  // What each line is worth as a side between every pair that could be its neighbours.
  const pairs = first.length;
  const [support, contrast, runOn] = [new Float32Array(count * pairs).fill(-1), new Float32Array(count * pairs), new Float32Array(count * pairs)];
  tracks.forEach((track, i) => {
    for (let p = 0; p < pairs; p++) {
      const [a, b] = [at[i * count + first[p]!]!, at[i * count + second[p]!]!];
      const [from, to] = [Math.min(a, b), Math.max(a, b)];
      if (!(to - from > SHORTEST * long)) continue;
      const seen = piece(track.seen, from, to);
      const share = piece(track.support, from, to) / seen;
      if (seen < 0.6 * (to - from) || share < FAINTEST) continue;
      support[i * pairs + p] = share;
      contrast[i * pairs + p] = piece(track.contrast, from, to) / seen;
      if (track.border) continue;
      const arm = armOf(to - from);
      runOn[i * pairs + p] = (piece(track.support, from - 4 - arm, from - 4) + piece(track.support, to + 4, to + 4 + arm)) / arm;
    }
  });

  const fours: { p: number; q: number; share: number; score: number }[] = [];
  let bar = -Infinity;
  const [x, y] = [new Float64Array(4), new Float64Array(4)];
  for (let p = 0; p < pairs; p++) {
    const i = first[p]!;
    const j = second[p]!;
    for (let q = p + 1; q < pairs; q++) {
      const k = first[q]!;
      const l = second[q]!;
      const si = support[i * pairs + q]!;
      const sj = support[j * pairs + q]!;
      const sk = support[k * pairs + p]!;
      const sl = support[l * pairs + p]!;
      if (si < 0 || sj < 0 || sk < 0 || sl < 0) continue;
      const borders = +tracks[i]!.border + +tracks[j]!.border + +tracks[k]!.border + +tracks[l]!.border;
      if (borders > 2) continue;
      x[0] = xs[i * count + k]!;
      y[0] = ys[i * count + k]!;
      x[1] = xs[j * count + k]!;
      y[1] = ys[j * count + k]!;
      x[2] = xs[j * count + l]!;
      y[2] = ys[j * count + l]!;
      x[3] = xs[i * count + l]!;
      y[3] = ys[i * count + l]!;
      let area = 0;
      let bends = 0;
      for (let a = 0; a < 4; a++) {
        const b = (a + 1) & 3;
        const c = (a + 2) & 3;
        area += (x[a]! * y[b]! - x[b]! * y[a]!) / 2;
        bends += Math.sign((x[b]! - x[a]!) * (y[c]! - y[b]!) - (y[b]! - y[a]!) * (x[c]! - x[b]!));
      }
      const share = Math.abs(area) / (width * height);
      if (Math.abs(bends) !== 4 || share < 0.02) continue;
      // The contrast of a line counts towards the side on which the opposite corner lies.
      const towards = (n: number, corner: number) => (tracks[n]!.nx * x[corner]! + tracks[n]!.ny * y[corner]! > tracks[n]!.off ? 1 : -1);
      const inside = contrast[i * pairs + q]! * towards(i, 1) + contrast[j * pairs + q]! * towards(j, 0) + contrast[k * pairs + p]! * towards(k, 2) + contrast[l * pairs + p]! * towards(l, 0);
      const on = runOn[i * pairs + q]! + runOn[j * pairs + q]! + runOn[k * pairs + p]! + runOn[l * pairs + p]!;
      const score = (si + sj + sk + sl) / 4 + 0.6 * Math.min(si, sj, sk, sl) + 0.09 * inside - 0.15 * on + 0.12 * Math.log(Math.min(1, share)) - 0.05 * borders;
      if (score <= bar) continue;
      fours.push({ p, q, share, score });
      if (fours.length < 800) continue;
      fours.sort((a, b) => b.score - a.score);
      fours.length = 400;
      bar = fours[399]!.score;
    }
  }
  return fours
    .sort((a, b) => b.score - a.score)
    .map(({ p, q, share, score }) => {
      const [i, j, k, l] = [first[p]!, second[p]!, first[q]!, second[q]!];
      const corner = (a: number, b: number) => ({ x: xs[a * count + b]!, y: ys[a * count + b]! });
      const corners: Four['corners'] = [corner(i, k), corner(j, k), corner(j, l), corner(i, l)];
      const [a, b, c] = corners;
      const clockwise = (b.x - a.x) * (c.y - b.y) > (b.y - a.y) * (c.x - b.x);
      const order = clockwise ? [k, j, l, i] : [l, j, k, i];
      const sides = order.map((n) => tracks[n]!) as Four['sides'];
      return { corners: clockwise ? corners : (corners.reverse() as Four['corners']), sides, borders: sides.filter((s) => s.border).length, share, score };
    });
}

/** How far past a corner it is looked whether an edge runs on. */
const armOf = (length: number) => clamp(0.12 * length, 8, 26);

/** Whether each corner of one lies near a corner of the other. */
const alike = (a: Four, b: Four, near: number) =>
  [0, 1, 2, 3].some((turn) => a.corners.every(({ x, y }, n) => Math.abs(x - b.corners[(n + turn) & 3]!.x) + Math.abs(y - b.corners[(n + turn) & 3]!.y) < near));

function marksOf({ corners, sides, borders, share }: Four, { width, height, planes: [red, green, blue] }: Planes, light: Float32Array, tracks: Track[]): Marks {
  const dot = (x: number, y: number) => {
    const [column, row] = [Math.floor(x + width / 2), Math.floor(y + height / 2)];
    return column < 0 || row < 0 || column >= width || row >= height ? -1 : row * width + column;
  };
  const differ = (a: number, b: number) => Math.max(Math.abs(red[a]! - red[b]!), Math.abs(green[a]! - green[b]!), Math.abs(blue[a]! - blue[b]!)) / (green[a]! + green[b]! + 256);

  const [a, b, c, d] = corners;
  const [within, tints]: [number[], number[]] = [[], []];
  for (let v = 1 / 16; v < 1; v += 1 / 16) {
    for (let u = 1 / 16; u < 1; u += 1 / 16) {
      const at = dot((a.x * (1 - u) + b.x * u) * (1 - v) + (d.x * (1 - u) + c.x * u) * v, (a.y * (1 - u) + b.y * u) * (1 - v) + (d.y * (1 - u) + c.y * u) * v);
      if (at < 0) continue;
      const most = Math.max(red[at]!, green[at]!, blue[at]!);
      within.push(light[at]!);
      tints.push((most - Math.min(red[at]!, green[at]!, blue[at]!)) / (most + 256));
    }
  }
  /** The value that this share of the list does not reach. */
  const rank = (list: number[], share: number) => list.sort((a, b) => a - b)[Math.floor(list.length * share)] ?? 0;

  const [support, contrast, apart, beyond, ends, runs, gaps]: number[][] = [[], [], [], [], [], [], []];
  let [steps, same] = [0, 0];
  corners.forEach((from, n) => {
    const side = sides[n]!;
    if (side.border) {
      support!.push(BORDER);
      contrast!.push(0);
      apart!.push(0);
      beyond!.push(0);
      ends!.push(BORDER, BORDER);
      runs!.push(0, 0);
      return;
    }
    const to = corners[(n + 1) & 3]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    // The corners go round clockwise, so this points inside.
    const [nx, ny] = [(from.y - to.y) / length, (to.x - from.x) / length];
    let [count, lightness, colour, further, last] = [0, 0, 0, 0, -1];
    for (let s = 0.0125; s < 1; s += 0.025) {
      const [x, y] = [from.x + (to.x - from.x) * s, from.y + (to.y - from.y) * s];
      const [inner, outer] = [dot(x + 4 * nx, y + 4 * ny), dot(x - 4 * nx, y - 4 * ny)];
      if (inner < 0 || outer < 0) continue;
      count++;
      lightness += lighter(light[inner]!, light[outer]!);
      colour += clamp(12 * differ(inner, outer) - 0.18, 0, 1);
      const far = dot(x - 10 * nx, y - 10 * ny);
      further += clamp(12 * differ(inner, far < 0 ? outer : far) - 0.18, 0, 1);
      if (last >= 0) steps++;
      if (last >= 0 && differ(inner, last) < 0.03) same++;
      last = inner;
    }
    contrast!.push(lightness / Math.max(1, count));
    apart!.push(colour / Math.max(1, count));
    beyond!.push(further / Math.max(1, count));

    const [start, end] = [along(side, from), along(side, to)];
    const [low, high] = [Math.min(start, end), Math.max(start, end)];
    support!.push(piece(side.support, low, high) / Math.max(1, piece(side.seen, low, high)));
    let [gap, widest] = [0, 0];
    for (let t = low; t + 4 <= high; t += 4) {
      gap = piece(side.seen, t, t + 4) > 2 && piece(side.support, t, t + 4) < 1 ? gap + 4 : 0;
      widest = Math.max(widest, gap);
    }
    gaps!.push(widest / length);
    const arm = armOf(length);
    const part = (t: number) => (piece(side.seen, t, t + arm) < 4 ? BORDER : piece(side.support, t, t + arm) / piece(side.seen, t, t + arm));
    ends!.push(part(low + 2), part(high - 2 - arm));
    // First what lies beyond the first corner, then beyond the second.
    const past = [piece(side.support, low - 4 - arm, low - 4) / arm, piece(side.support, high + 4, high + 4 + arm) / arm];
    runs!.push(...(start < end ? past : past.reverse()));
  });
  const across = Math.max(...[0, 1, 2, 3].map((n) => Math.min(runs![((n + 3) & 3) * 2 + 1]!, runs![((n + 1) & 3) * 2]!)));
  const down = (list: number[]) => [...list].sort((a, b) => b - a);
  const poor = down(ends!).reverse();
  const run = down(runs!);
  return {
    least: Math.min(...support!), contrast: mean(contrast!), apart: mean(apart!), beyond: mean(beyond!),
    runOn: run[0]! + run[1]!, across, ends: poor[0]! + poor[1]! + poor[2]!, gap: Math.max(0, ...gaps!),
    steady: same / Math.max(1, steps), askew: askewIn(corners, sides, tracks), size: Math.log(Math.min(1, share)), borders,
    light: rank(within, 0.7) / 255, colour: rank(tints, 0.5),
  };
}

/** How much of an edge the clearest line is that crosses the whole four near one side without running along with it, as the rim of a second sheet does. */
function askewIn(corners: Four['corners'], sides: Four['sides'], tracks: Track[]): number {
  const [a, b, c, d, e, f, g, h, i] = fromSquare(corners);
  const back = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d] as const;
  let most = 0;
  for (const track of tracks) {
    if (track.border || sides.includes(track)) continue;
    for (const n of [0, 1] as const) {
      // Where it meets two opposite sides. Laid flat, a line of the sheet itself meets both at the same height.
      const [one, two] = [sides[n], sides[n + 2]!].map((side) => {
        const cross = track.nx * side!.ny - track.ny * side!.nx;
        const spot = { x: (track.off * side!.ny - side!.off * track.ny) / cross, y: (track.nx * side!.off - side!.nx * track.off) / cross };
        const [x, y] = [back[n * 3]! * spot.x + back[n * 3 + 1]! * spot.y + back[n * 3 + 2]!, back[6] * spot.x + back[7] * spot.y + back[8]];
        return { t: along(track, spot), height: Math.abs(cross) < 0.64 ? NaN : x / y };
      }) as [{ t: number; height: number }, { t: number; height: number }];
      const [low, high] = [Math.min(one.height, two.height), Math.max(one.height, two.height)];
      // It has to be near one of the other two sides, and inside.
      if (!(low >= -0.02 && high <= 1.02 && high - low > 0.03) || (low > 0.3 && high < 0.7)) continue;
      const [from, to] = [Math.min(one.t, two.t) + 3, Math.max(one.t, two.t) - 3];
      most = Math.max(most, piece(track.support, from, to) / Math.max(1, piece(track.seen, from, to)));
    }
  }
  return most;
}

// ---- The exact place

/** Moves every side to the strongest edge near it, in the photo as it was given. */
function placed({ width, height, data }: Pixels, corners: Corner[], scale: number): Corner[] {
  const reach = Math.ceil(3 * scale);
  const offsets = 2 * reach + 1;
  const profile = new Float32Array((offsets + 2) * 3);
  const sides = corners.map((from, n) => {
    const to = corners[(n + 1) & 3]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const [tx, ty] = [(to.x - from.x) / length, (to.y - from.y) / length];
    const steps = clamp(Math.round(length / 4), 12, 90);
    const pull = new Float32Array(steps * offsets);
    let known = 0;
    for (let s = 0; s < steps; s++) {
      // A line of colours straight across the side, each mixed from three beside each other.
      const middle = (0.03 + (0.94 * (s + 0.5)) / steps) * length;
      profile.fill(0);
      let whole = true;
      for (let o = 0; o < offsets + 2 && whole; o++) {
        for (let k = -1.5; k <= 1.5; k += 1.5) {
          const x = from.x + tx * (middle + k) - ty * (o - reach - 1) - 0.5;
          const y = from.y + ty * (middle + k) + tx * (o - reach - 1) - 0.5;
          const left = Math.floor(x);
          const top = Math.floor(y);
          if (left < 0 || top < 0 || left >= width - 1 || top >= height - 1) {
            whole = false;
            break;
          }
          const at = (top * width + left) * 4;
          const below = at + width * 4;
          for (let c = 0; c < 3; c++) {
            const upper = data[at + c]! + (data[at + 4 + c]! - data[at + c]!) * (x - left);
            const lower = data[below + c]! + (data[below + 4 + c]! - data[below + c]!) * (x - left);
            profile[o * 3 + c]! += (upper + (lower - upper) * (y - top)) / 3;
          }
        }
      }
      if (!whole) continue;
      known++;
      let most = 0;
      for (let o = 0; o < offsets; o++) {
        let [step, sum] = [0, 0];
        for (let c = 0; c < 3; c++) {
          const change = profile[(o + 2) * 3 + c]! - profile[o * 3 + c]!;
          sum += change;
          step = Math.max(step, Math.abs(change));
        }
        // Beside a rim of shadow, paper begins where it gets lighter and not where the shadow does.
        most = Math.max(most, (pull[s * offsets + o] = sum < 0 ? 0.6 * step : step));
      }
      // Each place along the side has the same say, unless there is hardly anything to see.
      for (let o = 0; o < offsets; o++) pull[s * offsets + o]! /= most + 6;
    }
    const [first, last] = known < 6 ? [0, 0] : curveOf(pull, steps, offsets, scale);
    const a = { x: from.x - ty * first, y: from.y + tx * first };
    return { a, x: to.x - ty * last - a.x, y: to.y + tx * last - a.y };
  });
  return corners.map((corner, n) => {
    const [one, two] = [sides[(n + 3) & 3]!, sides[n]!];
    const cross = one.x * two.y - one.y * two.x;
    if (Math.abs(cross) < 1e-6) return corner;
    const t = ((two.a.x - one.a.x) * two.y - (two.a.y - one.a.y) * two.x) / cross;
    return { x: one.a.x + one.x * t, y: one.a.y + one.y * t };
  });
}

/** Lays a slight curve through the strongest pulls, looking closer each time. Paper is seldom quite straight, and what counts are its ends. */
function curveOf(pull: Float32Array, steps: number, offsets: number, scale: number): [number, number] {
  let [p, q, r] = [0, 0, 0];
  for (const width of [2.2, 1.2, 0.7, 0.7]) {
    const sums = new Float64Array(5);
    const wants = new Float64Array(3);
    for (let s = 0; s < steps; s++) {
      const t = 0.94 * ((2 * (s + 0.5)) / steps - 1);
      const expected = p + q * t + r * t * t;
      for (let o = 0; o < offsets; o++) {
        const off = o - (offsets - 1) / 2;
        const strong = pull[s * offsets + o]!;
        let share = strong * strong * Math.exp(-((off - expected) ** 2) / (2 * (width * scale) ** 2));
        for (let n = 0; n < 5; n++, share *= t) {
          sums[n]! += share;
          if (n < 3) wants[n]! += share * off;
        }
      }
    }
    const [s0, s1, s2, s3, s4] = sums as unknown as [number, number, number, number, number];
    if (s0 < 1e-6) break;
    // The additions keep it straight where little is known.
    const rows = [[s0, s1, s2], [s1, s2 + 0.01 * s0, s3], [s2, s3, s4 + 0.05 * s0]] as [Row, Row, Row];
    const all = volume(rows);
    [p, q, r] = [0, 1, 2].map((n) => volume(rows.map((row, i) => row.map((v, j) => (j === n ? wants[i]! : v))) as [Row, Row, Row]) / all) as Row;
  }
  return [p - q + r, p + q + r];
}
type Row = [number, number, number];
const volume = ([[a, b, c], [d, e, f], [g, h, i]]: [Row, Row, Row]) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);

/** Named as somebody looking at the photo would: the top is the side that runs most nearly from left to right. */
function named(corners: Corner[]): Corner[] {
  const level = (n: number) => {
    const [a, b, c, d] = [0, 1, 2, 3].map((i) => corners[(n + i) & 3]!) as [Corner, Corner, Corner, Corner];
    return (b.x - a.x + c.x - d.x) / Math.hypot(b.x - a.x + c.x - d.x, b.y - a.y + c.y - d.y);
  };
  const first = [0, 1, 2, 3].reduce((best, n) => (level(n) > level(best) ? n : best));
  return [0, 1, 2, 3].map((i) => corners[(first + i) & 3]!);
}

// ---- Together

/** The likeliest fours, the best first, with what speaks for them. Corners are fractions of the photo. */
export function guesses(photo: Pixels, small: Size): { four: Four; marks: Marks; score: number }[] {
  const plain = planesOf(scaleDown(rasterOf(photo), small.width, small.height));
  const clear = withoutInk(plain);
  // Without ink the sheet stands out from its text. A thin rim of shadow is only in the plain picture.
  const maps = [edgesOf(clear), edgesOf(plain)] as const;
  const [red, green, blue] = clear.planes;
  /** Paper is light and has little colour, so the weakest of the three colours says most. */
  const light = Float32Array.from(red, (r, i) => (0.5 * Math.min(r, green[i]!, blue[i]!) + 0.15 * r + 0.3 * green[i]! + 0.05 * blue[i]!) / 16);
  const bold = linesOf(maps[0], small, []);
  const lines = [...bold, ...linesOf(maps[1], small, bold)];
  for (const way of [-0.5, 0.5]) lines.push({ nx: 1, ny: 0, off: way * (small.width - 1), border: true }, { nx: 0, ny: 1, off: way * (small.height - 1), border: true });
  const tracks = lines.map((line) => trackOf(line, [...maps], light, small));

  const chosen: Four[] = [];
  const near = 0.024 * Math.max(small.width, small.height);
  for (const four of foursOf(tracks, small)) {
    if (chosen.length === CLOSER) break;
    if (!chosen.some((other) => alike(four, other, near))) chosen.push(four);
  }
  return chosen
    .map((four) => {
      const marks = marksOf(four, clear, light, tracks);
      return { four, marks, score: Object.entries(WEIGHTS).reduce((sum, [name, weight]) => sum + weight * marks[name as keyof Marks], 0) };
    })
    .sort((a, b) => b.score - a.score);
}

/** `photo` is at most 1000 pixels on its longer side. Unless it is sure, the corners are only a first guess, or the whole photo. */
export function findPaper(photo: Pixels): { corners: Corners; sure: boolean } {
  const scale = Math.max(1, Math.max(photo.width, photo.height) / SMALL);
  const small = { width: Math.round(photo.width / scale), height: Math.round(photo.height / scale) };
  if (Math.min(small.width, small.height) < 32) return { corners: WHOLE, sure: false };
  const [best, ...others] = guesses(photo, small);
  if (!best || best.score < (best.marks.borders ? FILLS : PLAUSIBLE)) return { corners: WHOLE, sure: false };

  const rough = named(best.four.corners).map(({ x, y }) => ({ x: (x / small.width + 0.5) * photo.width, y: (y / small.height + 0.5) * photo.height }));
  const share = ({ x, y }: Corner) => ({ x: x / photo.width, y: y / photo.height });
  const corners = placed(photo, rough, scale).map(share) as Corners;
  if (!usable(corners, photo)) return { corners: WHOLE, sure: false };
  // A second guess that is nearly as good and lies elsewhere means that nobody can be sure.
  const rival = others.find(({ four }) => !alike(four, best.four, 0.08 * Math.max(small.width, small.height)));
  const ahead = best.score - (rival?.score ?? -Infinity);
  const { least, contrast, beyond, runOn, across, size, light, colour } = best.marks;
  // A side with edges running on past both its ends may be where a coloured header ends, on a table much like the header.
  const header = across > 0.1 && runOn > 0.8;
  // The same white on both sides: a frame printed on the page looks like this, on a white table.
  const frame = contrast < 0.1 && beyond < 0.25;
  const sure = !header && !frame && best.score > SURE.score && ahead > SURE.ahead && least > SURE.least && beyond > SURE.beyond && size > SURE.size && light > SURE.light && colour < SURE.colour;
  return { corners, sure };
}
