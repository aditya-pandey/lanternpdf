/** Proves that two files are the same but for how their pictures are packed. Shares nothing with the code that packs them. */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, type PDFObject } from '@cantoo/pdf-lib';
import { unzlibSync } from 'fflate';

/** Keys of a picture that say how its bytes are to be read. */
const PACKING = ['/Width', '/Height', '/BitsPerComponent', '/ColorSpace', '/Decode', '/Filter', '/DecodeParms', '/Length'];

/** Every object of a file by its number, without the lists the saver writes about them. */
async function load(bytes: Uint8Array): Promise<{ root: PDFObject | undefined; objects: Map<string, PDFObject> }> {
  const { context } = await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: Infinity });
  const isList = (o: PDFObject) => o instanceof PDFRawStream && /^\/(XRef|ObjStm)$/.test(String(o.dict.get(PDFName.of('Type'))));
  const objects = new Map(context.enumerateIndirectObjects().filter(([, object]) => !isList(object)).map(([ref, object]) => [ref.toString(), object]));
  return { root: context.trailerInfo.Root, objects };
}
const text = (dict: PDFDict, but: string[]) => dict.entries().filter(([key]) => !but.includes(key.toString())).map(([key, value]) => `${key} ${value}`).sort().join('\n');
const isPicture = (object: PDFObject) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image';

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);

/** The pictures that have other bytes now. Only these may come with another way to read them. */
function repacked(old: Map<string, PDFObject>, now: Map<string, PDFObject>): Map<string, PDFRawStream> {
  const found = new Map<string, PDFRawStream>();
  for (const [ref, object] of now) {
    const was = old.get(ref);
    if (object instanceof PDFRawStream && was instanceof PDFRawStream && isPicture(object) && isPicture(was) && !sameBytes(object.contents, was.contents)) found.set(ref, object);
  }
  return found;
}

function same(a: PDFObject, b: PDFObject | undefined, isRepacked: boolean): boolean {
  if (!(a instanceof PDFRawStream) || !(b instanceof PDFRawStream)) return !(a instanceof PDFRawStream) && a.toString() === b?.toString();
  const but = isRepacked ? PACKING : ['/Length'];
  return text(a.dict, but) === text(b.dict, but) && (isRepacked || sameBytes(a.contents, b.contents));
}

/** What the pages lead to, without what only said how a picture was packed before, such as its colour profile. */
function wanted(objects: Map<string, PDFObject>, from: PDFObject | undefined, packed: Map<string, PDFRawStream>): Set<string> {
  const found = new Set<string>();
  const queue: [PDFObject | undefined, string][] = [[from, '']];
  while (queue.length) {
    const [object, as] = queue.pop()!;
    if (object instanceof PDFRef) {
      const ref = object.toString();
      if (!found.has(ref)) queue.push([objects.get(ref), ref]);
      found.add(ref);
    } else if (object instanceof PDFArray) for (const value of object.asArray()) queue.push([value, '']);
    else {
      const dict = object instanceof PDFRawStream ? object.dict : object;
      if (dict instanceof PDFDict) for (const [key, value] of dict.entries()) if (!packed.has(as) || !PACKING.includes(key.toString())) queue.push([value, '']);
    }
  }
  return found;
}

/** A new picture holds its dots and nothing else: no words in its keys, and none behind its last row. */
function holdsOnlyDots({ dict, contents }: PDFRawStream): boolean {
  const value = (key: string) => String(dict.get(PDFName.of(key)));
  const [wide, high, bits, how] = [Number(value('Width')), Number(value('Height')), Number(value('BitsPerComponent')), value('Filter')];
  const colours = { '/DeviceRGB': 3, '/DeviceGray': 1 }[value('ColorSpace')];
  if (!colours || dict.has(PDFName.of('Decode')) || dict.has(PDFName.of('DecodeParms'))) return false;
  if (how === '/DCTDecode') return bits === 8 && contents.at(-2) === 0xff && contents.at(-1) === 0xd9;
  if (how !== '/FlateDecode') return false;
  try {
    const rows = unzlibSync(contents);
    // Such data ends with a sum over all of it. If that stands anywhere else, something was put behind it.
    let [a, b] = [1, 0];
    for (const byte of rows) {
      a = (a + byte) % 65521;
      b = (b + a) % 65521;
    }
    return rows.length === Math.ceil((wide * bits * colours) / 8) * high && [b >> 8, b & 255, a >> 8, a & 255].every((byte, i) => byte === contents.at(i - 4));
  } catch {
    return false;
  }
}

export interface Changes {
  /** How many objects differ in anything but the packing of a picture. */
  others: number;
  /** The bytes of each picture that was packed again, before and after. */
  pictures: [before: Uint8Array, after: Uint8Array][];
}

export async function changesBetween(before: Uint8Array, after: Uint8Array): Promise<Changes> {
  const [old, now] = [await load(before), await load(after)];
  const packed = repacked(old.objects, now.objects);
  const must = wanted(old.objects, old.root, packed);
  const different = [...old.objects].filter(([ref, object]) => (must.has(ref) || now.objects.has(ref)) && !same(object, now.objects.get(ref), packed.has(ref)));
  const added = [...now.objects.keys()].filter((ref) => !old.objects.has(ref));
  const words = [...packed.values()].filter((picture) => !holdsOnlyDots(picture));
  return {
    others: (old.root === now.root ? 0 : 1) + different.length + added.length + words.length,
    pictures: [...packed].map(([ref, { contents }]) => [(old.objects.get(ref) as PDFRawStream).contents, contents]),
  };
}
