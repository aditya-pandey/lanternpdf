/** Puts the letters of a page together as text and lines. Pure arithmetic, so it knows nothing of PDFium. */
export type Way = 0 | 90 | 180 | 270;

/** What PDFium tells about each letter, as the page is seen: points from its top left corner. */
export interface Glyphs {
  codes: Uint32Array;
  /** Left, top, right and bottom of each. */
  boxes: Float32Array;
  /** Degrees clockwise in which the writing runs. */
  ways: Float32Array;
  kinds: Uint8Array;
}
/** Not in the file: a space or a new line that PDFium worked out from the distances. */
export const MADE = 1;
/** Outside the page as it is seen. */
export const ASTRAY = 2;
export const HYPHEN = 4;

export interface Line {
  /** Its letters in the text of the page: from `at`, up to but without `to`. */
  at: number;
  to: number;
  x: number;
  y: number;
  width: number;
  height: number;
  way: Way;
}
export interface Layer {
  text: string;
  /** Left, top, right and bottom for each place in `text`. */
  boxes: Float32Array;
  lines: Line[];
}

const RETURN = 13;
const NEW_LINE = 10;
/** A hyphen that only stands there because the line ended. Some fonts call every hyphen so, and PDFium tells which is which. */
export const SOFT = '\u00ad';
/** Times the height of the letters. A wider gap is a gap between columns. */
const APART = 1.6;

const upright = (degrees: number): Way | null => {
  const near = Math.round(degrees / 90) * 90;
  return Math.abs(degrees - near) < 6 ? (((near % 360) + 360) % 360) as Way : null;
};

export function layerOf({ codes, boxes, ways, kinds }: Glyphs): Layer {
  let text = '';
  const places: number[] = [];
  const lines: Line[] = [];
  let line: (Line & { right: number; bottom: number }) | null = null;
  let slanted = false;
  /** A space at the end of a line belongs to it, but only once something follows does it have a width. */
  let gap = -1;

  const end = () => {
    if (line) lines.push({ at: line.at, to: line.to, x: line.x, y: line.y, width: line.right - line.x, height: line.bottom - line.y, way: line.way });
    line = null;
    gap = -1;
  };
  const put = (char: string, box: ArrayLike<number>) => {
    text += char;
    for (let unit = 0; unit < char.length; unit++) places.push(box[0]!, box[1]!, box[2]!, box[3]!);
  };

  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!;
    const kind = kinds[i]!;
    if (kind & ASTRAY) {
      end();
      continue;
    }
    if (code === RETURN || code === NEW_LINE) {
      if (code === NEW_LINE || codes[i + 1] !== NEW_LINE) {
        end();
        if (text && !text.endsWith('\n')) put('\n', places.slice(-4));
      }
      continue;
    }
    const box = boxes.subarray(i * 4, i * 4 + 4);
    const char = kind & HYPHEN ? SOFT : code === 0xad ? '-' : code < 32 || code === 0xfffe || code === 0xffff ? ' ' : code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? '\ufffd' : String.fromCodePoint(code);
    if (kind & MADE) {
      if (!line) continue;
      gap = places.length;
      line.to = text.length + char.length;
      put(char, [line.right, line.y, line.right, line.bottom]);
      continue;
    }
    const way = upright(ways[i]!);
    const flat = way === null || way % 180 === 0;
    if (line) {
      const [from, to] = flat ? [0, 2] : [1, 3];
      const before: ArrayLike<number> = places.slice((gap < 0 ? places.length : gap) - 4, gap < 0 ? undefined : gap);
      const high = Math.max(flat ? line.bottom - line.y : line.right - line.x, 1);
      const middle = flat ? (box[1]! + box[3]!) / 2 - (line.y + line.bottom) / 2 : (box[0]! + box[2]!) / 2 - (line.x + line.right) / 2;
      const apart = Math.max(box[from]! - before[to]!, before[from]! - box[to]!);
      if (slanted || way !== line.way || Math.abs(middle) > high * 0.6 || apart > high * APART) end();
      else if (gap >= 0) {
        // The worked-out space fills the room between its neighbours, whichever way the writing runs.
        const forward = box[from]! >= before[from]!;
        places[gap + from] = forward ? before[to]! : box[to]!;
        places[gap + to] = forward ? box[from]! : before[from]!;
        gap = -1;
      }
    }
    const at = text.length;
    put(char, box);
    if (line) {
      line.to = text.length;
      line.x = Math.min(line.x, box[0]!);
      line.y = Math.min(line.y, box[1]!);
      line.right = Math.max(line.right, box[2]!);
      line.bottom = Math.max(line.bottom, box[3]!);
    } else {
      line = { at, to: text.length, x: box[0]!, y: box[1]!, width: 0, height: 0, right: box[2]!, bottom: box[3]!, way: way ?? 0 };
      slanted = way === null;
    }
  }
  end();
  return { text, boxes: Float32Array.from(places), lines };
}
