/**
 * Asks an original file about its pages: which depend on a layer (optional content group) that is not plainly shown,
 * and which draw the same content as another page. Those are saved as pictures, so hidden words never have to be cut out.
 */
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFHexString, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFContext, type PDFObject } from '@cantoo/pdf-lib';
import { noUsage, plainName, scanContent, times, type Matrix } from './content.ts';
import type { Facts } from '../core/recipe.ts';
import { cleanJpeg, cleanJpx } from './jpeg.ts';
import type { PdfDocument } from './pdfium.ts';

/** Above this a file is not read whole. Its layers then count as hidden. */
const LARGEST = 400_000_000;
/** Enough for any map. A form that draws itself would never end. */
const MOST_FORMS = 2000;
/** What a box of a form says about itself, and what its field does. */
const [HIDDEN, NO_VIEW] = [2, 32];
const [READ_ONLY, PUSH_BUTTON] = [1, 1 << 16];
/** These lead to other pages, or to what a click does. */
const AWAY = new Set(['Parent', 'P', 'Dest', 'A', 'AA', 'B']);
/** The keys inside these are names the file made up, so none of them leads away. */
const NAMED = new Set(['XObject', 'Properties', 'Font', 'Pattern', 'ExtGState', 'Shading', 'ColorSpace', 'CharProcs', 'N', 'R', 'D']);

export const dictOf = (o: PDFObject | undefined) => (o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined);
export const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? plainName(o.asString()) : undefined);
/** A reference may lead to another reference. PDFium goes on to the end, so this does too. */
export const follow = (context: PDFContext, o: PDFObject | undefined): PDFObject | undefined => {
  for (let i = 0; o instanceof PDFRef && i < 32; i++) o = context.lookup(o);
  return o;
};
export const get = (context: PDFContext, dict: PDFDict | undefined, key: string): PDFObject | undefined => follow(context, dict?.get(PDFName.of(key)));
const list = (context: PDFContext, dict: PDFDict | undefined, key: string): (PDFObject | undefined)[] => {
  const value = get(context, dict, key);
  return value instanceof PDFArray ? value.asArray().map((o) => follow(context, o)) : value ? [value] : [];
};

export const contentOf = (context: PDFContext, page: PDFDict) => list(context, page, 'Contents').filter((o) => o instanceof PDFRawStream);

export function decode(context: PDFContext, stream: PDFRawStream): Uint8Array {
  if (list(context, stream.dict, 'DecodeParms').some((p) => { const row = get(context, dictOf(p), 'Predictor'); return row instanceof PDFNumber && row.asNumber() > 1; })) {
    throw new Error('This page content is packed like a picture.');
  }
  return decodePDFRawStream(stream).decode();
}

const FULL_NAMES: Record<string, string> = { DCT: 'DCTDecode', Fl: 'FlateDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', LZW: 'LZWDecode', RL: 'RunLengthDecode' };

/** A photo as the camera packed it, taken out of any packing around that. `clean` leaves out what cannot be seen, and throws when it cannot be read through. */
export interface Photo {
  packing: 'DCTDecode' | 'JPXDecode';
  bytes: Uint8Array;
  clean(): Uint8Array;
}
export function photoOf(context: PDFContext, stream: PDFRawStream): Photo | undefined {
  const chain = list(context, stream.dict, 'Filter').map((f) => FULL_NAMES[nameOf(f) ?? ''] ?? nameOf(f));
  const packing = chain.pop();
  if (packing !== 'DCTDecode' && packing !== 'JPXDecode') return undefined;
  let bytes = stream.contents;
  if (chain.length) {
    const around = PDFDict.withContext(context);
    around.set(PDFName.of('Filter'), context.obj(chain as string[]));
    const settings = list(context, stream.dict, 'DecodeParms').slice(0, chain.length);
    around.set(PDFName.of('DecodeParms'), context.obj(settings.map((o) => dictOf(o) ?? null)));
    bytes = decode(context, PDFRawStream.of(around, bytes));
  }
  return { packing, bytes, clean: () => (packing === 'DCTDecode' ? cleanJpeg(bytes) : cleanJpx(bytes)) };
}

/** Says whether two streams hold the same, however each is packed. */
export function fingerprint(context: PDFContext, stream: PDFRawStream): string {
  let bytes = stream.contents;
  try {
    bytes = photoOf(context, stream)?.clean() ?? decode(context, stream);
  } catch {
    // Not every packing can be undone here. Then the packed bytes have to do.
  }
  let [a, b] = [0x811c9dc5, 0x1000193];
  for (const byte of bytes) {
    a = Math.imul(a ^ byte, 0x1000193);
    b = Math.imul(b + byte, 0x5bd1e995) ^ (b >>> 15);
  }
  return `${bytes.length} ${a >>> 0} ${b >>> 0}`;
}

/** Content may be split between any two words, so its parts only make sense together. */
export function joined(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length + 1, 0)).fill(10);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length + 1;
  }
  return out;
}

/** A page may take its resources from the tree above it. */
export function resourcesOf(context: PDFContext, page: PDFDict): PDFDict | undefined {
  const seen = new Set<PDFDict>();
  for (let from: PDFDict | undefined = page; from && !seen.has(from); from = dictOf(get(context, from, 'Parent'))) {
    const own = dictOf(get(context, from, 'Resources'));
    if (own) return own;
    seen.add(from);
  }
  return undefined;
}

/** An object, and the key it was found under. */
export type Root = [PDFObject | undefined, string];
export const rootsOf = (context: PDFContext, page: PDFDict): Root[] => [[page, ''], [resourcesOf(context, page), 'Resources']];

/** Visits everything the roots lead to that has a part in how a page looks. `visit` says whether to look inside. */
export function walk(context: PDFContext, roots: Root[], visit: (object: PDFObject, key: string) => boolean): void {
  const seen = { named: new Set<PDFObject>(), other: new Set<PDFObject>() };
  const queue = [...roots];
  while (queue.length) {
    const [entry, key] = queue.pop()!;
    const object = follow(context, entry);
    const named = NAMED.has(key);
    const done = named ? seen.named : seen.other;
    if (!object || done.has(object)) continue;
    done.add(object);
    const dict = dictOf(object);
    // Only real pages lead away. A form or a list that merely calls itself one is still looked into.
    if (object instanceof PDFDict && object !== roots[0]![0] && /^Pages?$/.test(nameOf(get(context, dict, 'Type')) ?? '') && (dict!.has(PDFName.of('Parent')) || dict!.has(PDFName.of('Kids')))) continue;
    if (!visit(object, key)) continue;
    if (object instanceof PDFArray) for (const value of object.asArray()) queue.push([value, '']);
    for (const [name, value] of dict?.entries() ?? []) {
      const plain = plainName(name.asString());
      // A name the file made up means nothing, even if it reads like a key.
      if (named || !AWAY.has(plain)) queue.push([value, named && object instanceof PDFDict ? '' : plain]);
    }
  }
}

/** Left, bottom, right and top, in the page's own measure. */
export type Area = [number, number, number, number];

/** The upright box around an area once it has been moved. */
function around([left, bottom, right, top]: Area, by: Matrix = [1, 0, 0, 1, 0, 0]): Area {
  const corners = [[left, bottom], [right, bottom], [left, top], [right, top]].map(([x, y]) => times([1, 0, 0, 1, x!, y!], by));
  const [xs, ys] = [corners.map((c) => c[4]), corners.map((c) => c[5])];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const numbersOf = (context: PDFContext, dict: PDFDict | undefined, key: string): number[] => list(context, dict, key).map((n) => (n instanceof PDFNumber ? n.asNumber() : NaN));

const PLACES_ONLY = /^(?:[\d.+-]+|\/[^()<>[\]{}/%]+|q|Q|cm|gs|Do|re|W\*?|n|BMC|BDC|EMC|d0|d1|w|J|j|M|ri|i|g|G|rg|RG|k|K|cs|CS|sc|SC)?$/;
/**
 * Many programs write the same few words on every page, to set the scene or to place what has its own name.
 * Those say nothing themselves. The pictures and forms they place are looked at one by one.
 */
function drawsNothing(context: PDFContext, part: PDFRawStream): boolean {
  try {
    const content = decode(context, part);
    return content.length < 2000 && String.fromCharCode(...content).split(/[\s\0]+/).every((word) => PLACES_ONLY.test(word));
  } catch {
    return false;
  }
}
const showsText = (content: Uint8Array) => /(?:Tj|TJ|['"])\s/.test(`${new TextDecoder('latin1').decode(content)} `);

/** Whether a file mentions layers at all. Most do not, and then no page has to be searched for them. */
function hasLayers(context: PDFContext): boolean {
  const queue: (PDFObject | undefined)[] = context.enumerateIndirectObjects().map(([, object]) => object);
  while (queue.length) {
    const object = queue.pop();
    if (object instanceof PDFArray) for (const value of object.asArray()) queue.push(value);
    for (const [key, value] of dictOf(object)?.entries() ?? []) {
      if (plainName(key.asString()) === 'OC' || /^OC(G|MD)$/.test(nameOf(value) ?? '')) return true;
      if (value instanceof PDFDict || value instanceof PDFArray) queue.push(value);
    }
  }
  return false;
}

/** Something that lies under a box. `content` when it is the page's own, which no other page should draw. */
export interface Secret {
  stream: PDFRawStream;
  content: boolean;
}

const prints = new WeakMap<PDFRawStream, string>();

/** Programs put six letters in front of the name when a font holds only what a document needs. */
export const bareName = (name: string) => name.replace(/^[A-Z]{6}\+/, '');

/** Which letter each code of a font stands for, as far as the font says. */
export function lettersOf(context: PDFContext, font: PDFDict): Map<number, string> | undefined {
  const found = new Map<number, string>();
  const table = get(context, font, 'ToUnicode');
  if (table instanceof PDFRawStream) {
    const text = new TextDecoder('latin1').decode(decodeSafely(context, table));
    const read = (hex: string) => (hex.replace(/\s/g, '').match(/.{4}/g) ?? []).map((h) => String.fromCharCode(parseInt(h, 16))).join('');
    const next = (letter: string, by: number) => letter.slice(0, -1) + String.fromCharCode(letter.charCodeAt(letter.length - 1) + by);
    for (const [, block] of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const [, code, letter] of block!.matchAll(/<([^>]*)>\s*<([^>]*)>/g)) found.set(parseInt(code!.replace(/\s/g, ''), 16), read(letter!));
    }
    for (const [, block] of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const [, first, last, start, many] of block!.matchAll(/<([^>]*)>\s*<([^>]*)>\s*(?:<([^>]*)>|\[([^\]]*)\])/g)) {
        const [from, to] = [first!, last!].map((hex) => parseInt(hex.replace(/\s/g, ''), 16)) as [number, number];
        const each = many?.match(/<[^>]*>/g)?.map((hex) => read(hex.slice(1, -1)));
        for (let code = from; code <= Math.min(to, from + 65535); code++) found.set(code, each ? (each[code - from] ?? '') : next(read(start!), code - from));
      }
    }
    return found;
  }
  const changes = list(context, dictOf(get(context, font, 'Encoding')), 'Differences');
  if (!changes.length) return undefined;
  let code = 0;
  for (const change of changes) {
    if (change instanceof PDFNumber) code = change.asNumber();
    else found.set(code++, nameOf(change)!.replace(/^(?=..)/, '~'));
  }
  return found;
}
function decodeSafely(context: PDFContext, stream: PDFRawStream): Uint8Array {
  try {
    return decode(context, stream);
  } catch {
    return new Uint8Array(0);
  }
}

/** Codes without gaps, and letters in no order of their own. Then they may have been numbered as the text went along. */
function mayFollowText(letters: Map<number, string>): boolean {
  const codes = [...letters.keys()].sort((a, b) => a - b);
  if (codes.length < 2 || codes[codes.length - 1]! - codes[0]! > codes.length * 1.5 + 2) return false;
  const rising = codes.filter((code, i) => i && letters.get(code)! > letters.get(codes[i - 1]!)!).length;
  return rising < (codes.length - 1) * 0.9;
}

type Shown = (layer: PDFDict) => boolean;

/** Which layers of a file nothing can switch off while it is looked at. */
function plainlyShown(context: PDFContext, settings: PDFDict | undefined): Shown {
  // PDFium also takes these words when they are written as text.
  const word = (dict: PDFDict | undefined, key: string) => {
    const value = get(context, dict, key);
    return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : nameOf(value);
  };
  const isOff = (usage: PDFDict | undefined) => word(dictOf(get(context, usage, 'View')), 'ViewState') === 'OFF';
  // PDFium prefers another configuration to the usual one if it is made for viewing. Other readers do not, so both count.
  const others = list(context, settings, 'Configs').map(dictOf).filter((c) => list(context, c, 'Intent').some((i) => /^(View|All)$/.test(nameOf(i) ?? '')));
  const views = [dictOf(get(context, settings, 'D')), ...others].map((view) => ({
    on: word(view, 'BaseState') === 'OFF' ? list(context, view, 'ON') : null,
    off: [...list(context, view, 'OFF'), ...list(context, view, 'AS').map(dictOf).filter(isOff).flatMap((usage) => list(context, usage, 'OCGs'))],
  }));
  const single: Shown = (layer) => !isOff(dictOf(get(context, layer, 'Usage'))) && views.every(({ on, off }) => !off.includes(layer) && (!on || on.includes(layer)));
  return (layer) => {
    if (word(layer, 'Type') !== 'OCMD') return single(layer);
    const over = list(context, layer, 'OCGs').filter((l) => l instanceof PDFDict);
    return !layer.has(PDFName.of('VE')) && over.every(single) && (!over.length || !/Off$/.test(word(layer, 'P') ?? ''));
  };
}

export class Original {
  private constructor(
    private readonly context: PDFContext,
    private readonly pages: Map<number, PDFDict>,
    private readonly layers: Set<PDFObject | undefined>,
    private readonly shows: Shown,
    /** Only there when the file itself was read. A copy has lost its forms and signatures. */
    private readonly catalog?: PDFDict,
    private readonly layered = hasLayers(context),
  ) {}

  /** Also hides notes that sit on a hidden layer in the open file, because PDFium would draw them. */
  static async read(file: PdfDocument, wanted: number[], hide = true): Promise<Original> {
    const load = (bytes: Uint8Array) => PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: Infinity, password: '' });
    let found: Original;
    try {
      if (file.original!.size > LARGEST) throw new Error('This file is too large to read whole.');
      const { context, catalog } = await load(file.original!.read(0, file.original!.size));
      const objects = new Map(context.enumerateIndirectObjects().map(([ref, object]) => [ref.objectNumber, object]));
      const pages = new Map(wanted.map((index) => {
        const page = objects.get(file.pageNumber(index));
        if (!(page instanceof PDFDict)) throw new Error('This file is damaged.');
        return [index, page];
      }));
      const settings = dictOf(get(context, catalog, 'OCProperties'));
      found = new Original(context, pages, new Set(list(context, settings, 'OCGs')), plainlyShown(context, settings), catalog);
    } catch {
      // PDFium did open it, so a copy written by PDFium can be read. The layer settings do not come along, so every layer counts as hidden.
      const copy = await load(file.copyOf(wanted));
      found = new Original(copy.context, new Map(wanted.map((index, i) => [index, copy.getPage(i).node])), new Set(), () => false);
    }
    if (hide) for (const index of wanted) file.hideNotes(index, found.hiddenNotes(index));
    return found;
  }

  /** True when a page depends on a layer that is not plainly shown. */
  hides(index: number): boolean {
    if (!this.layered) return false;
    let hidden = false;
    walk(this.context, rootsOf(this.context, this.pages.get(index)!), (object, key) => {
      const dict = dictOf(object);
      const layer = dict && (key === 'OC' || this.layers.has(object) || /^OC(G|MD)$/.test(nameOf(get(this.context, dict, 'Type')) ?? ''));
      if (layer) hidden ||= !this.shows(dict);
      return !layer && !hidden;
    });
    return hidden;
  }

  /** Whether someone signed the file, which pages have something to fill in, and whether the pages show the form at all. Null when that cannot be told. */
  paperwork(): Pick<Facts, 'signatures' | 'formFields' | 'adobeOnly' | 'fields'> | null {
    if (!this.catalog) return null;
    const { context, catalog } = this;
    /** A field may leave its kind and its value to the field above it. */
    const inherited = (field: PDFDict, key: string): PDFObject | undefined => {
      let from: PDFDict | undefined = field;
      for (let i = 0; from && i < 32; i++, from = dictOf(get(context, from, 'Parent'))) if (from.has(PDFName.of(key))) return get(context, from, key);
      return undefined;
    };
    const holds = (signature: PDFObject | undefined) => {
      const contents = get(context, dictOf(signature), 'Contents');
      return (contents instanceof PDFHexString || contents instanceof PDFString) && contents.asBytes().length > 0;
    };
    const signed = (field: PDFDict) => nameOf(inherited(field, 'FT')) === 'Sig' && holds(inherited(field, 'V'));
    const number = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : 0);
    const seen = (box: PDFDict) => {
      const [left, bottom, right, top] = list(context, box, 'Rect').map(number);
      return !(number(get(context, box, 'F')) & (HIDDEN | NO_VIEW)) && left !== right && bottom !== top;
    };
    const fillable = (box: PDFDict) => {
      const flags = number(inherited(box, 'Ff'));
      return seen(box) && !(flags & READ_ONLY) && !(flags & PUSH_BUTTON && nameOf(inherited(box, 'FT')) === 'Btn') && !signed(box);
    };
    const boxes = new Map([...this.pages].map(([index, page]) => [index, list(context, page, 'Annots').flatMap((note) => (nameOf(get(context, dictOf(note), 'Subtype')) === 'Widget' ? [dictOf(note)!] : []))]));

    const known = new Set([...boxes.values()].flat());
    const form = dictOf(get(context, catalog, 'AcroForm'));
    const queue = list(context, form, 'Fields');
    while (queue.length) {
      const field = dictOf(queue.pop());
      if (!field || known.has(field)) continue;
      known.add(field);
      for (const kid of list(context, field, 'Kids')) queue.push(kid);
    }
    const fields = [...boxes].flatMap(([index, found]) => (found.some(fillable) ? [index] : []));
    return {
      signatures: [...known].some(signed) || holds(get(context, dictOf(get(context, catalog, 'Perms')), 'DocMDP')),
      formFields: fields.length > 0,
      // Not every such form says so. Without a single box to see, the pages are only a stand-in.
      adobeOnly: !!get(context, form, 'XFA') && ![...boxes.values()].flat().some(seen),
      fields,
    };
  }

  private hiddenNotes(index: number): number[] {
    return list(this.context, this.pages.get(index), 'Annots').flatMap((note, i) => {
      const inside = (dict: PDFDict | undefined) => (dict?.values() ?? []).map((o) => dictOf(follow(this.context, o)));
      const looks = inside(dictOf(get(this.context, dictOf(note), 'AP')));
      const layers = [dictOf(note), ...looks, ...looks.flatMap(inside)].map((o) => dictOf(get(this.context, o, 'OC')));
      return layers.some((layer) => layer && !this.shows(layer)) ? [i] : [];
    });
  }

  /**
   * What a page draws: its content, its forms and its pictures. Of a picture and of a note it also says where on the
   * page they are. Null means they may be anywhere.
   */
  private drawn(index: number): Map<PDFRawStream, Area[] | null> {
    const { context } = this;
    const page = this.pages.get(index)!;
    const found = new Map<PDFRawStream, Area[] | null>();
    const add = (stream: PDFRawStream, places: Area[] | null) => {
      const before = found.get(stream);
      found.set(stream, places && before !== null ? [...(before ?? []), ...places] : null);
    };
    const kindOf = (o: PDFObject | undefined) => nameOf(get(context, dictOf(o), 'Subtype'));
    const kind = (o: PDFObject | undefined) => (o instanceof PDFRawStream ? kindOf(o) : undefined);
    const addAll = (roots: Root[], places: Area[] | null) =>
      walk(context, roots, (o) => {
        if (/^(Form|Image)$/.test(kind(o) ?? '')) add(o as PDFRawStream, places);
        return true;
      });

    let forms = 0;
    // A form may use a name that only the page explains.
    const borrowed = (dictOf(get(context, resourcesOf(context, page), 'XObject'))?.entries() ?? []).map(([key, value]) => [plainName(key.asString()), follow(context, value)] as const);
    const draw = (content: Uint8Array, resources: PDFDict | undefined, place: Matrix) => {
      const named = (group: string) => (dictOf(get(context, resources, group))?.entries() ?? []).map(([key, value]) => [plainName(key.asString()), follow(context, value)] as const);
      const listed = new Map([...borrowed, ...named('XObject')]);
      const usage = noUsage();
      scanContent(content, usage, place, (name, at) => {
        const object = listed.get(name);
        if (kind(object) === 'Image') addAll([[object, '']], [around([0, 0, 1, 1], at)]);
        if (kind(object) !== 'Form') return;
        const form = object as PDFRawStream;
        add(form, null);
        if (++forms > MOST_FORMS) throw new Error('This page draws too many forms to follow.');
        const own = numbersOf(context, form.dict, 'Matrix');
        draw(decode(context, form), dictOf(get(context, form.dict, 'Resources')) ?? resources, own.length === 6 ? times(own as Matrix, at) : at);
      });
      for (const group of ['Pattern', 'ExtGState'] as const) for (const [name, object] of named(group)) {
        if (!usage[group].has(name)) continue;
        addAll([[object, '']], null);
        if (object instanceof PDFRawStream && showsText(decode(context, object))) add(object, null);
      }
      // A drawn font brings all its letters along, also those only another page uses.
      for (const [name, object] of named('Font')) {
        if (!usage.Font.has(name) || kindOf(object) !== 'Type3') continue;
        const letters = get(context, dictOf(object), 'CharProcs');
        for (const letter of dictOf(letters)?.values() ?? []) {
          const stream = follow(context, letter);
          if (stream instanceof PDFRawStream && !drawsNothing(context, stream)) add(stream, null);
        }
        addAll([[object, '']], null);
      }
    };
    const parts = contentOf(context, page);
    for (const part of parts) if (!drawsNothing(context, part)) add(part, null);
    for (const note of list(context, page, 'Annots')) {
      const corners = numbersOf(context, dictOf(note), 'Rect');
      addAll([[get(context, dictOf(note), 'AP'), '']], corners.length === 4 ? [around(corners as Area)] : null);
    }
    try {
      draw(joined(parts.map((p) => decode(context, p))), resourcesOf(context, page), [1, 0, 0, 1, 0, 0]);
    } catch {
      // The content could not be followed, so everything within reach counts.
      addAll(rootsOf(context, page), null);
    }
    return found;
  }

  /** What lies under boxes on a page. Pages that hold any of it hold the blacked-out words, even where nobody sees them. */
  under(index: number, boxes: Area[]): Secret[] {
    const content = new Set<PDFRawStream>(contentOf(this.context, this.pages.get(index)!));
    const meet = (a: Area, b: Area) => !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);
    return [...this.drawn(index)].filter(([, places]) => !places || places.some((place) => boxes.some((box) => meet(place, box)))).map(([stream]) => ({ stream, content: content.has(stream) }));
  }

  /** Copies count too: some programs write the same scan once for each half of a double page. */
  holds(index: number, secrets: Secret[]): boolean {
    if (!secrets.length) return false;
    const among = (streams: Iterable<PDFRawStream>, wanted: Secret[]) => [...streams].some((a) => wanted.some(({ stream: b }) => a === b || this.isCopy(a, b)));
    // The content of another page has no business anywhere near this one, not even behind a key nobody knows.
    const near = new Set<PDFRawStream>();
    walk(this.context, rootsOf(this.context, this.pages.get(index)!), (o) => (o instanceof PDFRawStream && near.add(o), true));
    return among(this.drawn(index).keys(), secrets) || among(near, secrets.filter((s) => s.content));
  }

  private isCopy(a: PDFRawStream, b: PDFRawStream): boolean {
    const about = (stream: PDFRawStream) => ['Subtype', 'Width', 'Height'].map((key) => stream.dict.get(PDFName.of(key))?.toString()).join();
    if (a.contents.length === b.contents.length && a.contents.every((byte, i) => byte === b.contents[i])) return true;
    return about(a) === about(b) && this.printOf(a) === this.printOf(b);
  }
  private printOf(stream: PDFRawStream): string {
    const known = prints.get(stream) ?? fingerprint(stream.dict.context, stream);
    prints.set(stream, known);
    return known;
  }

  /** How many points one unit of this page stands for, over 72. Very large sheets use it. */
  unit(index: number): number {
    const unit = get(this.context, this.pages.get(index), 'UserUnit');
    return unit instanceof PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1;
  }

  /**
   * The fonts of a page that say which letters are in them, by name. With the number of each letter when those may follow
   * the text, or null when nobody can tell.
   */
  fonts(index: number): Map<string, Map<string, number> | null> {
    const { context } = this;
    const found = new Map<string, Map<string, number> | null>();
    walk(context, rootsOf(context, this.pages.get(index)!), (object) => {
      const font = object instanceof PDFDict && nameOf(get(context, object, 'Type')) === 'Font' ? object : undefined;
      if (!font || /^CIDFont/.test(nameOf(get(context, font, 'Subtype')) ?? '')) return true;
      const inner = dictOf(list(context, font, 'DescendantFonts')[0]);
      const about = dictOf(get(context, inner ?? font, 'FontDescriptor'));
      const letters = lettersOf(context, font);
      if (!letters && !['FontFile', 'FontFile2', 'FontFile3'].some((key) => about?.has(PDFName.of(key)))) return true;
      for (const name of [font, inner].map((f) => nameOf(get(context, f, 'BaseFont')))) {
        if (!name) continue;
        const numbers = letters ? new Map(mayFollowText(letters) ? [...letters].map(([code, letter]) => [letter, code] as const) : []) : inner ? null : new Map<string, number>();
        const before = found.get(bareName(name));
        found.set(bareName(name), before === null || numbers === null ? null : new Map([...(before ?? []), ...numbers]));
      }
      return true;
    });
    return found;
  }
}

/** Whether someone signed a file that is open to be read. Changes nothing in it. */
export async function signedIn(file: PdfDocument): Promise<boolean> {
  const { signatures } = file.facts();
  if (signatures || file.original!.size > LARGEST) return signatures;
  const original = await Original.read(file, Array.from({ length: file.pageCount }, (_, i) => i), false).catch(() => null);
  return original?.paperwork()?.signatures ?? signatures;
}

/** All that is known about a file when it arrives. A photo was made into a PDF here, so there is nothing to find. */
export async function factsOf(file: PdfDocument, photo = false): Promise<Facts> {
  const facts = file.facts();
  if (photo || file.original!.size > LARGEST) return facts;
  const indexes = Array.from({ length: file.pageCount }, (_, i) => i);
  const original = await Original.read(file, indexes).catch(() => null);
  if (!original) return facts;
  return { ...facts, ...original.paperwork(), pictures: indexes.filter((i) => original.hides(i)) };
}
