/**
 * Packs black and white pages the way fax machines do (CCITT Group 4, ITU-T T.6). Each row is told by how it differs from
 * the one above, so letters take little room and empty paper next to none. Nothing is lost.
 */
import { zlibSync } from 'fflate';
import type { Size } from './pdfium.ts';
import { sheetOf } from './sheet.ts';

/** One bit for each dot, 1 is black, rows start on a whole byte. */
interface Bits {
  bits: Uint8Array;
  width: number;
  height: number;
}

/** Codes as the standard prints them, each kept as its length * 65536 + its bits. */
const codes = (list: string) => Uint32Array.from(list.trim().split(/\s+/), (code) => (code.length << 16) | parseInt(code, 2));

/** Whole runs of 1792 to 2560 dots in steps of 64, the same for both colours. */
const LONG = `
  00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101
  000000010110 000000010111 000000011100 000000011101 000000011110 000000011111`;
/** Runs of 0 to 63 dots, then those of 64 to 1728 in steps of 64. A longer run is a step and then the rest, so every run ends with one of the first 64. */
const WHITE = codes(`
  00110101 000111 0111 1000 1011 1100 1110 1111
  10011 10100 00111 01000 001000 000011 110100 110101
  101010 101011 0100111 0001100 0001000 0010111 0000011 0000100
  0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010
  00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000
  00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010
  00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000
  01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100
  11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000
  01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111
  011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011
  ${LONG}`);
const BLACK = codes(`
  0000110111 010 11 10 011 0011 0010 00011
  000101 000100 0000100 0000101 0000111 00000100 00000111 000011000
  0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000
  00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001
  000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111
  000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111
  000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111
  000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111
  0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101
  0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110
  0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101
  ${LONG}`);
const LONGEST = 2560;
/** An edge lies up to three dots left or right of one in the row above: 3 left first, 3 right last. */
const NEAR = 3;
const BESIDE = codes('0000010 000010 010 1 011 000011 0000011');
/** Two edges in the row above have no match here. Two runs follow, told by their length. No more rows, said twice. */
const [PASS, RUNS, END] = [codes('0001')[0]!, codes('001')[0]!, codes('000000000001')[0]!];

/** Where the colour changes in a row that starts out white. Three times the end of the row follows, so nobody reads past it. */
function edgesOf(bits: Uint8Array, start: number, width: number, edges: Int32Array): void {
  let n = 0;
  let last = 0;
  for (let at = start, x = 0; x < width; at++, x += 8) {
    const byte = bits[at]!;
    if (byte === last) continue;
    // A 1 for each dot that differs from the one to its left.
    for (let changed = byte ^ ((byte >> 1) | (last & 128)); changed; ) {
      const first = Math.clz32(changed) - 24;
      edges[n++] = x + first;
      changed ^= 128 >> first;
    }
    last = byte & 1 ? 255 : 0;
  }
  // The last byte may go on after the row has ended.
  while (n && edges[n - 1]! >= width) n--;
  edges.fill(width, n, n + 3);
}

export function faxed(bits: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const row = Math.ceil(width / 8);
  // Above the first row lies white paper.
  let above = new Int32Array(width + 11).fill(width);
  let edges = new Int32Array(width + 11);
  /** No row takes more than this: two bytes for each dot, and some over for its two ends. */
  const most = width * 2 + 64;
  let out = new Uint8Array(most + (bits.length >> 3));
  let [to, held, waiting] = [0, 0, 0];
  const put = (code: number) => {
    const length = code >>> 16;
    held = (held << length) | (code & 0xffff);
    for (waiting += length; waiting >= 8; ) out[to++] = held >> (waiting -= 8);
    held &= (1 << waiting) - 1;
  };
  const run = (length: number, colour: Uint32Array) => {
    for (; length >= LONGEST; length -= LONGEST) put(colour[63 + LONGEST / 64]!);
    if (length >= 64) put(colour[63 + (length >> 6)]!);
    put(colour[length & 63]!);
  };

  for (let y = 0; y < height; y++) {
    if (out.length - to < most) {
      const larger = new Uint8Array(out.length * 2);
      larger.set(out);
      out = larger;
    }
    edgesOf(bits, y * row, width, edges);
    // Everything left of `x` is told. `next` is the edge that comes now, `same` the one above that goes the same way:
    // both are even where black begins and odd where it ends.
    for (let x = 0, next = 0, same = 0; x < width; ) {
      const edge = edges[next]!;
      const off = edge - above[same]!;
      if (above[same + 1]! < edge) {
        put(PASS);
        x = above[same + 1]!;
        same += 2;
        continue;
      }
      if (off >= -NEAR && off <= NEAR) {
        put(BESIDE[off + NEAR]!);
        x = edge;
        next++;
        same += same ? -1 : 1;
      } else {
        const black = next & 1;
        put(RUNS);
        run(edge - x, black ? BLACK : WHITE);
        x = edges[next + 1]!;
        run(x - edge, black ? WHITE : BLACK);
        next += 2;
      }
      while (above[same]! <= x && x < width) same += 2;
    }
    [above, edges] = [edges, above];
  }
  put(END);
  put(END);
  if (waiting) put((8 - waiting) << 16);
  return out.slice(0, to);
}

/** A PDF of one page that is this picture and nothing else. Nothing but specks grows when it is packed like a fax, so then the usual way takes over. */
export function faxPage(size: Size, { bits, width, height }: Bits): Uint8Array<ArrayBuffer> {
  const keys = '/BitsPerComponent 1 /ColorSpace /DeviceGray';
  const fax = faxed(bits, width, height);
  // Letters come nowhere near this, so they do not have to be packed twice.
  if (fax.length > bits.length / 4) {
    const usual = zlibSync(bits.map((byte) => ~byte));
    if (usual.length < fax.length) return sheetOf(size, { width, height }, `${keys} /Filter /FlateDecode`, usual);
  }
  return sheetOf(size, { width, height }, `${keys} /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns ${width} /Rows ${height} /BlackIs1 false >>`, fax);
}
