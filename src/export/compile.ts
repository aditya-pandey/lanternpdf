/** Builds one finished PDF from the pages the recipe asks for. */
import { zlibSync } from 'fflate';
import type { Mark } from '../core/recipe.ts';
import { Original } from '../engine/layers.ts';
import { bytesSource, type Box, type PdfDocument, type Pdfium, type Pixels, type Size } from '../engine/pdfium.ts';
import { scrub, type Picture } from '../engine/scrub.ts';
import { copyFault } from './look.ts';
import { tellingPages } from './spelling.ts';

export interface Placed {
  source: string;
  index: number;
  turn: number;
  marks: Mark[];
}

export interface Codec {
  jpeg(pixels: Pixels, quality: number): Promise<Uint8Array>;
}

export interface Request {
  pages: Placed[];
  scrub: boolean;
  /** Blacked-out pages that go into other files of the same export. What is under their boxes must not get out here. */
  elsewhere?: Pick<Placed, 'source' | 'index' | 'marks'>[];
}

/** Something was blacked out in this export, so any doubt must stop it. */
export const isStrict = ({ pages, elsewhere = [] }: Request): boolean => [...pages, ...elsewhere].some((page) => page.marks.length > 0);

/** Sharp enough to print. */
const DPI = 300;
/** A phone holds no more than this in one canvas, and writing a JPEG needs one. A3 fits. */
export const MOST_IN_CANVAS = 16_000_000;
/** Large drawings may have more, as long as they pack well without a JPEG. A1 still gets 210 dpi. */
const MOST_PIXELS = 36_000_000;

export function pixelSize({ width, height }: Size, most: number): Size {
  const scale = Math.min(DPI / 72, Math.sqrt(most / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Boxes grow to whole pixels, so no edge of a letter shows through. */
export function boxInPixels(mark: Mark, { width, height }: Size): Box {
  return {
    left: Math.max(0, Math.floor(mark.x * width)),
    top: Math.max(0, Math.floor(mark.y * height)),
    right: Math.min(width, Math.ceil((mark.x + mark.width) * width)),
    bottom: Math.min(height, Math.ceil((mark.y + mark.height) * height)),
  };
}

export function paintBoxes(pixels: Pixels, marks: Mark[]): void {
  const whole = new Uint32Array(pixels.data.buffer);
  for (const mark of marks) {
    const { left, top, right, bottom } = boxInPixels(mark, pixels);
    for (let y = top; y < bottom; y++) whole.fill(0xff000000, y * pixels.width + left, y * pixels.width + right);
  }
}

/**
 * The positions whose original must stay out of the file: pages that are blacked out or that depend on a hidden layer.
 * Next to a black-out, also pages that hold something from under a box, a font that tells of the words there, or anything
 * outside their visible part: half of a double page often carries the other half along, out of sight.
 * `units` says how many points one unit of each page stands for, over 72.
 */
export async function onlyAsPictures({ pages, elsewhere = [] }: Request, sources: Map<string, PdfDocument>): Promise<{ only: Set<number>; units: number[] }> {
  const only = new Set<number>();
  const units: number[] = [];
  const black = [...pages, ...elsewhere].filter((page) => page.marks.length);
  const read = (id: string) => Original.read(sources.get(id)!, [...new Set([...pages, ...black].flatMap((page) => (page.source === id ? [page.index] : [])))]);
  const sizes = new Set(black.map((page) => sources.get(page.source)!.original?.size));
  const first = [...new Set([...pages, ...black].map((page) => page.source))].filter((id) => sizes.has(sources.get(id)!.original?.size));
  const originals = new Map<string, Original>();
  for (const id of first) originals.set(id, await read(id));
  const secrets = black.flatMap(({ source, index, marks }) => originals.get(source)!.under(index, marks.map((mark) => sources.get(source)!.areaOf(index, mark))));
  if (black.length) for (const position of tellingPages(pages, elsewhere, (id) => originals.get(id), sources)) only.add(position);
  // Files without a black-out are looked at one by one, because each is held in memory whole.
  for (const id of new Set([...first, ...pages.map((page) => page.source)])) {
    const original = originals.get(id) ?? (await read(id));
    for (const [position, { source, index, marks }] of pages.entries()) {
      if (source !== id) continue;
      units[position] = original.unit(index);
      if (marks.length || original.hides(index) || (black.length && (sources.get(id)!.hidesOutside(index) || original.holds(index, secrets)))) only.add(position);
    }
  }
  return { only, units };
}

/** Packs the pixels without loss, as grey when they are. */
function pack({ width, height, data }: Pixels): { grey: boolean; data: Uint8Array } {
  let grey = true;
  for (let i = 0; grey && i < data.length; i += 4) grey = data[i] === data[i + 1] && data[i] === data[i + 2];
  const channels = grey ? 1 : 3;
  const raw = new Uint8Array(width * height * channels);
  for (let from = 0, to = 0; from < data.length; from += 4) for (let c = 0; c < channels; c++) raw[to++] = data[from + c]!;
  return { grey, data: zlibSync(raw, { level: 3 }) };
}

/** Draws a page as the screen shows it, black-outs included. Text and drawings stay lossless, photos become a JPEG. */
async function picture(source: PdfDocument, page: Placed, unit: number, codec: Codec, most = MOST_PIXELS): Promise<Picture> {
  const size = source.size(page.index);
  const { width, height } = pixelSize({ width: size.width * unit, height: size.height * unit }, most);
  const pixels = source.render(page.index, width, height);
  paintBoxes(pixels, page.marks);
  const flat = { size, turn: page.turn, unit, pixels: { width, height }, jpeg: false, ...pack(pixels) };
  if (most > MOST_IN_CANVAS && width * height > MOST_IN_CANVAS) {
    return flat.data.length < (width * height) / 8 ? flat : picture(source, page, unit, codec, MOST_IN_CANVAS);
  }
  const jpeg = await codec.jpeg(pixels, 0.85);
  return jpeg.length < flat.data.length ? { ...flat, grey: false, jpeg: true, data: jpeg } : flat;
}

/** Copies the other pages into a new file, and says where each page of the finished one comes from. */
function assemble(engine: Pdfium, sources: Map<string, PdfDocument>, { pages }: Request, pictures: Map<number, Picture>, onPage: () => void): { bytes: Uint8Array; order: (Picture | number)[] } {
  // Not closed after an error: PDFium may be beyond answering, and this worker ends with the run anyway.
  const out = engine.create();
  const order: (Picture | number)[] = [];
  // One import per source, so pages that share fonts and pictures keep sharing them.
  // Only a page with fields that comes twice is imported twice, because flattening writes into what copies share.
  const imports = new Map<string, number[]>();
  const seen = new Map<string, number>();
  for (const [position, { source, index }] of pages.entries()) {
    if (pictures.has(position)) {
      order[position] = pictures.get(position)!;
      continue;
    }
    const before = seen.get(`${source} ${index}`) ?? 0;
    seen.set(`${source} ${index}`, before + 1);
    const key = `${source} ${before && sources.get(source)!.hasFields(index) ? before : 0}`;
    imports.set(key, [...(imports.get(key) ?? []), position]);
  }
  for (const positions of imports.values()) {
    const first = out.pageCount;
    out.importPages(sources.get(pages[positions[0]!]!.source)!, positions.map((p) => pages[p]!.index));
    positions.forEach((position, i) => {
      order[position] = first + i;
      out.turn(first + i, pages[position]!.turn);
      out.flattenFields(first + i);
      onPage();
    });
  }
  const bytes = out.save();
  out.close();
  return { bytes, order };
}

/**
 * Fields become part of their page, and PDFium cannot do that for each one: some have no look of their own, others an old
 * one. The table shows them right, so such a page is saved the way the table shows it.
 */
function misdrawnFields(engine: Pdfium, finished: Uint8Array, { pages, scrub }: Request, sources: Map<string, PdfDocument>, pictures: Map<number, Picture>): number[] {
  const filled = [...pages.entries()].filter(([position, { source, index }]) => !pictures.has(position) && sources.get(source)!.hasFields(index));
  if (!filled.length) return [];
  const file = engine.open(bytesSource(finished));
  try {
    return filled.filter(([position, { source, index, turn }]) => copyFault(sources.get(source)!, index, turn, file, position, scrub)).map(([position]) => position);
  } finally {
    file.close();
  }
}

export async function compile(
  engine: Pdfium,
  sources: Map<string, PdfDocument>,
  request: Request,
  codec: Codec,
  onPage: (done: number) => void = () => {},
): Promise<Uint8Array<ArrayBuffer>> {
  const strict = isStrict(request);
  const options = { scrub: request.scrub || strict, strict };
  const pictures = new Map<number, Picture>();
  const { only, units } = await onlyAsPictures(request, sources);
  let wanted: Iterable<number> = only;
  for (;;) {
    // The original of these never enters the new file. Only a picture of it does, taken after the boxes are painted.
    for (const position of wanted) {
      const page = request.pages[position]!;
      pictures.set(position, await picture(sources.get(page.source)!, page, units[position]!, codec));
      onPage(pictures.size);
    }
    let done = pictures.size;
    const { bytes, order } = assemble(engine, sources, request, pictures, () => onPage(++done));
    const { bytes: finished, unread } = await scrub(bytes, { ...options, pages: order });
    // Nobody can say what a page uses if its content cannot be followed. Without hidden data to remove, it simply keeps everything.
    wanted = [...(options.scrub ? unread : []), ...misdrawnFields(engine, finished, { ...request, scrub: options.scrub }, sources, pictures)];
    if (![...wanted].length) return finished;
  }
}
