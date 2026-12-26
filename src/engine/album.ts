/** Finds the pictures of a finished file and swaps them for smaller ones. Nothing else in the file changes. */
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFContext, type PDFObject } from '@cantoo/pdf-lib';
import { unzlibSync } from 'fflate';
import { jpegSize, jpxColours } from './jpeg.ts';
import { dictOf, follow, get, nameOf, resourcesOf, rootsOf, walk } from './layers.ts';
import { bytesSource, type PdfDocument, type Pdfium, type Pixels, type Shown, type Size } from './pdfium.ts';

/** One picture in the file, however often it is drawn. */
export interface Print {
  pixels: Size;
  /** Dots per inch where it is drawn largest. */
  dots: number;
  /** Bytes it takes now. */
  weight: number;
}

/** What takes the place of a picture. */
export interface Packed {
  pixels: Size;
  /** Bits for each pixel, or for each of its three colours. */
  bits: 4 | 8;
  grey: boolean;
  jpeg: boolean;
  data: Uint8Array;
}

const N = (name: string) => PDFName.of(name);
/** Smaller ones are not worth the trouble. */
const LIGHTEST = 1500;
/** These say how the bytes of a picture are to be read, so they change with the bytes. */
const HOW_TO_READ = ['Width', 'Height', 'BitsPerComponent', 'ColorSpace', 'Decode', 'Filter', 'DecodeParms'];
/** With one of these a page says for itself what plain colours mean. New pictures come in plain colours. */
const OWN_COLOURS = ['DefaultGray', 'DefaultRGB', 'DefaultCMYK'];

interface Entry extends Print {
  ref: PDFRef;
  stream: PDFRawStream;
  page: number;
  nth: number;
}

export class Album {
  private constructor(
    private readonly pdf: PDFDocument,
    private readonly file: PdfDocument,
    /** Everything in the file as it was. */
    private readonly objects: [PDFRef, PDFObject][],
    private readonly entries: Entry[],
  ) {}

  static async open(engine: Pdfium, bytes: Uint8Array): Promise<Album> {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: Infinity });
    const file = engine.open(bytesSource(bytes));
    const { context } = pdf;
    const used = usedFrom(context, context.trailerInfo.Root);
    // The lists that the saver wrote about the objects are left out, because they are written anew.
    const objects = context.enumerateIndirectObjects().filter(([ref]) => used.has(ref) || (context.delete(ref), false));
    const refs = new Map(objects.map(([ref, object]) => [object, ref] as const));
    const entries = new Map<PDFRawStream, Entry>();
    const unclear = alsoElsewhere(pdf);
    for (const [page, { node }] of pdf.getPages().entries()) {
      const near = picturesNear(pdf, node, unclear);
      const unit = get(context, node, 'UserUnit');
      const inch = 72 / (unit instanceof PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1);
      file.eachShown(page, (shown, nth) => {
        const { pixels, place, weight } = shown;
        const dots = Math.min(pixels.width / place.width, pixels.height / place.height) * inch;
        const twins = near.get(weight);
        if (!twins || !(dots > 0) || !Number.isFinite(dots)) return;
        const raw = shown.raw();
        const streams = twins.filter(({ contents }) => sameBytes(contents, raw));
        // The same bytes may be read in two ways. Then nobody can say which of them this is.
        const how = new Set(streams.map(({ dict }) => HOW_TO_READ.map((key) => String(dict.get(N(key)))).join()));
        for (const stream of streams) {
          if (how.size > 1) unclear.add(stream);
          const known = entries.get(stream);
          if (known) known.dots = Math.min(known.dots, dots);
          else entries.set(stream, { pixels, dots, weight, ref: refs.get(stream)!, stream, page, nth });
        }
      });
    }
    return new Album(pdf, file, objects, [...entries.values()].filter(({ stream }) => !unclear.has(stream)));
  }

  /** The pictures that can be packed again. */
  get prints(): Print[] {
    return this.entries;
  }

  /** The picture at another size, or null when it cannot be read. */
  draw(print: Print, { width, height }: Size): Pixels | null {
    const { page, nth } = print as Entry;
    let found: Pixels | null = null;
    try {
      this.file.eachShown(page, (shown) => (found = shown.draw(width, height)), nth);
    } catch (error) {
      // This is how PDFium runs out of memory on some very large pictures.
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    }
    return found && isDark(found) ? null : found;
  }

  /** The file with other pictures in it. Those that are not mentioned stay as they were. */
  async save(swaps: Map<Print, Packed>): Promise<Uint8Array<ArrayBuffer>> {
    const { context } = this.pdf;
    for (const [ref, object] of this.objects) context.assign(ref, object);
    for (const [print, packed] of swaps) {
      const { ref, stream } = print as Entry;
      context.assign(ref, this.swapped(stream.dict, packed));
    }
    // A colour profile that only the old picture used would stay behind.
    const used = usedFrom(context, context.trailerInfo.Root);
    for (const [ref] of this.objects) if (!used.has(ref)) context.delete(ref);
    return (await this.pdf.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: Infinity })) as Uint8Array<ArrayBuffer>;
  }

  /** Masks and layers stay. */
  private swapped(old: PDFDict, { pixels, bits, grey, jpeg, data }: Packed): PDFRawStream {
    const dict = PDFDict.withContext(old.context);
    for (const [key, value] of old.entries()) if (!HOW_TO_READ.includes(key.decodeText()) && key.decodeText() !== 'Length') dict.set(key, value);
    const about = { Width: PDFNumber.of(pixels.width), Height: PDFNumber.of(pixels.height), BitsPerComponent: PDFNumber.of(bits), ColorSpace: N(grey ? 'DeviceGray' : 'DeviceRGB'), Filter: N(jpeg ? 'DCTDecode' : 'FlateDecode') };
    for (const [key, value] of Object.entries(about)) dict.set(N(key), value);
    return PDFRawStream.of(dict, data);
  }

  close(): void {
    this.file.close();
  }
}

/** The numbers of all objects that something leads to. */
function usedFrom(context: PDFContext, root: PDFObject | undefined): Set<PDFRef> {
  const used = new Set<PDFRef>();
  const queue = [root];
  while (queue.length) {
    let object = queue.pop();
    if (object instanceof PDFRef) {
      if (used.has(object)) continue;
      used.add(object);
      object = context.lookup(object);
    }
    for (const value of object instanceof PDFArray ? object.asArray() : (dictOf(object)?.values() ?? [])) queue.push(value);
  }
  return used;
}

/** PDFium hands out a black picture, and no error, when memory runs out half way. A picture that really is black takes no room anyway. */
function isDark({ data }: Pixels): boolean {
  for (let i = 0; i < data.length; i += 4) if (data[i] || data[i + 1] || data[i + 2]) return false;
  return true;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return a.length === b.length;
}

/**
 * Pictures that something other than a plain drawing on a page uses too: a pattern, a note, a letter or a mask.
 * How large they are shown there is not known, so they stay as they are.
 */
function alsoElsewhere(pdf: PDFDocument): Set<PDFObject> {
  const { context } = pdf;
  const found = new Set<PDFObject>();
  const others: (PDFObject | undefined)[] = [];
  const forms = new Set<PDFObject>();
  const plainly = (resources: PDFDict | undefined) => {
    for (const [key, value] of resources?.entries() ?? []) if (key !== N('XObject')) others.push(value);
    for (const drawn of dictOf(get(context, resources, 'XObject'))?.values().map((value) => follow(context, value)) ?? []) {
      if (!(drawn instanceof PDFRawStream) || forms.has(drawn)) continue;
      forms.add(drawn);
      for (const [key, value] of drawn.dict.entries()) if (key !== N('Resources')) others.push(value);
      plainly(dictOf(get(context, drawn.dict, 'Resources')));
    }
  };
  for (const { node } of pdf.getPages()) {
    plainly(resourcesOf(context, node));
    others.push(node.get(N('Annots')));
  }
  const seen = new Set<PDFObject>();
  while (others.length) {
    const object = follow(context, others.pop());
    if (!object || seen.has(object)) continue;
    seen.add(object);
    const dict = dictOf(object);
    if (nameOf(get(context, dict, 'Subtype')) === 'Image') found.add(object);
    if (nameOf(get(context, dict, 'Type')) === 'Page') continue;
    for (const value of object instanceof PDFArray ? object.asArray() : (dict?.values() ?? [])) others.push(value);
  }
  return found;
}

/** The pictures within reach of a page that can be packed again, by the number of their bytes. `unclear` gets those that had better stay. */
function picturesNear(pdf: PDFDocument, page: PDFDict, unclear: Set<PDFObject>): Map<number, PDFRawStream[]> {
  const { context } = pdf;
  const found = new Map<number, PDFRawStream[]>();
  let ownColours = false;
  walk(context, rootsOf(context, page), (object, key) => {
    ownColours ||= key === 'ColorSpace' && object instanceof PDFDict && OWN_COLOURS.some((name) => object.has(N(name)));
    if (object instanceof PDFRawStream && nameOf(get(context, object.dict, 'Subtype')) === 'Image' && object.contents.length >= LIGHTEST && isOrdinary(object)) {
      found.set(object.contents.length, [...(found.get(object.contents.length) ?? []), object]);
    }
    return true;
  });
  if (ownColours) for (const picture of [...found.values()].flat()) unclear.add(picture);
  return found;
}

/**
 * Stencils and pictures with a colour that means "nothing" only work dot for dot. Where a mask hides a part of a picture,
 * often black, that part would run into the edge of what is seen.
 */
export function isOrdinary({ dict, contents }: PDFRawStream): boolean {
  const { context } = dict;
  const value = (key: string): PDFObject | undefined => get(context, dict, key);
  const number = (key: string) => (value(key) instanceof PDFNumber ? (value(key) as PDFNumber).asNumber() : 0);
  if (value('ImageMask') === PDFBool.True || value('Mask') || number('SMaskInData') || (value('SMask') instanceof PDFRawStream && !hidesNothing(value('SMask') as PDFRawStream))) return false;
  const filters = [value('Filter')].flatMap((f) => (f instanceof PDFArray ? f.asArray().map((one) => follow(context, one)) : [f])).map(nameOf);
  if (filters.at(-1) === 'JPXDecode') return filters.length === 1 && [1, 3].includes(jpxColours(contents));
  if (filters.join() !== 'DCTDecode') return true;
  try {
    const own = jpegSize(contents);
    // Programs do not agree on what to show when these differ.
    return own.width === number('Width') && own.height === number('Height');
  } catch {
    return false;
  }
}

/** Many programs give every picture a mask, also when all of it is to be seen. */
function hidesNothing({ dict, contents }: PDFRawStream): boolean {
  const { context } = dict;
  if (['Matte', 'Decode', 'DecodeParms'].some((key) => get(context, dict, key)) || nameOf(get(context, dict, 'Filter')) !== 'FlateDecode' || String(get(context, dict, 'BitsPerComponent')) !== '8') return false;
  const [width, height] = ['Width', 'Height'].map((key) => Number(String(get(context, dict, key))));
  try {
    const lights = unzlibSync(contents);
    return lights.length >= width! * height! && lights.every((light) => light === 255);
  } catch {
    return false;
  }
}
