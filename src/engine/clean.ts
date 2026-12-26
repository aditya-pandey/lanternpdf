/**
 * Cleans a page that has been laid flat: even light on white paper, in colour, in grey, or in black and white.
 *
 * The page is looked at in small cells. Cells that belong together form areas, and each area is judged as a whole: paper, or something printed.
 * The light is what falls on the paper. Under a photo or a bar it follows from the paper around it, so they are neither bleached nor patchy.
 * Everything is measured in shares of the page and not in dots, so a preview looks like the page itself.
 */
import type { Pixels } from './pdfium.ts';

/** One number for each cell. */
type Plane = Float32Array<ArrayBuffer>;
type Colours = [Plane, Plane, Plane];

/** Cells along each side of a square page. Fine enough to follow the edge of a shadow, coarse enough to hold a letter. */
const CELLS = 270;
/** Rows of dots to look at in each cell. */
const ENOUGH_ROWS = 5;
/** Shades of a histogram: four of the 256 fall together. */
const SHADES = 64;
/** Print that fills less than half of a window of this many cells each way does not count as ground. */
const GROUND = 4;
/** Cells side by side belong together when they differ by less than this share, and a little for noise. */
const [STEP, NOISE] = [0.045, 2];
/** Smaller shares of the page are not judged on their own. Up to the second they are if they look like a shaded field of a form. */
const [SMALLEST, SMALL] = [0.0003, 0.0015];
/** Paper has at least this share of the page, or there is none. */
const ENOUGH = 0.01;
/** The best paper of a page is at least this bright. Words on it are a good sign, so darker paper is then believed. */
const [BRIGHT, BRIGHT_WITH_WORDS] = [90, 45];
/** Lamps and old paper are yellow, down to this share of blue for red. Any other tint as strong as the second is a colour and not light. */
const [WARM, TINTED] = [0.42, 0.68];
/** Light on paper, even on crumpled paper, usually bends by less than this share within a few cells. Clouds and water bend it more. */
const ROUGH = 0.01;
/** Nothing is lifted further than if this share of the best light fell on it. A darker area is print. */
const DARKEST = 0.28;
/** How many cells the soft edge of a shadow may be wide between two areas. */
const EDGE = 10;
/** Shadows of things that are held over the page have an edge at least this many cells wide. */
const SOFT = 3;
/** Paper is white from this share of its light on, and with much noise a little earlier. */
const [WHITE, WHITE_WITH_NOISE] = [0.93, 0.86];
/** How much darker black ink becomes. */
const DEEPER = 0.35;
/** Where a shadow ends, each cell is split into this many each way. */
const FINER = 4;
/** Strokes up to twice the first wide, in those parts of cells, do not hide the light there. What is left of a letter goes when it fills less than half of a window of the second. */
const [STROKE, LETTER] = [6, 8];
/**
 * In black and white, print is at least this much darker than its ground: a share of how dark print on this page usually is, between two bounds.
 * On a page in pencil the pale strokes are all there is. Beside black print something as pale shines through from the other side.
 */
const [PALE, PALEST, LEAST] = [0.3, 0.09, 0.15];
/** A dot this much darker is print too when it touches print, so a pencil line does not break where it is thin. */
const PALE_BESIDE = 0.07;
/** Words on a dark ground are at least this much brighter. */
const PALE_ON_DARK = 0.2;
/** Ink begins at this share of the way from the paper to the ink. */
const WAY = 0.45;
/** Print darker than this becomes black, and what is brighter on it stays white. With white words on it, print up to the second does. */
const [DARK, DARK_WITH_WORDS] = [0.55, 0.8];
/** Plain shapes up to this share of the page are treated like the second. */
const SHAPE = 0.05;
/** Specks up to this share of the page go. Full stops are larger. */
const SPECK = 7e-7;
/** White in the evened page. Below 255, so that dots brighter than the paper still count as brighter. */
const FULL = 235;

interface Grid {
  cols: number;
  rows: number;
  /** Where each cell begins, and where the last one ends. */
  lefts: Int32Array;
  tops: Int32Array;
}

/** Neighbouring cells of nearly the same colour. */
interface Area {
  cells: Int32Array;
  /** The mean of its colours. */
  colour: [number, number, number];
  /** Which edges of the page it reaches, one bit for each. */
  edges: number;
  /** Shares of its dots that are clearly brighter or darker than its ground. The bright ones at its rim are what lies beside it, and do not count. */
  brighter: number;
  darker: number;
  /** Share of its cells that do not lie at the rim. A strip that has none is only the blur between two others. */
  inner: number;
  /** How far its light usually is from a straight slope. */
  rough: number;
}

/** What the page shows, cell by cell. */
interface Survey {
  /** The usual colour within each cell, and how much its dots stray around it. */
  own: Colours;
  stray: Plane;
  /** The colour without the print on it. */
  ground: Colours;
  areas: Area[];
  /** To which area each cell belongs, or -1 where it is too small. */
  labels: Int32Array;
}

/** The light on each cell, which cells are bare paper, and which are paper with letters and lines on it. */
interface Light {
  light: Colours;
  paper: Uint8Array;
  sheet: Uint8Array;
}

export function clean(page: Pixels, look: 'colour' | 'grey' | 'black'): void {
  const grid = gridOf(page);
  const seen = survey(page, grid);
  const lit = lightOn(seen, grid) ?? evenly(page, seen, grid);
  if (look === 'black') ink(page, seen, lit, grid);
  else tones(page, seen, lit, grid, look === 'grey');
}

/** Packs a page that was cleaned as 'black': one bit for each dot, 1 is black, rows start on a whole byte. */
export function bitsOf({ width, height, data }: Pixels): Uint8Array<ArrayBuffer> {
  const wide = (width + 7) >> 3;
  const bits = new Uint8Array(wide * height);
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at += 4) if (data[at]! < 128) bits[y * wide + (x >> 3)]! |= 128 >> (x & 7);
  return bits;
}

const cuts = (dots: number, parts: number) => Int32Array.from({ length: parts + 1 }, (_, i) => Math.floor((i * dots) / parts));

function gridOf({ width, height }: Pixels): Grid {
  const each = CELLS / Math.sqrt(width * height);
  const [cols, rows] = [width, height].map((dots) => Math.max(1, Math.min(dots, Math.round(dots * each)))) as [number, number];
  return { cols, rows, lefts: cuts(width, cols), tops: cuts(height, rows) };
}

const luma = (r: number, g: number, b: number) => (r * 77 + g * 150 + b * 29) / 256;
const lumaOf = ([r, g, b]: Colours): Plane => r.map((n, i) => luma(n, g[i]!, b[i]!));

/** Goes through the dots, one row of one cell at a time. Large cells have more rows than it takes to know them, so some are left out. */
function eachRun({ width, height }: Pixels, { cols, rows, lefts, tops }: Grid, visit: (cell: number, from: number, to: number) => void): void {
  const step = Math.max(1, Math.floor(height / rows / ENOUGH_ROWS));
  for (let row = 0; row < rows; row++)
    for (let y = tops[row]!; y < tops[row + 1]!; y += step) for (let col = 0; col < cols; col++) visit(row * cols + col, (y * width + lefts[col]!) * 4, (y * width + lefts[col + 1]!) * 4);
}

function survey(page: Pixels, grid: Grid): Survey {
  const { data } = page;
  const count = grid.cols * grid.rows;
  const shades = new Uint16Array(count * SHADES);
  eachRun(page, grid, (cell, from, to) => {
    for (let at = from; at < to; at += 4) shades[cell * SHADES + ((data[at]! * 77 + data[at + 1]! * 150 + data[at + 2]! * 29) >> 10)]!++;
  });
  const middle = new Float32Array(count);
  for (let cell = 0; cell < count; cell++) {
    const at = cell * SHADES;
    let all = 0;
    for (let i = 0; i < SHADES; i++) all += shades[at + i]!;
    let shade = 0;
    for (let sum = shades[at]!; sum * 2 < all; sum += shades[at + shade]!) shade++;
    middle[cell] = shade * 4 + 2;
  }
  // Only dots near the middle shade are mixed, so ink does not dirty the paper, nor white words a dark bar.
  const own: Colours = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
  const [reds, greens, blues] = own;
  const [stray, squares, near] = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
  eachRun(page, grid, (cell, from, to) => {
    const wanted = middle[cell]!;
    const slack = 4 + wanted * 0.06;
    let [count, red, green, blue, off, square] = [0, 0, 0, 0, 0, 0];
    for (let at = from; at < to; at += 4) {
      const [r, g, b] = [data[at]!, data[at + 1]!, data[at + 2]!];
      const by = luma(r, g, b) - wanted;
      if (by > slack || by < -slack) continue;
      count++;
      red += r;
      green += g;
      blue += b;
      off += by;
      square += by * by;
    }
    near[cell]! += count;
    reds[cell]! += red;
    greens[cell]! += green;
    blues[cell]! += blue;
    stray[cell]! += off;
    squares[cell]! += square;
  });
  for (let cell = 0; cell < count; cell++) {
    const n = near[cell]!;
    for (const plane of own) plane[cell]! /= n;
    stray[cell] = Math.sqrt(Math.max(0, squares[cell]! / n - (stray[cell]! / n) ** 2));
  }
  const ground = own.map((plane) => medians(plane, grid, GROUND)) as Colours;
  return { own, stray, ground, ...areasOf(ground, shades, grid) };
}

/** For each cell the middle one of all cells around it. Print goes, edges stay sharp. With `within`, only that part of each row is looked at. */
function medians(plane: Plane, { cols, rows }: Grid, reach: number, within?: (row: number) => [number, number]): Plane {
  const out = within ? plane.slice() : new Float32Array(plane.length);
  const counts = new Uint16Array(256);
  for (let row = 0; row < rows; row++) {
    const [top, bottom] = [Math.max(0, row - reach), Math.min(rows - 1, row + reach)];
    counts.fill(0);
    // `below` counts the cells darker than `shade`, so the middle is found again from where it was.
    let [all, shade, below] = [0, 0, 0];
    const turn = (col: number, by: number) => {
      for (let y = top; y <= bottom; y++) {
        const value = plane[y * cols + col]! | 0;
        counts[value]! += by;
        if (value < shade) below += by;
      }
      all += by * (bottom - top + 1);
    };
    const [from, to] = within?.(row) ?? [0, cols];
    if (from >= to) continue;
    for (let col = Math.max(0, from - reach); col < Math.min(cols, from + reach); col++) turn(col, 1);
    for (let col = from; col < to; col++) {
      if (col + reach < cols) turn(col + reach, 1);
      if (col > from && col - reach > 0) turn(col - reach - 1, -1);
      while (below * 2 > all) below -= counts[--shade]!;
      while ((below + counts[shade]!) * 2 <= all) below += counts[shade++]!;
      out[row * cols + col] = shade + 0.5;
    }
  }
  return out;
}

/** The largest of the cells around each cell, or with `sign` -1 the smallest. Takes as long for a wide reach as for a short one. */
function extremes(plane: Plane, { cols, rows }: Grid, reach: number, sign: 1 | -1): Plane {
  // Cut into pieces as long as the window, every window is the end of one piece and the beginning of the next.
  const long = 2 * reach + 1;
  /** Goes along the rows and writes them as columns, so the second time puts all back in place. */
  const pass = (from: Plane, lines: number, count: number) => {
    const out = new Float32Array(from.length);
    const size = count + 2 * reach;
    const [ends, begins] = [new Float32Array(size).fill(-Infinity), new Float32Array(size).fill(-Infinity)];
    for (let i = 0; i < lines; i++) {
      for (let n = 0, at = i * count; n < count; n++, at++) ends[n + reach] = begins[n + reach] = from[at]! * sign;
      ends.fill(-Infinity, size - reach);
      begins.fill(-Infinity, size - reach);
      for (let n = 1; n < size; n++) if (n % long && begins[n - 1]! > begins[n]!) begins[n] = begins[n - 1]!;
      for (let n = size - 2; n >= 0; n--) if (n % long !== long - 1 && ends[n + 1]! > ends[n]!) ends[n] = ends[n + 1]!;
      for (let n = 0; n < count; n++) {
        const [end, begin] = [ends[n]!, begins[n + 2 * reach]!];
        out[n * lines + i] = (end > begin ? end : begin) * sign;
      }
      ends.fill(-Infinity, 0, reach);
      begins.fill(-Infinity, 0, reach);
    }
    return out;
  };
  return pass(pass(plane, rows, cols), cols, rows);
}

/** Lifts what is dark and narrow to the shade around it, and leaves edges where they are. */
const closed = (plane: Plane, grid: Grid, reach: number) => extremes(extremes(plane, grid, reach, 1), grid, reach, -1);

/** The mean of the cells around each cell. */
function around(plane: Plane, { cols, rows }: Grid, reach: number): Plane {
  const pass = (from: Plane, lines: number, long: number, line: number, step: number) => {
    const out = new Float32Array(from.length);
    for (let i = 0; i < lines; i++)
      for (let n = 0; n < long; n++) {
        const [first, last] = [Math.max(0, n - reach), Math.min(long - 1, n + reach)];
        let sum = 0;
        for (let m = first; m <= last; m++) sum += from[i * line + m * step]!;
        out[i * line + n * step] = sum / (last - first + 1);
      }
    return out;
  };
  return pass(pass(plane, rows, cols, cols, 1), cols, rows, 1, cols);
}

/** Gives every cell that is not `known` a smooth mix of those that are, the nearest first: halves the grid until all is known, and comes back. */
function fill(planes: Plane[], known: Uint8Array, cols: number, rows: number): void {
  if (!known.includes(0) || !known.includes(1)) return;
  const [wide, high] = [(cols + 1) >> 1, (rows + 1) >> 1];
  const parts = new Float32Array(wide * high);
  const halves = planes.map(() => new Float32Array(wide * high));
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      if (!known[row * cols + col]) continue;
      const to = (row >> 1) * wide + (col >> 1);
      parts[to]!++;
      for (let n = 0; n < planes.length; n++) halves[n]![to]! += planes[n]![row * cols + col]!;
    }
  for (const half of halves) for (let i = 0; i < half.length; i++) half[i]! /= parts[i]! || 1;
  fill(halves, Uint8Array.from(parts, (n) => (n ? 1 : 0)), wide, high);
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      if (known[row * cols + col]) continue;
      const [x, y] = [Math.min(wide - 1, Math.max(0, col / 2 - 0.25)), Math.min(high - 1, Math.max(0, row / 2 - 0.25))];
      const [left, top] = [x | 0, y | 0];
      const [right, bottom] = [Math.min(wide - 1, left + 1), Math.min(high - 1, top + 1)];
      for (let n = 0; n < planes.length; n++) {
        const half = halves[n]!;
        const above = half[top * wide + left]! * (1 - x + left) + half[top * wide + right]! * (x - left);
        const under = half[bottom * wide + left]! * (1 - x + left) + half[bottom * wide + right]! * (x - left);
        planes[n]![row * cols + col] = above * (1 - y + top) + under * (y - top);
      }
    }
}

/** Splits the page where the ground changes more than a little from one cell to the next. */
function areasOf(ground: Colours, shades: Uint16Array, { cols, rows }: Grid): { areas: Area[]; labels: Int32Array } {
  const count = cols * rows;
  const labels = new Int32Array(count).fill(-2);
  const queue = new Int32Array(count);
  const parts: Int32Array[] = [];
  const alike = (a: number, b: number) => ground.every((plane) => Math.abs(plane[a]! - plane[b]!) <= STEP * Math.max(plane[a]!, plane[b]!) + NOISE);
  for (let start = 0; start < count; start++) {
    if (labels[start] !== -2) continue;
    let end = 1;
    queue[0] = start;
    labels[start] = parts.length;
    for (let i = 0; i < end; i++) {
      const cell = queue[i]!;
      const col = cell % cols;
      const visit = (next: number) => {
        if (labels[next] !== -2 || !alike(cell, next)) return;
        labels[next] = parts.length;
        queue[end++] = next;
      };
      if (col > 0) visit(cell - 1);
      if (col < cols - 1) visit(cell + 1);
      if (cell >= cols) visit(cell - cols);
      if (cell < count - cols) visit(cell + cols);
    }
    if (end < SMALLEST * count) for (let i = 0; i < end; i++) labels[queue[i]!] = -1;
    else parts.push(queue.slice(0, end));
  }
  const areas: Area[] = [];
  const found = parts.map((cells) => measured(cells, ground, shades, labels, parts, cols));
  for (const area of found) {
    // Nor is it one if most of it is darker than its own ground. Such a strip is a mix of paper and the bar beside it.
    const own = area.inner > 0.1 && area.darker < 0.5 && (area.cells.length >= SMALL * count || isField(area, cols));
    for (const cell of area.cells) labels[cell] = own ? areas.length : -1;
    if (own) areas.push(area);
  }
  return { areas, labels };
}

function measured(cells: Int32Array, ground: Colours, shades: Uint16Array, labels: Int32Array, parts: Int32Array[], cols: number): Area {
  const level = lumaOf(ground);
  const colour: Area['colour'] = [0, 0, 0];
  const own = labels[cells[0]!]!;
  /** Whether a larger area begins two cells further. What is bright there is that one, and no word on this one. */
  const rim = (cell: number, col: number) =>
    [col > 1 ? -2 : 0, col < cols - 2 ? 2 : 0, cell >= 2 * cols ? -2 * cols : 0, cell < labels.length - 2 * cols ? 2 * cols : 0].some((step) => {
      const beside = labels[cell + step]!;
      return beside >= 0 && beside !== own && parts[beside]!.length > cells.length;
    });
  const bends = new Float32Array(cells.length * 2);
  let [edges, brighter, darker, all, bent, inside] = [0, 0, 0, 0, 0, 0];
  for (const cell of cells) {
    const [col, here] = [cell % cols, level[cell]!];
    for (let n = 0; n < 3; n++) colour[n]! += ground[n]![cell]! / cells.length;
    edges |= (col === 0 ? 1 : 0) | (col === cols - 1 ? 2 : 0) | (cell < cols ? 4 : 0) | (cell >= labels.length - cols ? 8 : 0);
    const [low, high] = [(here * 0.8 - 6) / 4, (here * 1.2 + 10) / 4];
    const inner = !rim(cell, col);
    if (inner) inside++;
    for (let i = 0; i < SHADES; i++) {
      const dots = shades[cell * SHADES + i]!;
      all += dots;
      if (i > high && inner) brighter += dots;
      else if (i < low) darker += dots;
    }
    for (const step of [GROUND, GROUND * cols]) {
      if ((step === GROUND && (col < GROUND || col >= cols - GROUND)) || labels[cell - step] !== labels[cell] || labels[cell + step] !== labels[cell]) continue;
      bends[bent++] = Math.abs(level[cell - step]! + level[cell + step]! - 2 * here) / here;
    }
  }
  return { cells, colour, edges, brighter: brighter / all, darker: darker / all, inner: inside / cells.length, rough: bent ? bends.subarray(0, bent).sort()[bent >> 1]! : 0 };
}

/** Dark strokes and hardly a bright one: words on paper, or on a box. */
const worded = ({ brighter, darker }: Area) => darker > 0.005 && brighter < darker * 0.15;
/** Whether an area has the shape of a box, and is wider than it is high. */
function boxOf({ cells }: Area, cols: number): { box: boolean; lying: boolean } {
  let [left, right, top, bottom] = [cols, 0, Infinity, 0];
  for (const cell of cells) {
    const [col, row] = [cell % cols, (cell / cols) | 0];
    [left, right, top, bottom] = [Math.min(left, col), Math.max(right, col), Math.min(top, row), Math.max(bottom, row)];
  }
  const [wide, high] = [right - left + 1, bottom - top + 1];
  return { box: cells.length > 0.75 * wide * high, lying: wide > high };
}
/** A small box with a word in it. Between the strokes of large letters lie patches too, but with ragged outlines or mostly ink. */
const isField = (area: Area, cols: number) => worded(area) && area.darker < 0.4 && boxOf(area, cols).box;
/** Bright strokes on a darker ground: chalk on a board, white words on a bar. */
const reversed = ({ brighter, darker }: Area) => brighter > 0.006 && brighter > darker * 1.5;
/** Dark areas may seem a little rougher, because there one shade is a larger share. */
const uneven = ({ rough, colour }: Area) => rough > ROUGH + 0.4 / Math.max(...colour);

/** Whether an area can be the paper itself. */
function couldBePaper(area: Area, count: number): boolean {
  const [r, g, b] = area.colour;
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const warm = r >= g * 0.97 && g >= b * 0.97;
  return area.cells.length >= ENOUGH * count && !reversed(area) && !uneven(area) && most >= (worded(area) ? BRIGHT_WITH_WORDS : BRIGHT) && least / most >= (warm ? WARM : TINTED);
}

/** Bright and large: a glint is brighter, and a shadow larger, than the paper that shows the light best. */
const worth = ({ colour, cells }: Area) => Math.max(...colour) ** 1.5 * cells.length ** 0.25;

/** Whether an area is paper too, perhaps in the shade, and not something printed. `light` is what falls on the paper known so far. */
function isPaper(area: Area, light: Colours, { ground, labels }: Survey, paper: Uint8Array, { cols, rows }: Grid): boolean {
  // On a small area, print close by is enough to make it seem rough.
  const small = area.cells.length < SMALL * paper.length;
  if (reversed(area) || (uneven(area) && !small)) return false;
  const left = light.map((plane, n) => area.cells.reduce((sum, cell) => sum + ground[n]![cell]! / plane[cell]!, 0) / area.cells.length) as [number, number, number];
  const [most, least] = [Math.max(...left), Math.min(...left)];
  if (least > WHITE) return true;
  if (small) return false;
  // The sky lights a shadow, so it may be bluer than the paper, but then every colour is darker.
  const cool = left[2] >= left[1] * 0.98 && left[1] >= left[0] * 0.98;
  if (least / most < (most > 0.9 ? 0.92 : cool ? 0.75 : 0.86) || most < DARKEST) return false;
  let [sides, beside, sharp] = [0, 0, 0];
  /** The rows or columns in which each of its four sides lies. */
  const runs: number[][] = [[], [], [], []];
  const own = labels[area.cells[0]!]!;
  for (const cell of area.cells)
    for (let way = 0; way < 4; way++) {
      const [dx, dy] = way < 2 ? [way * 2 - 1, 0] : [0, way * 2 - 5];
      let [x, y, far] = [(cell % cols) + dx, ((cell / cols) | 0) + dy, 1];
      const inside = () => x >= 0 && y >= 0 && x < cols && y < rows;
      if (!inside() || labels[y * cols + x] === own) continue;
      while (far <= EDGE && inside() && !paper[y * cols + x] && labels[y * cols + x] !== own) [x, y, far] = [x + dx, y + dy, far + 1];
      // A letter or a picture within the area says nothing about what lies around it, nor does the edge of the page.
      if (far <= EDGE && (!inside() || labels[y * cols + x] === own)) continue;
      sides++;
      if (far > EDGE) continue;
      beside++;
      if (far < SOFT) sharp++;
      runs[way]!.push(way < 2 ? cell % cols : (cell / cols) | 0);
    }
  // Around a shadow lies paper. An even part of a photo has the rest of the photo beside it. Words settle it, and without them a dark area needs more proof.
  // A shadow that goes right across the page may have a large photo beside it too.
  const across = (area.edges & 3) === 3 || (area.edges & 12) === 12;
  if (beside < sides * (worded(area) ? 0.15 : across ? 0.3 : most < 0.42 ? 0.8 : 0.5)) return false;
  // Hands and phones come in from the edge of the page, but not dead straight along it, as a printed band does.
  // What floats in the middle with a sharp outline is a printed box.
  const straight = runs.reduce((all, run) => {
    const middle = run.sort((a, b) => a - b)[run.length >> 1]!;
    return all + run.filter((place) => Math.abs(place - middle) <= 2).length;
  }, 0) > beside * 0.85;
  return sharp < beside * (straight ? 0.3 : 0.6) || (area.edges > 0 && !straight);
}

/** Finds the paper and the light on it. Nothing if the page has no paper to go by. */
function lightOn(seen: Survey, grid: Grid): Light | null {
  const { ground, areas } = seen;
  const { cols, rows } = grid;
  const count = cols * rows;
  const best = areas.filter((area) => couldBePaper(area, count)).sort((a, b) => worth(b) - worth(a))[0];
  if (!best) return null;
  const paper = new Uint8Array(count);
  const known = [best];
  for (const cell of best.cells) paper[cell] = 1;
  // A shadow within a shadow shows only once the first one is known.
  for (let round = 0; round < 3; round++) {
    const light = ground.map((plane) => plane.slice()) as Colours;
    fill(light, paper, cols, rows);
    const found = areas.filter((area) => !known.includes(area) && isPaper(area, light, seen, paper, grid));
    if (!found.length) break;
    known.push(...found);
    for (const { cells } of found) for (const cell of cells) paper[cell] = 1;
  }
  // An even sky without a word on it may look like paper. It does not have most of the page, and does not frame the rest.
  const [size, edges] = [known.reduce((sum, { cells }) => sum + cells.length, 0), known.reduce((all, area) => all | area.edges, 0)];
  if (size < count / 2 && edges !== 15 && !known.some(({ darker }) => darker > 0.002)) return null;

  const light = known.length > 1 ? edged(seen, paper, grid) : (ground.map((plane) => plane.slice()) as Colours);
  fill(light, paper, cols, rows);
  const floor = Math.max(...best.colour) * DARKEST;
  for (const plane of light) for (let cell = 0; cell < count; cell++) plane[cell] = Math.max(floor, plane[cell]!);
  return { light, paper, sheet: sheetOf(seen, light, paper, grid) };
}

/** The light on paper that lies partly in the shade. Adds the edges of the shadows to the paper. */
function edged({ own, ground, labels }: Survey, paper: Uint8Array, grid: Grid): Colours {
  // Between paper in the light and paper in the shade lies the edge of the shadow.
  const [low, high] = paperNear(ground, paper, grid, EDGE);
  for (let cell = 0; cell < paper.length; cell++)
    if (labels[cell] === -1 && low[1][cell]! < high[1][cell]! * 0.93 && ground.every((plane, n) => plane[cell]! >= low[n]![cell]! * 0.97 && plane[cell]! <= high[n]![cell]! * 1.03)) paper[cell] = 1;
  // The ground rounds the corners of a shadow off. There the cells themselves know better, as far as they are as bright as paper near them.
  const [least, most] = paperNear(ground, paper, grid, GROUND + 1);
  return own.map((plane, n) =>
    medians(closed(plane, grid, 2), grid, 2).map((value, cell) => {
      const [low, high] = [least[n]![cell]!, most[n]![cell]!];
      return low > high * 0.88 ? ground[n]![cell]! : Math.min(high, Math.max(low, value));
    }),
  ) as Colours;
}

/** The darkest and the brightest paper near each cell. */
function paperNear(ground: Colours, paper: Uint8Array, grid: Grid, reach: number): [Colours, Colours] {
  const among = (sign: 1 | -1) => ground.map((plane) => extremes(plane.map((n, cell) => (paper[cell] ? n : sign * -Infinity)), grid, reach, sign)) as Colours;
  return [among(-1), among(1)];
}

/** The paper with the letters and lines on it. Photos, bars and boxes stay out and keep their tones. */
function sheetOf(seen: Survey, light: Colours, paper: Uint8Array, grid: Grid): Uint8Array {
  const sheet = Uint8Array.from(closed(Float32Array.from(paper), grid, GROUND));
  for (const { cells } of seen.areas) if (!paper[cells[0]!]) for (const cell of cells) sheet[cell] = 0;
  complete(seen, light, paper, sheet, grid);
  // Bold strokes that hide the paper are too small for an area. They lie on the sheet, or they would be compared with themselves.
  for (let cell = 0; cell < sheet.length; cell++) if (seen.labels[cell] === -1) sheet[cell] = 1;
  return sheet;
}

/** Gives the cells around photos, bars and boxes to them: the corners that the ground has rounded off, and the crumbs between two areas. */
function complete({ own, ground, areas, labels }: Survey, light: Colours, paper: Uint8Array, sheet: Uint8Array, { cols }: Grid): void {
  let rim: number[] = [];
  for (const { cells } of areas) if (!paper[cells[0]!]) for (const cell of cells) rim.push(cell);
  const alike = (cell: number, to: number) => own.every((plane, n) => Math.abs(plane[to]! - ground[n]![cell]!) <= 2 * (STEP * ground[n]![cell]! + NOISE));
  for (let round = 0; round < 2 * GROUND; round++) {
    const next: number[] = [];
    for (const cell of rim)
      for (const step of [-1, 1, -cols, cols]) {
        const to = cell + step;
        if (Math.abs(step) === 1 && ((to / cols) | 0) !== ((cell / cols) | 0)) continue;
        const corner = sheet[to] === 1;
        if (corner ? round >= GROUND || own[1][to]! > light[1][to]! * 0.9 || !alike(cell, to) : labels[to] !== -1) continue;
        sheet[to] = paper[to] = 0;
        labels[to] = labels[cell]!;
        for (let n = 0; n < 3; n++) ground[n]![to] = corner ? own[n]![to]! : ground[n]![cell]!;
        next.push(to);
      }
    rim = next;
  }
}

/** A page without paper, such as a photo or a blackboard, stays as it is, only as bright as it can be without losing much. */
function evenly({ data }: Pixels, seen: Survey, grid: Grid): Light {
  const count = grid.cols * grid.rows;
  const shades = new Uint32Array(256);
  for (let at = 0; at < data.length; at += 4) shades[Math.max(data[at]!, data[at + 1]!, data[at + 2]!)]!++;
  let shade = 255;
  for (let left = data.length * 0.00125; shade > 225 && left > shades[shade]!; shade--) left -= shades[shade]!;
  const plane = new Float32Array(count).fill(shade);
  const [light, paper, sheet]: [Colours, Uint8Array, Uint8Array] = [[plane, plane, plane], new Uint8Array(count), new Uint8Array(count)];
  complete(seen, light, paper, sheet, grid);
  return { light, paper, sheet };
}

/** Cells where a shadow ends, each with its darkest and brightest neighbour. */
function bordersOf({ light, paper }: Light, { cols, rows }: Grid): Map<number, [number, number]> {
  const borders = new Map<number, [number, number]>();
  const level = lumaOf(light);
  for (let cell = 0; cell < paper.length; cell++) {
    if (!paper[cell]) continue;
    const [col, row] = [cell % cols, (cell / cols) | 0];
    let [dark, bright] = [cell, cell];
    for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++)
      for (let x = Math.max(0, col - 1); x <= Math.min(cols - 1, col + 1); x++) {
        const next = y * cols + x;
        if (!paper[next]) continue;
        if (level[next]! < level[dark]!) dark = next;
        if (level[next]! > level[bright]!) bright = next;
      }
    if (level[dark]! < level[bright]! * 0.92) borders.set(cell, [dark, bright]);
  }
  return borders;
}

/**
 * How bright the paper is around each dot near a border, letters left out.
 * On a finer grid than the cells, which are too coarse for the edge of a hard shadow, and only as far around the borders as it is needed.
 */
function bareOf(page: Pixels, { cols, rows }: Grid, borders: Map<number, unknown>): (y: number) => Plane[] {
  const { data, width, height } = page;
  const [wide, high] = [Math.min(width, cols * FINER), Math.min(height, rows * FINER)];
  const grid: Grid = { cols: wide, rows: high, lefts: cuts(width, wide), tops: cuts(height, high) };
  const { lefts, tops } = grid;
  const spans = Array.from({ length: rows }, () => [cols, 0] as [number, number]);
  for (const cell of borders.keys()) {
    const span = spans[(cell / cols) | 0]!;
    span[0] = Math.min(span[0], cell % cols);
    span[1] = Math.max(span[1], (cell % cols) + 1);
  }
  /** The parts to work on in a row of parts, with `more` cells around them. */
  const within = (more: number) => {
    const wider = spans.map((_, row) => {
      const near = spans.slice(Math.max(0, row - more), row + more + 1).filter(([from, to]) => from < to);
      return near.length ? [Math.max(0, Math.min(...near.map(([from]) => from)) - more), Math.min(cols, Math.max(...near.map(([, to]) => to)) + more)] : [0, 0];
    });
    return (y: number): [number, number] => {
      const [from, to] = wider[Math.min(rows - 1, Math.floor((y * rows) / high))]!;
      return [Math.floor((from! * wide) / cols), Math.ceil((to! * wide) / cols)];
    };
  };
  // Every step below looks a little further around, and on a small page a cell has fewer parts.
  const all = within(2 + Math.ceil((2 * STROKE + LETTER + 1) / Math.min(wide / cols, high / rows)));
  let calm: Plane = new Float32Array(wide * high);
  for (let row = 0; row < high; row++) {
    const [from, to] = all(row);
    for (let y = tops[row]!; y < tops[row + 1]!; y++)
      for (let col = from, at = (y * width + lefts[from]!) * 4; col < to; col++) {
        let sum = 0;
        for (const end = (y * width + lefts[col + 1]!) * 4; at < end; at += 4) sum += luma(data[at]!, data[at + 1]!, data[at + 2]!);
        calm[row * wide + col]! += sum / ((lefts[col + 1]! - lefts[col]!) * (tops[row + 1]! - tops[row]!));
      }
  }
  // Single dots are mixed with their neighbours first, or the brightest one would only be the noisiest.
  if (width * height < calm.length * 4) calm = around(calm, grid, 1);
  const bare = medians(closedWithin(calm, grid, STROKE, all), grid, LETTER, within(1));
  // At the edges of the page the window has only one side, and would cut the tip off a slanting shadow. There are no letters there.
  for (let y = 0, part = 0; y < high; y++) for (let x = 0; x < wide; x++, part++) if (x < LETTER || y < LETTER || x >= wide - LETTER || y >= high - LETTER) bare[part] = calm[part]!;
  return rowsOf([bare], grid);
}

/** As `closed`, but only within a part of each row. */
function closedWithin(plane: Plane, { cols, rows }: Grid, reach: number, within: (row: number) => [number, number]): Plane {
  const spans = Array.from({ length: rows }, (_, row) => within(row));
  let [from, out] = [plane.slice(), plane.slice()];
  for (const [step, sign] of [[1, 1], [cols, 1], [1, -1], [cols, -1]] as const) {
    for (let row = 0; row < rows; row++) {
      const [first, last] = spans[row]!;
      for (let col = first; col < last; col++) {
        const [place, size] = step === 1 ? [col, cols] : [row, rows];
        const cell = row * cols + col;
        let best = from[cell]!;
        const end = cell + (Math.min(size - 1, place + reach) - place) * step;
        for (let at = cell - Math.min(place, reach) * step; at <= end; at += step) if (sign > 0 ? from[at]! > best : from[at]! < best) best = from[at]!;
        out[cell] = best;
      }
    }
    [from, out] = [out, from];
  }
  return from;
}

/** Spreads planes over the dots without steps between the cells, one row of dots at a time. */
function rowsOf(planes: Plane[], { cols, rows, lefts, tops }: Grid): (y: number) => Plane[] {
  const [width, height] = [lefts[cols]!, tops[rows]!];
  const [cells, parts] = [new Int32Array(width), new Float32Array(width)];
  for (let x = 0; x < width; x++) {
    const place = Math.min(cols - 1, Math.max(0, ((x + 0.5) * cols) / width - 0.5));
    cells[x] = Math.min(place | 0, Math.max(0, cols - 2));
    parts[x] = place - cells[x]!;
  }
  const next = cols > 1 ? 1 : 0;
  const line = new Float32Array(cols);
  const out = planes.map(() => new Float32Array(width));
  return (y) => {
    const place = Math.min(rows - 1, Math.max(0, ((y + 0.5) * rows) / height - 0.5));
    const [above, part] = [(place | 0) * cols, place - (place | 0)];
    const below = Math.min(rows - 1, (place | 0) + 1) * cols;
    planes.forEach((plane, n) => {
      for (let col = 0; col < cols; col++) line[col] = plane[above + col]! * (1 - part) + plane[below + col]! * part;
      const row = out[n]!;
      for (let x = 0; x < width; x++) {
        const cell = cells[x]!;
        row[x] = line[cell]! + (line[cell + next]! - line[cell]!) * parts[x]!;
      }
    });
    return out;
  };
}

/** Visits the rows of dots with the light that falls on each dot, exact also where a shadow ends. */
function eachRow(page: Pixels, planes: Plane[], lit: Light, grid: Grid, visit: (y: number, row: number, light: Plane[]) => void): void {
  const { cols, rows, lefts, tops } = grid;
  const borders = bordersOf(lit, grid);
  const level = lumaOf(lit.light);
  const rowAt = rowsOf(planes, grid);
  const bareAt = borders.size ? bareOf(page, grid, borders) : null;
  for (let row = 0; row < rows; row++) {
    const here = Array.from({ length: cols }, (_, col) => col).filter((col) => borders.has(row * cols + col));
    for (let y = tops[row]!; y < tops[row + 1]!; y++) {
      const light = rowAt(y);
      const bare = here.length ? bareAt!(y)[0]! : null;
      for (const col of here) {
        const [dark, bright] = borders.get(row * cols + col)!;
        const [from, range] = [level[dark]!, level[bright]! - level[dark]!];
        for (let x = lefts[col]!; x < lefts[col + 1]!; x++) {
          // Wide print is darker than any paper near it. It says nothing about the light, and keeps that of its cell.
          const share = bare![x]! < from * 0.75 ? (level[row * cols + col]! - from) / range : Math.min(1, Math.max(0, (bare![x]! - from) / range));
          for (let n = 0; n < planes.length; n++) light[n]![x] = planes[n]![dark]! + (planes[n]![bright]! - planes[n]![dark]!) * share;
        }
      }
      visit(y, row, light);
    }
  }
}

/** Colour and grey: divides by the light, sends paper to white and ink down. */
function tones(page: Pixels, { stray }: Survey, lit: Light, grid: Grid, grey: boolean): void {
  const { data, width } = page;
  const { light, paper, sheet } = lit;
  const level = lumaOf(light);
  // Counted in thousandths of the light, because the middle is looked for among whole numbers.
  const noise = stray.map((n, cell) => Math.min(255, (n / level[cell]!) * 1000));
  fill([noise], paper, grid.cols, grid.rows);
  const usual = medians(noise, grid, GROUND);
  // One cell further than the paper goes, or it would be grey along every photo.
  const white = extremes(Float32Array.from(sheet), grid, 1, 1).map((on, cell) => (on ? Math.min(WHITE, Math.max(WHITE_WITH_NOISE, 1 - 0.0035 * usual[cell]!)) : 1));
  const shareAt = rowsOf([white, Float32Array.from(sheet, (on) => on * DEEPER)], grid);
  eachRow(page, grey ? [level] : light, lit, grid, (y, _row, falls) => {
    const [whites, deeper] = shareAt(y) as [Plane, Plane];
    const [reds, greens, blues] = falls as [Plane, Plane, Plane];
    for (let x = 0, at = y * width * 4; x < width; x++, at += 4) {
      if (grey) {
        const share = luma(data[at]!, data[at + 1]!, data[at + 2]!) / reds[x]!;
        data[at] = data[at + 1] = data[at + 2] = share * toned(share, share, whites[x]!, deeper[x]!);
        continue;
      }
      const [r, g, b] = [data[at]! / reds[x]!, data[at + 1]! / greens[x]!, data[at + 2]! / blues[x]!];
      const all = toned(Math.min(r, g, b), Math.max(r, g, b), whites[x]!, deeper[x]!);
      data[at] = r * all;
      data[at + 1] = g * all;
      data[at + 2] = b * all;
    }
  });
}

/** The factor for all colours of a dot. It is the same for each, so a stamp stays as red as it is and a marker as yellow. Pale dots go up, dark ones down. */
function toned(least: number, most: number, white: number, deeper: number): number {
  const pale = Math.min(1, Math.max(0, (least - 0.5) / 0.3));
  return 255 * (1 + (1 / white - 1) * pale) * (1 - deeper * Math.max(0, 1 - most));
}

/** Pure black and white. Cell by cell it is asked how dark ink has to be there, from the ground and from how deep the print on it is. */
function ink(page: Pixels, seen: Survey, lit: Light, grid: Grid): void {
  const { data, width, height } = page;
  const { cols, lefts } = grid;
  const count = cols * grid.rows;
  const { sheet } = lit;
  const level = lumaOf(lit.light);
  const even = new Uint8Array(width * height);
  const [sums, squares, dots] = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
  eachRow(page, [level], lit, grid, (y, row, [falls]) => {
    for (let col = 0; col < cols; col++) {
      const cell = row * cols + col;
      for (let x = lefts[col]!, at = (y * width + x) * 4; x < lefts[col + 1]!; x++, at += 4) {
        const share = Math.min(255, (luma(data[at]!, data[at + 1]!, data[at + 2]!) / falls![x]!) * FULL);
        even[y * width + x] = share;
        sums[cell]! += share / FULL;
        squares[cell]! += (share / FULL) ** 2;
      }
      dots[cell]! += lefts[col + 1]! - lefts[col]!;
    }
  });
  const [sum, square, all] = [sums, squares, dots].map((plane) => around(plane, grid, 2)) as Colours;
  const { tone, kind } = groundsOf(seen, lit, level, grid);
  const darkest = extremes(tone, grid, 3, -1);
  const [wideSum, wideAll] = [around(sums, grid, 2 * GROUND), around(dots, grid, 2 * GROUND)];
  // With print of one shade on an even ground, the mean and the spread together give away how deep the print is.
  const [over, depth] = [new Float32Array(count), new Float32Array(count)];
  for (let cell = 0; cell < count; cell++) {
    const mean = sum[cell]! / all[cell]!;
    over[cell] = mean - tone[cell]!;
    const off = Math.max(0.004, Math.abs(over[cell]!));
    depth[cell] = Math.min(1, off + Math.max(0, square[cell]! / all[cell]! - mean * mean) / off);
  }
  const printed = depth.filter((_, cell) => sheet[cell] && over[cell]! < -0.02).sort();
  const usual = printed.length ? printed[Math.floor(printed.length * 0.8)]! : 1;
  const least = Math.min(LEAST, Math.max(PALEST, PALE * usual));
  // A photo is split a little above its mean, so an even one becomes black as a whole.
  const photo = tone.filter((_, cell) => kind[cell] === PHOTO);
  const split = Math.min(DARK, Math.max(DARKEST, photo.reduce((a, b) => a + b, 0) / photo.length + 0.05));
  const [limits, besides] = [new Float32Array(count), new Float32Array(count)];
  for (let cell = 0; cell < count; cell++) {
    const here = tone[cell]!;
    const deep = WAY * depth[cell]!;
    const noise = Math.min(0.25, (4 * seen.stray[cell]!) / level[cell]!);
    if (kind[cell] === PHOTO) {
      // Half way between here and the split, but never so close to what is here that its grain would show.
      const mean = wideSum[cell]! / wideAll[cell]!;
      const away = Math.max(Math.abs(split - mean) / 2, 0.03, noise * 0.75);
      limits[cell] = besides[cell] = (mean < split ? mean + away : mean - away) * FULL;
      continue;
    }
    // Words that are darker than a dark ground turn it white around them, or they would drown. Another area beside it is no word.
    if (kind[cell] === BLACK && (over[cell]! > -0.03 || here < 0.18 || darkest[cell]! < here - 0.1)) {
      limits[cell] = besides[cell] = (here + Math.max(PALE_ON_DARK, noise, over[cell]! > 0 ? deep : 0)) * FULL;
      continue;
    }
    const pale = 0.3 + 0.7 * here;
    limits[cell] = (here - Math.max(least * pale, noise, over[cell]! < 0 ? deep : 0)) * FULL;
    besides[cell] = (here - Math.max(PALE_BESIDE * pale, noise * 0.75, over[cell]! < 0 ? deep : 0)) * FULL;
  }
  // Along a pale box the lower limit counts, or its rim would be black.
  const clear = (plane: Plane) => extremes(plane.map((n, cell) => (kind[cell] === CLEAR ? n : Infinity)), grid, 2, -1);
  const [lowest, lower, lowerBesides] = [tone, limits, besides].map(clear) as Colours;
  for (let cell = 0; cell < count; cell++)
    if (kind[cell] === CLEAR && lowest[cell]! < tone[cell]! - 0.1) [limits[cell], besides[cell]] = [lower[cell]!, lowerBesides[cell]!];
  const limitAt = rowsOf([limits, besides], grid);
  for (let y = 0, dot = 0; y < height; y++) {
    const [limit, beside] = limitAt(y);
    for (let x = 0; x < width; x++, dot++) data[dot * 4] = even[dot]! < limit![x]! ? 0 : even[dot]! < beside![x]! ? MAYBE : 255;
  }
  join(page);
  unspeckle(page, even);
}

/** Between black and white for a moment: black only if it touches black. */
const MAYBE = 128;

/** Decides the dots that may be print, from the sure ones outwards, and makes the three channels the same. */
function join({ data, width, height }: Pixels): void {
  const found: number[] = [];
  const visit = (x: number, y: number) => {
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++)
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
        const dot = ny * width + nx;
        if (data[dot * 4] !== MAYBE) continue;
        data[dot * 4] = 0;
        found.push(dot);
      }
  };
  for (let y = 0, dot = 0; y < height; y++)
    for (let x = 0; x < width; x++, dot++) {
      // Asked from the unsure dots, which are few, and not from all of the black ones.
      if (data[dot * 4] !== MAYBE || !touches(data, width, height, x, y)) continue;
      data[dot * 4] = 0;
      visit(x, y);
      for (let next = found.pop(); next !== undefined; next = found.pop()) visit(next % width, (next / width) | 0);
    }
  for (let at = 0; at < data.length; at += 4) data[at] = data[at + 1] = data[at + 2] = data[at] ? 255 : 0;
}

function touches(data: Pixels['data'], width: number, height: number, x: number, y: number): boolean {
  for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) if (!data[(ny * width + nx) * 4]) return true;
  return false;
}

/** What becomes of a ground: white with black words, black with white words, or a photo with both. */
const [CLEAR, BLACK, PHOTO] = [0, 1, 2];

/** How bright the ground of each cell is, 1 is paper, and what becomes of it. */
function groundsOf({ ground, areas, labels }: Survey, { sheet }: Light, level: Plane, grid: Grid): { tone: Plane; kind: Uint8Array } {
  const tone = lumaOf(ground).map((n, cell) => (sheet[cell] ? 1 : Math.min(1, n / level[cell]!)));
  const kind = Uint8Array.from(tone, (n) => (n < DARK ? BLACK : CLEAR));
  // An area is decided as a whole, or a box of a middle tone would come out in patches.
  const kinds = areas.map((area) => {
    const mean = area.cells.reduce((all, cell) => all + tone[cell]!, 0) / area.cells.length;
    if (reversed(area) && mean < DARK_WITH_WORDS) return BLACK;
    if (worded(area) && mean > DARKEST) return CLEAR;
    // On a page without paper everything is part of the picture.
    if (uneven(area) || !sheet.includes(1)) return PHOTO;
    // A shape without words can be a very large letter, so it must not go. An empty field may.
    const { box, lying } = boxOf(area, grid.cols);
    const shape = area.cells.length < SHAPE * tone.length && !(box && lying);
    return mean < (shape ? DARK_WITH_WORDS : DARK) ? BLACK : CLEAR;
  });
  // Many words close together darken the ground of a box a little. It is as bright there as beside them.
  const bare = closed(tone, grid, 2);
  for (let cell = 0; cell < tone.length; cell++) {
    if (sheet[cell] || labels[cell]! < 0) continue;
    kind[cell] = kinds[labels[cell]!]!;
    if (kind[cell] === CLEAR) tone[cell] = bare[cell]!;
  }
  return { tone, kind };
}

/** Takes away pale dots that are not part of anything. */
function unspeckle({ data, width, height }: Pixels, even: Uint8Array): void {
  const most = Math.max(1, Math.floor(SPECK * width * height));
  const found = new Int32Array(most + 1);
  const black = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4] === 0;
  for (let y = 0, start = 0; y < height; y++)
    for (let x = 0; x < width; x++, start++) {
      if (data[start * 4] !== 0 || even[start]! < 0.6 * FULL || black(x - 1, y) || black(x, y - 1)) continue;
      found[0] = start;
      let count = 1;
      for (let i = 0; i < count && count <= most; i++) {
        const [cx, cy] = [found[i]! % width, (found[i]! / width) | 0];
        for (let ny = cy - 1; ny <= cy + 1; ny++)
          for (let nx = cx - 1; nx <= cx + 1; nx++) if (count <= most && black(nx, ny) && !found.subarray(0, count).includes(ny * width + nx)) found[count++] = ny * width + nx;
      }
      if (count > most) continue;
      const speck = found.subarray(0, count);
      if (speck.every((dot) => even[dot]! > 0.6 * FULL)) for (const dot of speck) data.fill(255, dot * 4, dot * 4 + 3);
    }
}
