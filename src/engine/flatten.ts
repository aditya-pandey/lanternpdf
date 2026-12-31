/** Lays a photographed sheet flat: which shape it really has, and its pixels as seen from straight above. */
import type { Corners, Crop } from '../core/recipe.ts';
import type { Pixels, Size } from './pdfium.ts';

type Three = [number, number, number];
/** Row by row. */
export type Matrix3 = [number, number, number, number, number, number, number, number, number];
interface Spot {
  x: number;
  y: number;
}

/** A photo page is as tall as A4 on its long side, whatever its pixel count. */
const LONG_SIDE = 842;
const A4 = { width: 595.28, height: 841.89 };
const LETTER = { width: 612, height: 792 };
/** Measured with a phone in the hand, paper comes out up to this much too long or too short. */
const NEARLY = 0.035;
/** A phone's main camera sees as wide as a 24 to 28 mm lens: this times the longer side of the photo. */
const USUAL_LENS = 0.75;
const [CLOSEST_LENS, WIDEST_LENS] = [3, 0.45];
/** Less slant than this says nothing about the lens. */
const SLANT = 0.06;

export const WHOLE: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/** Quarters to the right. A page is turned by naming its corners from another one. */
export const quarterTurns = (corners: Corners, n: number): Corners => corners.map((_, i) => corners[(i - n + 4) % 4]!) as Corners;
/** How often that was done: the corner nearest to the photo's own top left tells. */
export function quartersOf(corners: Corners): number {
  const far = corners.map(({ x, y }) => x + y);
  return far.indexOf(Math.min(...far));
}

/** The same for the part that is kept: what was on the left is on top after a turn to the right. */
export function turnCrop(crop: Crop, n: number): Crop {
  let { x, y, width, height } = crop;
  for (let i = 0; i < n; i++) [x, y, width, height] = [Math.max(0, 1 - y - height), x, height, width];
  return { x, y, width, height };
}

const cross = ([a, b, c]: Three, [d, e, f]: Three): Three => [b * f - c * e, c * d - a * f, a * e - b * d];
const dot = ([a, b, c]: Three, [d, e, f]: Three) => a * d + b * e + c * f;
const inDots = (corners: Corners, { width, height }: Size) => corners.map(({ x, y }) => ({ x: x * width, y: y * height })) as [Spot, Spot, Spot, Spot];
const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** Whether a flat page can be made from these corners: they go round once, to the right, and hold more than a sliver. */
export function usable(corners: Corners, photo: Size): boolean {
  const at = inDots(corners, photo);
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [at[i]!, at[(i + 1) % 4]!, at[(i + 2) % 4]!];
    const bend = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    // Nearly straight corners make a page that runs off to infinity.
    if (!(bend > 0.05 * apart(a, b) * apart(b, c))) return false;
    area += (a.x * b.y - b.x * a.y) / 2;
  }
  return area > 0.002 * photo.width * photo.height;
}

/**
 * How wide the sheet is for its height. Slant makes the far edge short, so the sides alone would lie.
 * After Zhang and He, "Whiteboard scanning and image enhancement": the lens follows from two pairs of parallel edges, or is taken to be a phone's.
 */
export function shapeOf(corners: Corners, photo: Size): number {
  const [m1, m2, m4, m3] = inDots(corners, photo).map(({ x, y }): Three => [x - photo.width / 2, y - photo.height / 2, 1]) as [Three, Three, Three, Three];
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const along = (k: number, m: Three): Three => [k * m[0] - m1[0], k * m[1] - m1[1], k * m[2] - m1[2]];
  const [n2, n3] = [along(k2, m2), along(k3, m3)];
  const long = Math.max(photo.width, photo.height);
  let lens = USUAL_LENS * long;
  // Each pair of edges has to run together for the lens to show.
  if (Math.abs(n2[2]) > SLANT && Math.abs(n3[2]) > SLANT) {
    const found = Math.sqrt(-(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]));
    if (found > WIDEST_LENS * long && found < CLOSEST_LENS * long) lens = found;
  }
  const length = ([x, y, z]: Three) => Math.hypot(x, y, z * lens);
  return length(n2) / length(n3);
}

/** The page in points, and in pixels as sharp as the photo is there. Sheets that are nearly A4 or Letter become exactly that. */
export function pageSize(corners: Corners, photo: Size, most: number): { points: Size; pixels: Size } {
  const wide = shapeOf(corners, photo);
  const [short, tall] = [Math.min(wide, 1 / wide), wide <= 1];
  // A whole photo is nobody's sheet of paper. Four by three is close to Letter, and would be stretched.
  const whole = corners.every(({ x, y }) => (x === 0 || x === 1) && (y === 0 || y === 1));
  const upright = (whole ? [] : [A4, LETTER]).find(({ width, height }) => Math.abs(short / (width / height) - 1) < NEARLY) ?? { width: LONG_SIDE * short, height: LONG_SIDE };
  const points = tall ? upright : { width: upright.height, height: upright.width };
  const [a, b, c, d] = inDots(corners, photo);
  const [across, down] = [Math.max(apart(a, b), apart(d, c)), Math.max(apart(a, d), apart(b, c))];
  // As many dots as the nearest edge has, or the sharpest part of the page would lose some.
  const each = Math.min(Math.max(across / points.width, down / points.height), most / Math.max(points.width, points.height));
  return { points, pixels: { width: Math.max(1, Math.round(points.width * each)), height: Math.max(1, Math.round(points.height * each)) } };
}

/** The matrix that takes the corners of a unit square, clockwise from the top left, to four points. */
export function fromSquare([a, b, c, d]: [Spot, Spot, Spot, Spot]): Matrix3 {
  const [dx1, dx2, sx] = [b.x - c.x, d.x - c.x, a.x - b.x + c.x - d.x];
  const [dy1, dy2, sy] = [b.y - c.y, d.y - c.y, a.y - b.y + c.y - d.y];
  const all = dx1 * dy2 - dx2 * dy1;
  const [g, h] = [(sx * dy2 - dx2 * sy) / all, (dx1 * sy - sx * dy1) / all];
  return [b.x - a.x + g * b.x, d.x - a.x + h * d.x, a.x, b.y - a.y + g * b.y, d.y - a.y + h * d.y, a.y, g, h, 1];
}

/** Every dot of the flat page is mixed from the four dots of the photo around its place. What lies outside the photo is white. */
export function flatten(photo: Pixels, corners: Corners, { width, height }: Size): Pixels {
  const [a, b, c, d, e, f, g, h, i] = fromSquare(inDots(corners, photo));
  const { data, width: wide, height: high } = photo;
  const out = new Uint8ClampedArray(width * height * 4);
  const [right, bottom] = [wide - 1, high - 1];
  for (let y = 0, to = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++, to += 4) {
      const u = (x + 0.5) / width;
      const w = g * u + h * v + i;
      const [px, py] = [(a * u + b * v + c) / w - 0.5, (d * u + e * v + f) / w - 0.5];
      out[to + 3] = 255;
      if (px < -1 || py < -1 || px > wide || py > high) {
        out[to] = out[to + 1] = out[to + 2] = 255;
        continue;
      }
      const [sx, sy] = [Math.min(Math.max(px, 0), right), Math.min(Math.max(py, 0), bottom)];
      const [left, top] = [Math.min(sx | 0, Math.max(0, right - 1)), Math.min(sy | 0, Math.max(0, bottom - 1))];
      const [fx, fy] = [sx - left, sy - top];
      const at = (top * wide + left) * 4;
      const [next, below] = [right > 0 ? 4 : 0, bottom > 0 ? wide * 4 : 0];
      const [tl, tr, bl, br] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
      for (let n = 0; n < 3; n++) out[to + n] = data[at + n]! * tl + data[at + next + n]! * tr + data[at + below + n]! * bl + data[at + below + next + n]! * br;
    }
  }
  return { width, height, data: out };
}

/** How long the whole page has to be, so that a part of it is as sharp as a page of its own. It never gets more dots than the photo has, or than one canvas holds. */
export function mostFor(crop: Crop, corners: Corners, photo: Size, most: number, canvas: number): number {
  const { width, height } = pageSize(corners, photo, Infinity).pixels;
  const long = Math.max(width, height);
  return Math.min((most * long) / Math.max(crop.width * width, crop.height * height, 1), long * Math.min(1, Math.sqrt(canvas / (width * height))));
}

/** Keeps one part of a flat page. Like a photo, it becomes as tall as A4 on its long side, so that it does not get lost beside other pages. */
export function cropped({ width, height, data }: Pixels, crop: Crop): { page: Pixels; points: Size } {
  const [left, top] = [Math.min(Math.round(crop.x * width), width - 1), Math.min(Math.round(crop.y * height), height - 1)];
  const [right, bottom] = [Math.min(Math.max(Math.round((crop.x + crop.width) * width), left + 1), width), Math.min(Math.max(Math.round((crop.y + crop.height) * height), top + 1), height)];
  const size = { width: right - left, height: bottom - top };
  const out = new Uint8ClampedArray(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) {
    const from = ((top + y) * width + left) * 4;
    out.set(data.subarray(from, from + size.width * 4), y * size.width * 4);
  }
  const by = LONG_SIDE / Math.max(size.width, size.height);
  return { page: { ...size, data: out }, points: { width: size.width * by, height: size.height * by } };
}
