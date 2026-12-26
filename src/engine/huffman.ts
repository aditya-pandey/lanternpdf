/**
 * Packs a JPEG again with code tables that fit it, without changing the picture. Safari's engine writes the same tables
 * for every picture, which makes its files about a tenth larger than they need to be. Chrome fits them itself.
 */
const LONGEST = 16;
/** A table for pictures in general lists this many codes. One made for a single picture hardly ever does. */
const ALL = 162;

interface Component {
  id: number;
  /** Blocks of 8 by 8 it has in each group. */
  blocks: number;
  tables: [first: number, others: number];
}

interface Scan {
  /** Where the tables are listed, to be left out. */
  lists: [start: number, end: number][];
  /** Which code each table has for each run of 16 bits, as length * 256 + symbol. */
  codes: Map<number, Uint16Array>;
  components: Component[];
  groups: number;
  /** After how many groups the data starts anew at a full byte, or 0 for never. Safari's engine does it for every row of blocks. */
  every: number;
  /** Where the list of what is in the picture data starts, and where that data starts. */
  header: number;
  data: number;
}

/** The same picture with tables of its own, or the bytes as they came when that is no gain or cannot be done. */
export function fitTables(bytes: Uint8Array): Uint8Array {
  const scan = read(bytes);
  if (!scan) return bytes;
  const counts = new Map([...scan.codes.keys()].map((id) => [id, new Uint32Array(257)] as const));
  if (!symbols(bytes, scan, (table, symbol) => counts.get(table)![symbol]!++)) return bytes;

  const lists: number[] = [];
  const written = new Map<number, { code: Uint16Array; length: Uint8Array }>();
  for (const [id, count] of counts) {
    if (!count.some((n) => n)) continue;
    const { lengths, order } = fit(count);
    lists.push(id, ...lengths, ...order);
    written.set(id, inOrder(lengths, order));
  }

  const parts: Uint8Array[] = [];
  let at = 0;
  for (const [start, end] of scan.lists) {
    parts.push(bytes.subarray(at, start));
    at = end;
  }
  parts.push(bytes.subarray(at, scan.header), new Uint8Array([0xff, 0xc4, (lists.length + 2) >> 8, (lists.length + 2) & 255, ...lists]), bytes.subarray(scan.header, scan.data));

  const out = new Uint8Array(bytes.length * 2);
  let [to, held, bits] = [0, 0, 0];
  const put = (value: number, length: number) => {
    held = (held << length) | value;
    bits += length;
    while (bits >= 8) {
      const byte = (held >> (bits - 8)) & 255;
      out[to++] = byte;
      if (byte === 255) out[to++] = 0;
      bits -= 8;
    }
    held &= (1 << bits) - 1;
  };
  const finish = () => bits && put((1 << (8 - bits)) - 1, 8 - bits);
  symbols(bytes, scan, (table, symbol, extra, length) => {
    const { code, length: long } = written.get(table)!;
    put(code[symbol]!, long[symbol]!);
    if (length) put(extra, length);
  }, (marker) => {
    finish();
    out[to++] = 255;
    out[to++] = marker;
  });
  finish();
  parts.push(out.subarray(0, to), new Uint8Array([0xff, 0xd9]));

  const length = parts.reduce((sum, part) => sum + part.length, 0);
  if (length >= bytes.length) return bytes;
  const whole = new Uint8Array(length);
  let end = 0;
  for (const part of parts) {
    whole.set(part, end);
    end += part.length;
  }
  return whole;
}

/** Null for anything but the plain kind of JPEG that browsers write, with tables made for pictures in general. */
function read(bytes: Uint8Array): Scan | null {
  const u16 = (at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
  const lists: Scan['lists'] = [];
  const codes: Scan['codes'] = new Map();
  let frame: { id: number; across: number; down: number }[] = [];
  let [groups, every] = [0, 0];
  let general = false;
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff; ) {
    const marker = bytes[at + 1]!;
    const end = at + 2 + u16(at + 2);
    if (marker === 0xc4) {
      lists.push([at, end]);
      for (let from = at + 4; from + 17 <= end; ) {
        const lengths = bytes.subarray(from + 1, from + 17);
        const total = lengths.reduce((sum, n) => sum + n, 0);
        general ||= total === ALL;
        codes.set(bytes[from]!, lookup(lengths, bytes.subarray(from + 17, from + 17 + total)));
        from += 17 + total;
      }
    } else if (marker === 0xc0) {
      frame = Array.from({ length: bytes[at + 9]! }, (_, i) => ({ id: bytes[at + 10 + i * 3]!, across: bytes[at + 11 + i * 3]! >> 4, down: bytes[at + 11 + i * 3]! & 15 }));
      const [across, down] = [Math.max(...frame.map((c) => c.across)), Math.max(...frame.map((c) => c.down))];
      groups = Math.ceil(u16(at + 7) / (8 * across)) * Math.ceil(u16(at + 5) / (8 * down));
    } else if (marker === 0xdd) every = u16(at + 4);
    else if (marker === 0xda) {
      const count = bytes[at + 4]!;
      if (!general || count !== frame.length || !groups) return null;
      const components = Array.from({ length: count }, (_, i): Component | undefined => {
        const [id, tables] = [bytes[at + 5 + i * 2]!, bytes[at + 6 + i * 2]!];
        const part = frame.find((c) => c.id === id);
        // A picture in one colour is stored block by block, whatever it says about groups.
        return part && { id, blocks: count === 1 ? 1 : part.across * part.down, tables: [tables >> 4, 16 + (tables & 15)] };
      });
      if (components.some((c) => !c || !codes.has(c.tables[0]) || !codes.has(c.tables[1])) || (count === 1 && (frame[0]!.across > 1 || frame[0]!.down > 1))) return null;
      return { lists, codes, components: components as Component[], groups, every, header: at, data: end };
    }
    at = end;
  }
  return null;
}

function inOrder(lengths: ArrayLike<number>, order: ArrayLike<number>): { code: Uint16Array; length: Uint8Array } {
  const [code, length] = [new Uint16Array(256), new Uint8Array(256)];
  let [next, nth] = [0, 0];
  for (let long = 1; long <= LONGEST; long++, next <<= 1) {
    for (let i = 0; i < lengths[long - 1]!; i++, nth++, next++) {
      code[order[nth]!] = next;
      length[order[nth]!] = long;
    }
  }
  return { code, length };
}

function lookup(lengths: Uint8Array, order: Uint8Array): Uint16Array {
  const { code, length } = inOrder(lengths, order);
  const found = new Uint16Array(1 << LONGEST);
  for (const symbol of order) {
    const [first, left] = [code[symbol]!, LONGEST - length[symbol]!];
    found.fill((length[symbol]! << 8) | symbol, first << left, (first + 1) << left);
  }
  return found;
}

/** Reads through the picture data and hands over each code with the bits that follow it. False when the data is not as it should be. */
function symbols(bytes: Uint8Array, { codes, components, groups, every, data }: Scan, visit: (table: number, symbol: number, extra: number, length: number) => void, pause: (marker: number) => void = () => {}): boolean {
  let [at, held, bits] = [data, 0, 0];
  /** Past the end come ones, as the format says. */
  const fill = () => {
    while (bits <= 16) {
      let byte = 255;
      if (at < bytes.length && !(bytes[at] === 255 && bytes[at + 1] !== 0)) {
        byte = bytes[at]!;
        at += byte === 255 ? 2 : 1;
      } else spare += 8;
      held = ((held & 0xffffff) << 8) | byte;
      bits += 8;
    }
  };
  let spare = 0;
  /** The next code of a table, or -1. */
  const next = (table: Uint16Array): number => {
    fill();
    const found = table[(held >>> (bits - 16)) & 0xffff]!;
    if (!found) return -1;
    bits -= found >> 8;
    return found & 255;
  };
  const take = (length: number): number => {
    fill();
    bits -= length;
    return (held >>> bits) & ((1 << length) - 1);
  };
  const parts = components.flatMap(({ blocks, tables: [first, others] }) => Array.from({ length: blocks }, () => ({ first, others, a: codes.get(first)!, b: codes.get(others)! })));
  /** Nothing may be missing before a marker, and nothing may be left over but the filling of the last byte. */
  const endsWith = (marker: number) => bits >= spare && bits - spare <= 8 && bytes[at] === 0xff && bytes[at + 1] === marker;
  for (let group = 0; group < groups; group++) {
    if (every && group && group % every === 0) {
      const marker = 0xd0 + ((group / every - 1) % 8);
      if (!endsWith(marker)) return false;
      pause(marker);
      at += 2;
      held = bits = spare = 0;
    }
    for (const { first, others, a, b } of parts) {
      const size = next(a);
      if (size < 0 || size > 11) return false;
      visit(first, size, size ? take(size) : 0, size);
      for (let n = 1; n < 64; n++) {
        const symbol = next(b);
        if (symbol < 0) return false;
        const long = symbol & 15;
        visit(others, symbol, long ? take(long) : 0, long);
        if (!symbol) break;
        n += symbol >> 4;
        if (n > 63) return false;
      }
    }
  }
  return endsWith(0xd9);
}

/** The shortest codes for how often each symbol comes up, none longer than 16 bits, as the JPEG standard works them out (K.2). */
export function fit(count: Uint32Array): { lengths: number[]; order: number[] } {
  const often = [...count];
  // One more symbol, so that no real one gets a code of ones only. The format forbids that.
  often[256] = 1;
  const size = new Array<number>(257).fill(0);
  const others = new Array<number>(257).fill(-1);
  const rarest = (but = -1) => {
    let found = -1;
    for (let i = 0; i <= 256; i++) if (often[i] && i !== but && (found < 0 || often[i]! <= often[found]!)) found = i;
    return found;
  };
  for (let a = rarest(), b = rarest(a); b >= 0; a = rarest(), b = rarest(a)) {
    often[a]! += often[b]!;
    often[b] = 0;
    for (size[a]!++; others[a]! >= 0; size[a]!++) a = others[a]!;
    others[a] = b;
    for (size[b]!++; others[b]! >= 0; size[b]!++) b = others[b]!;
  }
  const lengths = new Array<number>(258).fill(0);
  for (const long of size) if (long) lengths[long]!++;
  for (let long = 257; long > LONGEST; long--) {
    while (lengths[long]! > 0) {
      let shorter = long - 2;
      while (!lengths[shorter]) shorter--;
      lengths[long]! -= 2;
      lengths[long - 1]!++;
      lengths[shorter + 1]! += 2;
      lengths[shorter]!--;
    }
  }
  let longest = LONGEST;
  while (!lengths[longest]) longest--;
  lengths[longest]!--;
  const order = Array.from({ length: 256 }, (_, i) => i).filter((i) => size[i]).sort((a, b) => size[a]! - size[b]! || a - b);
  return { lengths: lengths.slice(1, LONGEST + 1), order };
}
