/** Just enough JPEG parsing to size, orient and clean a photo without re-encoding it. */

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function* segments(bytes: Uint8Array): Generator<{ marker: number; start: number; end: number }> {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Not a JPEG.');
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    const end = at + 2 + view(bytes).getUint16(at + 2);
    yield { marker, start: at, end };
    if (marker === 0xda) return;
    at = end;
  }
}

const isFrame = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

export function jpegSize(bytes: Uint8Array): { width: number; height: number } {
  for (const { marker, start } of segments(bytes)) {
    if (isFrame(marker)) return { height: view(bytes).getUint16(start + 5), width: view(bytes).getUint16(start + 7) };
  }
  throw new Error('This JPEG has no picture in it.');
}

/** How coarsely a JPEG was packed: the mean of its first table of steps. 1 is the finest there is. */
export function jpegCoarseness(bytes: Uint8Array): number {
  for (const { marker, start } of segments(bytes)) {
    if (marker !== 0xdb) continue;
    const wide = bytes[start + 4]! >> 4;
    const steps = Array.from({ length: 64 }, (_, i) => (wide ? view(bytes).getUint16(start + 5 + i * 2) : bytes[start + 5 + i]!));
    return steps.reduce((sum, step) => sum + step, 0) / 64;
  }
  throw new Error('This JPEG does not say how it was packed.');
}

/** The table in the JPEG standard that nearly every program goes by, and how it is scaled by a quality from 0 to 1. */
const USUAL = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
export function usualCoarseness(quality: number): number {
  const percent = Math.max(1, Math.round(quality * 100));
  const scale = percent < 50 ? 5000 / percent : 200 - percent * 2;
  return USUAL.reduce((sum, step) => sum + Math.max(1, Math.min(255, Math.floor((step * scale + 50) / 100))), 0) / 64;
}

/** Where a photo says which way up it is, and in which byte order. */
function turnIn(bytes: Uint8Array): { at: number; little: boolean } | null {
  for (const { marker, start, end } of segments(bytes)) {
    if (marker !== 0xe1 || end > bytes.length || String.fromCharCode(...bytes.subarray(start + 4, start + 8)) !== 'Exif') continue;
    const tiff = start + 10;
    const v = view(bytes);
    const little = v.getUint16(tiff) === 0x4949;
    const list = tiff + v.getUint32(tiff + 4, little);
    if (list + 2 > end) return null;
    const count = v.getUint16(list, little);
    for (let i = 0; i < count; i++) {
      const entry = list + 2 + i * 12;
      if (entry + 12 > end) return null;
      if (v.getUint16(entry, little) === 0x0112) return { at: entry + 8, little };
    }
  }
  return null;
}

/** EXIF orientation, 1 to 8. Cameras often store the photo sideways and say so here. */
export function jpegOrientation(bytes: Uint8Array): number {
  const found = turnIn(bytes);
  const value = found ? view(bytes).getUint16(found.at, found.little) : 1;
  return value >= 1 && value <= 8 ? value : 1;
}

/** The same photo, saying that it stands upright. Browsers do not agree on whether they turn a photo by themselves. */
export function withoutTurn<T extends Uint8Array>(bytes: T): T {
  const found = turnIn(bytes);
  if (!found || jpegOrientation(bytes) === 1) return bytes;
  const told = bytes.slice() as T;
  view(told).setUint16(found.at, 1, found.little);
  return told;
}

/** How a photo is drawn to stand upright, as a canvas matrix, and the size it has then. */
export function uprightBy(orientation: number, { width: w, height: h }: { width: number; height: number }): { size: { width: number; height: number }; matrix: [number, number, number, number, number, number] } {
  const ways = [[1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, w, 0], [-1, 0, 0, -1, w, h], [1, 0, 0, -1, 0, h], [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, h, 0], [0, -1, -1, 0, h, w], [0, -1, 1, 0, 0, w]] as const;
  return { size: orientation > 4 ? { width: h, height: w } : { width: w, height: h }, matrix: [...ways[orientation - 1]!] };
}

/**
 * Drops camera data, GPS, thumbnails and comments. Pixels are untouched.
 * Keeps JFIF, the colour profile and Adobe's colour marker, which change how the photo looks.
 * Throws if the photo cannot be read through, because then nobody knows what is in it.
 */
export const cleanJpeg = (bytes: Uint8Array): Uint8Array => without(bytes, false);
/** For a JPEG made here. Its colours are those of the screen, so it needs no profile, and some browsers add 3 KB of it. */
export const bareJpeg = (bytes: Uint8Array): Uint8Array => without(bytes, true);

function without(bytes: Uint8Array, profiles: boolean): Uint8Array {
  const drop: [number, number][] = [];
  let scan = -1;
  for (const { marker, start, end } of segments(bytes)) {
    if (marker === 0xda) {
      scan = start;
      break;
    }
    const app = marker >= 0xe0 && marker <= 0xef;
    const profile = !profiles && marker === 0xe2 && String.fromCharCode(...bytes.subarray(start + 4, start + 15)) === 'ICC_PROFILE';
    if (marker === 0xfe || (app && marker !== 0xe0 && marker !== 0xee && !profile)) drop.push([start, end]);
  }
  if (scan < 0) throw new Error('This photo could not be read through.');
  // Phones append whole extra files (motion photos, depth maps) after the picture ends.
  const finish = jpegEnd(bytes, scan);
  if (!drop.length && finish === bytes.length) return bytes;
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const [start, end] of drop) {
    parts.push(bytes.subarray(at, start));
    at = end;
  }
  parts.push(bytes.subarray(at, finish));
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let to = 0;
  for (const p of parts) {
    out.set(p, to);
    to += p.length;
  }
  return out;
}

/** Where the picture stops, reading on from the start of any of its segments. */
export function jpegEnd(bytes: Uint8Array, from: number): number {
  let at = from;
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at++;
      continue;
    }
    const marker = bytes[at + 1]!;
    if (marker === 0xd9) return at + 2;
    if (marker === 0x00 || marker === 0xff || (marker >= 0xd0 && marker <= 0xd7)) at += marker === 0xff ? 1 : 2;
    else if (at + 4 <= bytes.length) at += 2 + view(bytes).getUint16(at + 2);
    else break;
  }
  return bytes.length;
}

/** How many colours a JPEG 2000 holds for each pixel. With 2 or 4 one of them may say how see-through it is, or it may be meant for ink. */
export function jpxColours(bytes: Uint8Array): number {
  for (let at = 0; at + 40 <= bytes.length; at++) {
    // The picture data starts with this pair of markers, and the first of its notes is about the size.
    if (bytes[at] === 0xff && bytes[at + 1] === 0x4f && bytes[at + 2] === 0xff && bytes[at + 3] === 0x51) return at + 42 <= bytes.length ? view(bytes).getUint16(at + 40) : 0;
  }
  return 0;
}

/** Drops what does not belong to the picture from a JPEG 2000. Boxes with XML or private data go, and so do comments at the start of the picture data. */
export function cleanJpx(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [];
  /** Copies the picture data from its start to its end, without comments. */
  const picture = (from: number, end: number): Uint8Array[] => {
    const kept: Uint8Array[] = [bytes.subarray(from, from + 2)];
    let at = from + 2;
    // The first tile begins with this marker. Everything before it is a list of notes about the picture.
    while (view.getUint16(at) !== 0xff90) {
      const next = at + 2 + view.getUint16(at + 2);
      if (next > end || bytes[at] !== 0xff) throw new Error('This picture is damaged.');
      if (view.getUint16(at) !== 0xff64) kept.push(bytes.subarray(at, next));
      at = next;
    }
    return [...kept, bytes.subarray(at, end)];
  };
  if (view.getUint16(0) === 0xff4f) parts.push(...picture(0, bytes.length));
  else {
    for (let at = 0; at < bytes.length; ) {
      const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      const told = view.getUint32(at);
      const head = told === 1 ? 16 : 8;
      const end = told === 0 ? bytes.length : at + (told === 1 ? Number(view.getBigUint64(at + 8)) : told);
      if (end < at + head || end > bytes.length) throw new Error('This picture is damaged.');
      if (kind === 'jp2c') {
        const data = picture(at + head, end);
        const top = new Uint8Array(8);
        new DataView(top.buffer).setUint32(0, 8 + data.reduce((sum, p) => sum + p.length, 0));
        top.set(bytes.subarray(at + 4, at + 8), 4);
        parts.push(top, ...data);
      } else if (['jP  ', 'ftyp', 'jp2h', 'rreq'].includes(kind)) parts.push(bytes.subarray(at, end));
      at = end;
    }
  }
  const length = parts.reduce((sum, p) => sum + p.length, 0);
  if (length === bytes.length) return bytes;
  const out = new Uint8Array(length);
  let to = 0;
  for (const part of parts) {
    out.set(part, to);
    to += part.length;
  }
  return out;
}
