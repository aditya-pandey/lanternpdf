/**
 * Packs the pictures of a finished file harder until the file is small enough. Text and drawings are never touched.
 * It only ever sees the finished file, so nothing that was left out or blacked out can come back.
 */
import { zlibSync } from 'fflate';
import { Album, type Packed, type Print } from '../engine/album.ts';
import { fitTables } from '../engine/huffman.ts';
import { bareJpeg, jpegCoarseness, usualCoarseness } from '../engine/jpeg.ts';
import type { Pdfium, Pixels, Size } from '../engine/pdfium.ts';
import { rasterOf, scaleDown, type Raster } from '../engine/scale.ts';
import { MOST_IN_CANVAS, type Codec } from './compile.ts';

export interface Shrunk {
  /** The sharpest file that fits, or the smallest one that can still be read. */
  bytes: Uint8Array<ArrayBuffer>;
  fits: boolean;
  /** How many pictures were packed again. When none was, the bytes are the very ones that came in. */
  softened: number;
  /** Dots per inch of the coarsest picture that was made coarser. Null when none was. */
  dots: number | null;
  /** The softest picture looks like one of a good scan with this many dots per inch. */
  like: number;
}

/**
 * Dots per inch and JPEG quality, from "nobody can tell" down to the last step that can still be read. Measured on scans of
 * letters, forms and photos. With fewer than 80 dots a blurred digit starts to look like another digit, and below a quality
 * of 0.25 blue ink turns grey.
 */
export const LADDER: readonly (readonly [dots: number, quality: number])[] = [
  [300, 0.85], [300, 0.8], [300, 0.78], [300, 0.75], [300, 0.65], [285, 0.65], [270, 0.61], [255, 0.57], [240, 0.53], [225, 0.49], [208, 0.45],
  [190, 0.41], [173, 0.38], [157, 0.36], [144, 0.34], [133, 0.31], [123, 0.29], [114, 0.27], [105, 0.25], [96, 0.25], [88, 0.25], [80, 0.25],
];
/** Packing a picture again always costs a little sharpness, so it has to be worth it. */
const WORTH_IT = 0.85;
/** Making a picture only slightly coarser blurs it and saves nothing. */
const NEARLY = 0.9;
/** Kept free at first, for the few bytes that the file grows around each picture. */
const HEADROOM = 0.005;
/** A size that has to be rounded may end up this much below a limit on dots. A4 at 300 dots per inch has 299.96. */
const ROUNDING = 0.99;
/** How many pixels are looked at to find the right step, and how many are kept at hand. No picture is larger than that either. */
const [SAMPLE, AT_HAND] = [45_000_000, 45_000_000];
const PASSES = 4;
/** Thousands of small pictures take long too, so no more than this many are looked at. */
const ENOUGH = 240;
/** Neither a canvas nor a JPEG can be wider or taller than about 65,000 dots, and Firefox stops at half of that. */
const LONGEST_SIDE = 30_000;
/** Equal letters stay equal when dots are joined evenly, and then a page of text takes far less room. 130 dots can weigh more than 150. */
const EVEN = [1, 2 / 3, 1 / 2, 2 / 5, 1 / 3, 1 / 4, 1 / 5, 1 / 6, 1 / 8, 1 / 10, 1 / 12, 1 / 16];
/** Small print is hard to read with fewer dots per inch than this. */
const FEWEST_IN_GREYS = 75;
/** Plain pages have hardly any soft steps from one pixel to the next. Photos, shades and the grain of paper are full of them. */
const [SOFT_STEP, FEW] = [4, 0.05];
/**
 * The 16 greys lie 17 apart, so a shade between two of them moves. If a pale one that fills this much of a page moves by more
 * than this, a shaded row vanishes into the paper. If many pixels do, the page changes as a whole.
 */
const [PALE, FILLS, MOVES, MANY] = [170, 0.01, 4, 0.2];
/** Print can come with a faint tint that nobody sees, and it still counts as grey. */
const TINT = 8;
/** The sizes written in the file next to a picture can take this many letters more or less. */
const NUMBERS = 8;

const area = ({ width, height }: Size) => width * height;

/** Browsers mean different things by the same quality. This finds what each of them has to be asked for. */
export function evenly(codec: Codec): Codec {
  const small: Pixels = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4).fill(255) };
  const known = new Map<number, Promise<number>>();
  const find = async (quality: number) => {
    let [low, high] = [0, 1];
    for (let i = 0; i < 9; i++) {
      const middle = (low + high) / 2;
      if (jpegCoarseness(await codec.jpeg(small, middle)) > usualCoarseness(quality)) low = middle;
      else high = middle;
    }
    return high;
  };
  return {
    async jpeg(pixels, quality) {
      if (!known.has(quality)) known.set(quality, find(quality));
      return codec.jpeg(pixels, await known.get(quality)!);
    },
  };
}

export async function shrink(engine: Pdfium, finished: Uint8Array<ArrayBuffer>, limit: number, codec: Codec, onStep: (done: number, of: number) => void = () => {}, most = SAMPLE): Promise<Shrunk> {
  const album = await Album.open(engine, finished);
  try {
    return await search(album, finished, limit, evenly(codec), onStep, most);
  } finally {
    album.close();
  }
}

async function search(album: Album, finished: Uint8Array<ArrayBuffer>, limit: number, codec: Codec, onStep: (done: number, of: number) => void, most: number): Promise<Shrunk> {
  const last = LADDER.length - 1;
  // A picture that only fits in a canvas when it is too coarse to read had better stay as it is.
  const prints = album.prints.filter((print) => held(print) === 1 || print.dots * held(print) >= LADDER[last]![0]);
  const rest = finished.length - prints.reduce((sum, p) => sum + p.weight, 0);
  if (!prints.length) return { bytes: finished, fits: finished.length <= limit, ...told(new Map()) };

  const sample = spread(prints, most);
  const hand = new Map<Print, Pixels>();
  const known = new Map<string, Packed | null>();
  const greys = new Map<string, Packed>();
  const plain = new Set<Print>();
  let done = 0;
  // Long files are often packed twice, because the first try rests on a guess.
  const work = sample.length * Math.ceil(Math.log2(LADDER.length)) + prints.length * (sample.length < prints.length ? 2 : 1);

  /** The picture as sharp as it may ever be needed. Null when it cannot be read, and then it stays as it is. */
  const take = (print: Print): Pixels | null => {
    const ready = hand.get(print);
    if (ready) return ready;
    const drawn = album.draw(print, sizeAt(print, LADDER[0]![0]));
    if (!drawn) return null;
    for (const [other, pixels] of hand) {
      if ([...hand.values()].reduce((sum, p) => sum + area(p), area(drawn)) <= AT_HAND) break;
      hand.delete(other);
      pixels.data = new Uint8ClampedArray(0);
    }
    hand.set(print, drawn);
    return drawn;
  };
  /** The picture in 16 greys. Several steps of the ladder share one size of it. */
  const plainly = (print: Print, from: Raster, size: Size): Packed => {
    const key = `${prints.indexOf(print)} ${size.width}`;
    if (!greys.has(key)) {
      // Very large pages are only at hand with fewer dots. Blown up again they would be blurred, and larger too.
      const whole = size.width > from.width ? album.draw(print, size) : null;
      const { width, height } = whole || size.width <= from.width ? size : from;
      greys.set(key, { pixels: { width, height }, bits: 4, grey: true, jpeg: false, data: inGreys(whole ?? scaleDown(from, width, height)) });
    }
    return greys.get(key)!;
  };
  /** The picture at a step of the ladder, or null when it had better stay as it is. */
  const at = async (print: Print, step: number): Promise<Packed | null> => {
    const [dots, quality] = LADDER[step]!;
    const { width, height } = sizeAt(print, dots);
    const key = `${prints.indexOf(print)} ${width} ${quality}`;
    if (!known.has(key)) {
      const pixels = take(print);
      let packed: Packed | null = null;
      if (pixels) {
        const inFewGreys = () => plainly(print, rasterOf(pixels), evenAt(print, dots));
        packed = plain.has(print) ? inFewGreys() : await pack(rasterOf(pixels), { width, height }, quality, codec, inFewGreys);
        // Once it is clear which way is better for a page, the other need not be tried again.
        if (packed.grey) plain.add(print);
      }
      known.set(key, packed && packed.data.length < print.weight * WORTH_IT ? packed : null);
      onStep(Math.min(++done, work), work);
    }
    return known.get(key)!;
  };

  /** What all pictures would weigh at a step, judged by the sample. */
  const guess = async (step: number): Promise<number> => {
    let [weight, dots] = [0, 0];
    const sizes = new Map<Print, number>();
    for (const print of sample) {
      const size = (await at(print, step))?.data.length ?? print.weight;
      sizes.set(print, size);
      weight += size;
      dots += area(sizeAt(print, LADDER[step]![0]));
    }
    return prints.reduce((sum, print) => sum + (sizes.get(print) ?? Math.min(print.weight, (weight / dots) * area(sizeAt(print, LADDER[step]![0])))), 0);
  };
  /** The first step that should fit. What was learnt from a finished file sets the guesses right. */
  let [around, factor] = [rest + limit * HEADROOM, 1];
  const firstFit = async (from: number): Promise<number> => {
    let [low, high] = [from, last];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (around + (await guess(middle)) * factor <= limit) high = middle;
      else low = middle + 1;
    }
    return low;
  };

  let best: { bytes: Uint8Array<ArrayBuffer>; swaps: Map<Print, Packed>; step: number } | null = null;
  let tooLarge = -1;
  let step = await firstFit(0);
  for (let pass = 1; ; pass++) {
    const swaps = new Map<Print, Packed>();
    for (const print of prints) {
      const packed = await at(print, step);
      if (packed) swaps.set(print, packed);
    }
    // Without a new picture the file stays the one that was checked, byte for byte.
    const bytes = swaps.size ? await album.save(swaps) : finished;
    if (bytes.length > limit) {
      tooLarge = step;
      if (step === last) return { bytes, fits: false, ...told(swaps, step) };
    } else {
      best = { bytes, swaps, step };
    }
    if (best && (pass >= PASSES || best.step - 1 <= tooLarge)) break;
    // Now the real weight of one step is known. With every picture weighed only the bytes around them were a guess.
    const weighed = await guess(step);
    if (sample.length === prints.length) around = bytes.length - weighed - prints.length * NUMBERS;
    else [around, factor] = [rest, (bytes.length - rest) / Math.max(1, weighed)];
    const next = await firstFit(tooLarge + 1);
    if (best && next >= best.step) break;
    step = next;
  }
  // Only as much as needed: pictures go back in as they were while there is room, those that saved least first.
  const saved = ([print, { data }]: [Print, Packed]) => print.weight - data.length + NUMBERS;
  let room = limit - best.bytes.length;
  const needed = new Map([...best.swaps].sort((a, b) => saved(a) - saved(b)).filter((swap, i, all) => (room -= saved(swap)) < 0 || i === all.length - 1));
  if (needed.size < best.swaps.size) {
    const bytes = await album.save(needed);
    if (bytes.length <= limit) best = { bytes, swaps: needed, step: best.step };
  }
  return { bytes: best.bytes, fits: true, ...told(best.swaps, best.step) };
}

/** What to tell people about pictures that were packed again. */
function told(swaps: Map<Print, Packed>, step = 0): Pick<Shrunk, 'softened' | 'dots' | 'like'> {
  const now = [...swaps].map(([print, { pixels, grey }]) => ({ dots: (print.dots * pixels.width) / print.pixels.width, coarser: pixels.width < print.pixels.width, grey }));
  const coarser = now.filter((p) => p.coarser).map((p) => p.dots);
  // A step of the ladder looks the same all over, whether it is the dots or the quality that a picture has to give up. Greys keep all their quality.
  const like = [...coarser, ...(now.some((p) => !p.grey) ? [LADDER[step]![0]] : [])];
  return { softened: swaps.size, dots: coarser.length ? Math.round(Math.min(...coarser)) : null, like: Math.round(Math.min(LADDER[0]![0], ...like)) };
}

/** An even spread over the file, up to a number of pixels. */
function spread(prints: Print[], most: number): Print[] {
  const all = prints.reduce((sum, print) => sum + area(sizeAt(print, LADDER[0]![0])), 0);
  const every = Math.ceil(Math.max(all / most, prints.length / ENOUGH));
  return prints.filter((_, i) => i % every === 0);
}

/** How much of its width and height a picture can keep in a canvas. */
const held = ({ pixels }: Print) => Math.min(1, Math.sqrt(MOST_IN_CANVAS / area(pixels)), LONGEST_SIDE / Math.max(pixels.width, pixels.height));

/** How many pixels a picture keeps at a number of dots per inch. Never more than it has. */
function sizeAt(print: Print, wanted: number): Size {
  const { pixels, dots } = print;
  const scale = Math.min(wanted < dots * NEARLY ? wanted / dots : 1, held(print));
  // Rounded up, because one dot less in a very narrow picture is a lot.
  return { width: Math.ceil(pixels.width * scale - 1e-6), height: Math.ceil(pixels.height * scale - 1e-6) };
}

/** Nearly the same number of dots, but as an even share of what the picture has. */
function evenAt(print: Print, wanted: number): Size {
  const share = EVEN.find((e) => print.dots * e <= wanted * 1.06 && area(print.pixels) * e ** 2 <= AT_HAND);
  if (!share || (share < 1 && print.dots * share < FEWEST_IN_GREYS * ROUNDING)) return sizeAt(print, wanted);
  return { width: Math.ceil(print.pixels.width * share - 1e-6), height: Math.ceil(print.pixels.height * share - 1e-6) };
}

/** As a JPEG, or in 16 greys where that is smaller. Text on plain paper is, and it stays sharper too. */
async function pack(from: Raster, size: Size, quality: number, codec: Codec, inFewGreys: () => Packed): Promise<Packed> {
  const pixels = scaleDown(from, size.width, size.height);
  const jpeg: Packed = { pixels: size, bits: 8, grey: false, jpeg: true, data: fitTables(bareJpeg(await codec.jpeg(pixels, quality))) };
  if (!isPlain(pixels)) return jpeg;
  const flat = inFewGreys();
  return flat.data.length < jpeg.data.length ? flat : jpeg;
}

/** True for a page without colours, shades or grain, which would turn into bands and specks in 16 greys. */
export function isPlain({ width, height, data }: Pixels): boolean {
  const all = width * height;
  const shades = new Uint32Array(256);
  let soft = 0;
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      const [red, green, blue] = [data[at]!, data[at + 1]!, data[at + 2]!];
      if (Math.max(red, green, blue) - Math.min(red, green, blue) > TINT) return false;
      const across = x ? Math.abs(green - data[at - 3]!) : 0;
      const down = y ? Math.abs(green - data[at + 1 - width * 4]!) : 0;
      if (((across && across <= SOFT_STEP) || (down && down <= SOFT_STEP)) && ++soft > all * FEW) return false;
      shades[green]!++;
    }
  }
  const moved = [...shades].map((n, shade) => (Math.abs(shade - Math.round(shade / 17) * 17) > MOVES ? n : 0));
  return !moved.some((n, shade) => shade >= PALE && n > all * FILLS) && moved.reduce((sum, n) => sum + n, 0) <= all * MANY;
}

/** Half a byte for each pixel, packed without loss. */
export function inGreys({ width, height, data }: Pixels): Uint8Array {
  const row = Math.ceil(width / 2);
  const packed = new Uint8Array(row * height);
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      const light = data[at]! * 0.299 + data[at + 1]! * 0.587 + data[at + 2]! * 0.114;
      packed[y * row + (x >> 1)]! |= Math.round(light / 17) << (x % 2 ? 0 : 4);
    }
  }
  return zlibSync(packed, { level: 6 });
}
