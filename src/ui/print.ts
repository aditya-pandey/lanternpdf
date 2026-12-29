/** Lays pages ready for the printer as pictures, so that paper shows what the screen shows: marks, turns and black boxes. */
import { INKS } from '../core/marker.ts';
import type { Book } from './book.svelte.ts';
import { paint } from './thumbs.ts';

/** More would fill the memory of most devices. */
export const MOST_SHEETS = 300;
/** Dots for each point: 200 to the inch, and for long files 130. */
const finely = (pages: number) => (pages > 60 ? 130 : 200) / 72;
const MOST_DOTS = 12_000_000;

/** Safari, and the window of the Mac app. */
export const WEBKIT = navigator.vendor.startsWith('Apple');
/** Height for each width of a picture that fits on Letter as well as A4, upright or lying. */
const ratio = ({ width, height }: { width: number; height: number }) => 0.995 * Math.min(height / width, height >= width ? 1.29 : 0.7);

const page = new CSSStyleSheet();
let sheets: HTMLElement | null = null;

/** Takes the sheets away again. */
export function clearSheets(): void {
  for (const img of sheets?.querySelectorAll('img') ?? []) URL.revokeObjectURL(img.src);
  sheets?.remove();
  sheets = null;
}

async function sheet(book: Book, n: number, fine: number): Promise<Blob> {
  const { upright, turn, marks, index } = book.leaves[n]!;
  const by = Math.min(fine, Math.sqrt(MOST_DOTS / (upright.width * upright.height)));
  const [width, height] = [Math.max(1, Math.round(upright.width * by)), Math.max(1, Math.round(upright.height * by))];
  const picture = await book.picture(n, width, height);
  const flat = document.createElement('canvas');
  paint(flat, picture, marks);
  picture.close();
  const context = flat.getContext('2d')!;
  context.globalCompositeOperation = 'multiply';
  if (book.file)
    for (const { areas, colour } of book.marked.filter((m) => m.index === index)) {
      context.fillStyle = `rgb(${INKS[colour].join()})`;
      for (const [x, y, w, h] of areas) context.fillRect(x * by, y * by, w * by, h * by);
    }
  let out = flat;
  if (turn) {
    out = document.createElement('canvas');
    [out.width, out.height] = turn % 180 ? [height, width] : [width, height];
    const turned = out.getContext('2d')!;
    turned.translate(out.width / 2, out.height / 2);
    turned.rotate((turn * Math.PI) / 180);
    turned.drawImage(flat, -width / 2, -height / 2);
  }
  return new Promise((yes, no) => out.toBlob((blob) => (blob ? yes(blob) : no(new Error('Not enough memory to print this file.'))), 'image/jpeg', 0.9));
}

/** Resolves to false when nobody waits for it any more. */
export async function laySheets(book: Book, onStep: (done: number) => void, wanted: () => boolean): Promise<boolean> {
  clearSheets();
  const all = book.leaves.length;
  if (all > MOST_SHEETS) throw new Error(`This file has ${all.toLocaleString('en')} pages. ${MOST_SHEETS} can be printed at once.`);
  const made = document.createElement('div');
  made.className = WEBKIT ? 'sheets by-width' : 'sheets';
  const drop = () => made.querySelectorAll('img').forEach((img) => URL.revokeObjectURL(img.src));
  try {
    for (let n = 0; n < all; n++) {
      onStep(n);
      const img = new Image();
      img.alt = `Page ${n + 1}`;
      img.src = URL.createObjectURL(await sheet(book, n, finely(all)));
      if (WEBKIT) img.style.aspectRatio = String(1 / ratio(book.leaves[n]!.size));
      made.append(img);
      await img.decode();
      if (!wanted()) return drop(), false;
    }
  } catch (error) {
    drop();
    throw error;
  }
  clearSheets();
  sheets = made;
  const { width, height } = book.leaves[0]!.size;
  page.replaceSync(`@page { margin: 0; size: ${width}pt ${height}pt; }`);
  if (!document.adoptedStyleSheets.includes(page)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, page];
  document.body.append(made);
  return true;
}
