/** Reads page content far enough to know which named resources it really uses. */
import { unzlibSync } from 'fflate';
import { jpegEnd } from './jpeg.ts';

export type Usage = Record<'XObject' | 'Font' | 'ExtGState' | 'ColorSpace' | 'Pattern' | 'Shading' | 'Properties', Set<string>>;

export const noUsage = (): Usage => ({
  XObject: new Set(), Font: new Set(), ExtGState: new Set(), ColorSpace: new Set(), Pattern: new Set(), Shading: new Set(), Properties: new Set(),
});

const BY_OPERATOR: Record<string, keyof Usage> = {
  Do: 'XObject', Tf: 'Font', gs: 'ExtGState', cs: 'ColorSpace', CS: 'ColorSpace',
  scn: 'Pattern', SCN: 'Pattern', sh: 'Shading', BDC: 'Properties', DP: 'Properties', ID: 'ColorSpace',
};

/** A change of position and scale, the way PDF writes it. */
export type Matrix = [number, number, number, number, number, number];
/** First `a`, then `b`. */
export const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];

const isSpace = (c: number | undefined) => c === undefined || c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const DELIMITERS = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const isRegular = (c: number | undefined) => !isSpace(c) && !DELIMITERS.has(c!);
const textOf = (bytes: Uint8Array, from: number, to: number) => {
  let text = '';
  for (let i = from; i < to; i++) text += String.fromCharCode(bytes[i]!);
  return text;
};

/** Names are compared the way PDF does: #41 is the same as A. */
export const plainName = (name: string): string =>
  name.replace(/^\//, '').replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

const CHANNELS: Record<string, number> = { G: 1, DeviceGray: 1, I: 1, Indexed: 1, RGB: 3, DeviceRGB: 3, CMYK: 4, DeviceCMYK: 4 };

/**
 * Where a picture written into the content stops. The data may contain "EI" itself, so this goes by what PDFium goes by:
 * the size of the picture, or the end of its packing.
 */
function inlineEnd(bytes: Uint8Array, from: number, about: string): number {
  const value = (keys: string) => new RegExp(`/(?:${keys})(?!\\w)[\\s[]*/?([\\w.]+)`).exec(about)?.[1];
  const number = (keys: string) => Number(value(keys) ?? 0);
  const isEnd = (i: number) => bytes[i] === 0x45 && bytes[i + 1] === 0x49 && !isRegular(bytes[i + 2]);
  const after = (i: number, fits: (end: number) => boolean = () => true) => {
    while (i < bytes.length && !(isEnd(i) && fits(i))) i++;
    if (!(i < bytes.length)) throw new Error('This page content ends inside a picture.');
    return i + 2;
  };
  const rightAfter = (i: number) => {
    while (i < bytes.length && isSpace(bytes[i])) i++;
    return isEnd(i) ? i + 2 : 0;
  };
  const told = number('L|Length');
  if (told && rightAfter(from + told)) return rightAfter(from + told);
  let at = from;
  switch (value('F|Filter')) {
    case undefined: {
      const space = value('CS|ColorSpace');
      const bits = space ? number('BPC|BitsPerComponent') : 1;
      const size = (channels: number) => Math.ceil((number('W|Width') * bits * channels) / 8) * number('H|Height');
      const channels = space ? CHANNELS[space] : 1;
      if (channels) return after(from + size(channels));
      // A colour space with a name of its own. One, three and four channels are all there is to try.
      for (const n of [1, 3, 4]) if (rightAfter(from + size(n))) return rightAfter(from + size(n));
      throw new Error('This page has a picture whose size is not clear.');
    }
    case 'A85': case 'ASCII85Decode':
      while (at < bytes.length && bytes[at] !== 0x7e) at++;
      return after(at);
    case 'AHx': case 'ASCIIHexDecode':
      while (at < bytes.length && bytes[at] !== 0x3e) at++;
      return after(at);
    case 'RL': case 'RunLengthDecode':
      while (at < bytes.length && bytes[at] !== 128) at += bytes[at]! < 128 ? bytes[at]! + 2 : 2;
      return after(at + 1);
    case 'DCT': case 'DCTDecode':
      return after(from + jpegEnd(bytes.subarray(from), 2));
    case 'LZW': case 'LZWDecode':
      return after(lzwEnd(bytes, from, value('EarlyChange') === '0' ? 0 : 1));
    case 'Fl': case 'FlateDecode':
      return after(from, (end) => {
        try {
          return !!unzlibSync(bytes.subarray(from, end));
        } catch {
          return false;
        }
      });
    default:
      // Fax pictures. Decoding one only to find its end is not worth it: text follows the real one.
      return after(from, (end) => bytes.subarray(end + 2, end + 14).every((c) => isSpace(c) || (c > 32 && c < 127)));
  }
}

function lzwEnd(bytes: Uint8Array, from: number, early: number): number {
  let bit = 0;
  let known = 257;
  for (;;) {
    const width = known + early < 512 ? 9 : known + early < 1024 ? 10 : known + early < 2048 ? 11 : 12;
    let code = 0;
    for (const end = bit + width; bit < end; bit++) code = code * 2 + ((bytes[from + (bit >> 3)]! >> (7 - (bit & 7))) & 1);
    const at = from + Math.ceil(bit / 8);
    if (code === 257 || at > bytes.length) return at;
    known = code === 256 ? 257 : known + 1;
  }
}

/**
 * Adds what the content uses. Throws when it cannot be followed to its end, because then something may have been missed.
 * `onDraw` hears of every picture and form, with its place when `place` is the place of the content itself.
 */
export function scanContent(bytes: Uint8Array, usage: Usage, place?: Matrix, onDraw?: (name: string, place: Matrix) => void): void {
  let at = 0;
  let names: string[] = [];
  let numbers: number[] = [];
  const kept: Matrix[] = [];
  let picture = -1;
  const word = () => {
    const start = at;
    while (at < bytes.length && isRegular(bytes[at])) at++;
    return textOf(bytes, start, at);
  };
  const past = (byte: number) => {
    at = bytes.indexOf(byte, at) + 1;
    if (!at) throw new Error('This page content ends too early.');
  };
  while (at < bytes.length) {
    const c = bytes[at]!;
    if (isSpace(c)) at++;
    else if (c === 0x25) while (at < bytes.length && bytes[at] !== 10 && bytes[at] !== 13) at++;
    else if (c === 0x28) {
      let depth = 0;
      do {
        const s = bytes[at];
        if (s === 0x5c) at++;
        else if (s === 0x28) depth++;
        else if (s === 0x29) depth--;
        at++;
      } while (depth > 0 && at < bytes.length);
      if (depth > 0) throw new Error('This page content ends inside a string.');
    } else if (c === 0x3c && bytes[at + 1] === 0x3c) at += 2;
    else if (c === 0x3c) past(0x3e);
    else if (c === 0x2f) {
      at++;
      names.push(plainName(word()));
    } else if (!isRegular(c)) at++;
    else {
      const operator = word();
      if (/^[+\-.\d]/.test(operator)) {
        if (place) numbers.push(Number(operator));
        continue;
      }
      if (operator === 'true' || operator === 'false' || operator === 'null') continue;
      if (place) {
        if (operator === 'q') kept.push(place);
        else if (operator === 'Q') place = kept.pop() ?? place;
        else if (operator === 'cm') place = times(numbers.slice(-6) as Matrix, place);
        else if (operator === 'Do' && names.length) onDraw?.(names[names.length - 1]!, place);
        numbers = [];
      }
      const kind = BY_OPERATOR[operator];
      if (kind) for (const name of names) usage[kind].add(name);
      names = [];
      if (operator === 'BI') picture = at;
      else if (operator === 'ID' && picture >= 0) {
        at = inlineEnd(bytes, isSpace(bytes[at]) ? at + 1 : at, textOf(bytes, picture, at - 2));
        picture = -1;
      }
    }
  }
  if (picture >= 0) throw new Error('This page content ends inside a picture.');
}
