/**
 * Rebuilds a file so it holds only what its pages need, then packs it.
 * Works by keeping what is known to be wanted and dropping everything else.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, PDFString, type PDFContext, type PDFObject } from '@cantoo/pdf-lib';
import { noUsage, plainName, scanContent, type Usage } from './content.ts';
import { bareName, contentOf, decode, dictOf, fingerprint, get, joined, lettersOf, nameOf, photoOf, type Photo } from './layers.ts';
import type { Size } from './pdfium.ts';

/** A page that is one image and nothing else. `size` is in points, the image is upright and fills it. */
export interface Picture {
  size: Size;
  turn: number;
  /** How many points one unit of the page stands for, over 72. */
  unit: number;
  pixels: Size;
  grey: boolean;
  jpeg: boolean;
  data: Uint8Array;
}

export interface ScrubOptions {
  /** The finished file, page by page: a picture, or the position of a page in the assembled file. */
  pages: (Picture | number)[];
  /** Also remove data people cannot see: metadata, camera data, note authors, attached files. */
  scrub: boolean;
  /** Something in this file was blacked out, so any doubt must stop the export. */
  strict: boolean;
}

const N = (name: string) => PDFName.of(name);
const PAGE_KEYS = new Set(['Type', 'Resources', 'MediaBox', 'CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Rotate', 'Contents', 'Group', 'UserUnit', 'Annots']);
const PRIVATE_KEYS = ['Metadata', 'PieceInfo', 'LastModified', 'Thumb', 'StructParent', 'StructParents', 'OPI', 'Measure', 'PtData', 'AF'];
/** What forms and pictures need to look as they did. When scrubbing, nothing else gets through. */
const STREAM_WANTED = ['Type', 'Subtype', 'Length', 'Filter', 'DecodeParms', 'OC'];
const DRAWN_WANTED: Record<string, Set<string>> = {
  Form: new Set([...STREAM_WANTED, 'FormType', 'BBox', 'Matrix', 'Resources', 'Group']),
  Image: new Set([...STREAM_WANTED, 'Width', 'Height', 'ColorSpace', 'BitsPerComponent', 'Decode', 'Interpolate', 'Intent', 'ImageMask', 'Mask', 'SMask', 'SMaskInData', 'Matte']),
};
const NOTE_KEYS = ['Parent', 'P', 'Popup', 'IRT', 'AA', 'NM', 'PA'];
/** What a comment or link needs to look and work as it did. When scrubbing, nothing else gets through. */
const NOTE_WANTED = new Set([
  'Type', 'Subtype', 'Rect', 'Contents', 'F', 'AP', 'AS', 'Border', 'BS', 'BE', 'C', 'IC', 'CA', 'ca', 'BM', 'H', 'A', 'Dest', 'QuadPoints', 'L', 'LE', 'LL', 'LLE', 'LLO',
  'Cap', 'CO', 'CP', 'IT', 'Vertices', 'InkList', 'Path', 'DA', 'DS', 'Q', 'CL', 'RD', 'Name', 'Sy', 'Open', 'Lang', 'OverlayText', 'Repeat', 'RO', 'OC',
]);
const ACTION_WANTED: Record<string, string[]> = { GoTo: ['S', 'D'], URI: ['S', 'URI', 'IsMap'] };
/** Records about the document as a whole. They name and quote pages that may not be here. */
const ABOUT_THE_WHOLE = new Set(['StructTreeRoot', 'StructElem', 'MCR', 'OBJR', 'Catalog', 'Outlines', 'Page', 'Pages']);
const CARRIES_FILES = new Set(['FileAttachment', 'RichMedia', 'Movie', 'Sound', 'Screen', '3D', 'Popup', 'Widget', 'PrinterMark', 'TrapNet']);
/** Resources that are always looked up in a list. The other names in page content may stand for themselves. */
const LISTED = ['XObject', 'Font', 'ExtGState', 'Pattern', 'Shading'] as const;
const IMPLICIT_COLOURS = new Set(['DefaultGray', 'DefaultRGB', 'DefaultCMYK']);

/** Notes that nobody can see on the page, and the record of who accepted or rejected a comment. */
const UNSEEN = 2 | 32;

class Scrubber {
  /** Whether the content of each page, form and font could be followed. */
  private readonly followed = new Map<PDFDict, boolean>();
  constructor(private readonly context: PDFContext, private readonly options: Omit<ScrubOptions, 'pages'>) {}

  look(o: PDFObject | undefined): PDFObject | undefined {
    return o instanceof PDFRef ? this.context.lookup(o) : o;
  }
  get(dict: PDFDict, key: string): PDFObject | undefined {
    return get(this.context, dict, key);
  }

  private decode(o: PDFObject | undefined): Uint8Array {
    return o instanceof PDFRawStream ? decode(this.context, o) : new Uint8Array(0);
  }

  /**
   * Files often list every picture on every page. Unlisted, a blacked-out page's picture has nowhere to hide.
   * Says no when some content could not be followed. The list is then left alone, because any of it may be needed.
   */
  private prune(holder: PDFDict, content: () => Uint8Array[]): boolean {
    const before = this.followed.get(holder);
    if (before !== undefined) return before;
    this.followed.set(holder, true);
    const resources = dictOf(this.get(holder, 'Resources'));
    if (!resources) return true;
    const usage = noUsage();
    try {
      scanContent(joined([...content(), ...this.lettersWithoutResources(resources)]), usage);
      this.followForms(resources, usage, new Set());
      // PDFium finds a name on the page if a form has no list for it. Too rare to follow up.
      if (!this.isPage(holder) && LISTED.some((kind) => usage[kind].size && !resources.has(N(kind)))) throw new Error('This form borrows from the page.');
    } catch {
      this.followed.set(holder, false);
      return false;
    }
    const kept = PDFDict.withContext(this.context);
    for (const kind of Object.keys(usage) as (keyof Usage)[]) {
      const listed = dictOf(this.get(resources, kind));
      if (!listed) continue;
      const wanted = PDFDict.withContext(this.context);
      for (const [key, value] of listed.entries()) {
        const name = plainName(key.asString());
        if (usage[kind].has(name) || (kind === 'ColorSpace' && IMPLICIT_COLOURS.has(name))) wanted.set(key, value);
      }
      if (wanted.keys().length) kept.set(N(kind), wanted);
    }
    holder.set(N('Resources'), kept);
    const all = this.enter(kept);
    if (!all) holder.set(N('Resources'), resources);
    this.followed.set(holder, all);
    return all;
  }

  private isPage(dict: PDFDict): boolean {
    return nameOf(this.get(dict, 'Type')) === 'Page';
  }

  /** Every Type 3 font a list names, with its drawn letters. */
  private drawnFonts(resources: PDFDict): { font: PDFDict; letters: () => Uint8Array[] }[] {
    return (dictOf(this.get(resources, 'Font'))?.values() ?? []).flatMap((o) => {
      const font = this.look(o);
      if (!(font instanceof PDFDict) || nameOf(this.get(font, 'Subtype')) !== 'Type3') return [];
      return [{ font, letters: () => (dictOf(this.get(font, 'CharProcs'))?.values() ?? []).map((g) => this.decode(this.look(g))) }];
    });
  }

  /** Letters without resources of their own use those of the page. */
  private lettersWithoutResources(resources: PDFDict): Uint8Array[] {
    return this.drawnFonts(resources).filter(({ font }) => !font.has(N('Resources'))).flatMap(({ letters }) => letters());
  }

  /** Every drawing a note can show. */
  private looksOf(note: PDFDict): PDFRawStream[] {
    return (dictOf(this.get(note, 'AP'))?.values() ?? []).flatMap((value) => {
      const drawn = this.look(value);
      return (drawn instanceof PDFDict ? drawn.values().map((v) => this.look(v)) : [drawn]).filter((o) => o instanceof PDFRawStream);
    });
  }

  /** Old files let a form borrow the resources of the page that draws it. */
  private followForms(resources: PDFDict, usage: Usage, seen: Set<PDFObject>): void {
    const forms = dictOf(this.get(resources, 'XObject'));
    for (const [key, value] of forms?.entries() ?? []) {
      const form = this.look(value);
      if (!usage.XObject.has(plainName(key.asString())) || !(form instanceof PDFRawStream) || seen.has(form)) continue;
      if (nameOf(this.get(form.dict, 'Subtype')) !== 'Form' || form.dict.has(N('Resources'))) continue;
      seen.add(form);
      scanContent(this.decode(form), usage);
      this.followForms(resources, usage, seen);
    }
  }

  /** Does the same for everything a page draws that carries its own resources. */
  private enter(resources: PDFDict): boolean {
    const each = (kind: string) => (dictOf(this.get(resources, kind))?.values() ?? []).map((o) => this.look(o));
    const masks = each('ExtGState').map((o) => dictOf(o && this.get(dictOf(o)!, 'SMask'))).map((mask) => mask && this.get(mask, 'G'));
    const streams = [...each('XObject'), ...each('Pattern'), ...masks].filter((o) => o instanceof PDFRawStream && o.dict.has(N('Resources')));
    return [
      ...streams.map((o) => this.prune(dictOf(o)!, () => [this.decode(o)])),
      ...this.drawnFonts(resources).map(({ font, letters }) => this.prune(font, letters)),
    ].every(Boolean);
  }

  page(page: PDFDict): boolean {
    for (const key of page.keys()) if (!PAGE_KEYS.has(plainName(key.asString()))) page.delete(key);
    const looks = this.notesOf(page).flatMap(([, note]) => this.looksOf(note)).filter((look) => !look.dict.has(N('Resources')));
    return this.prune(page, () => [...contentOf(this.context, page), ...looks].map((s) => this.decode(s)));
  }

  private notesOf(page: PDFDict): [PDFObject, PDFDict][] {
    const list = this.get(page, 'Annots');
    return (list instanceof PDFArray ? list.asArray() : []).flatMap((entry) => {
      const note = this.look(entry);
      return note instanceof PDFDict ? [[entry, note]] : [];
    });
  }

  notes(page: PDFDict, alive: Set<string>): boolean {
    let followed = true;
    const notes = this.notesOf(page);
    page.delete(N('Annots'));
    const kept = PDFArray.withContext(this.context);
    for (const [entry, note] of notes) {
      const kind = nameOf(this.get(note, 'Subtype'));
      if (kind && CARRIES_FILES.has(kind) && (this.options.scrub || kind === 'Popup' || kind === 'Widget')) continue;
      const flags = this.get(note, 'F');
      if (this.options.scrub && (note.has(N('State')) || note.has(N('StateModel')) || (flags instanceof PDFNumber && flags.asNumber() & UNSEEN))) continue;
      if (!this.linkSurvives(note, alive)) {
        // A link to a page that is not here stops being a link. If it was drawn, the drawing stays.
        if (!note.has(N('AP'))) continue;
        for (const key of ['A', 'Dest']) note.delete(N(key));
      }
      for (const key of note.keys()) if (this.options.scrub && !NOTE_WANTED.has(plainName(key.asString()))) note.delete(key);
      for (const key of NOTE_KEYS) note.delete(N(key));
      for (const look of this.looksOf(note)) {
        look.dict.set(N('Subtype'), N('Form'));
        followed = this.prune(look.dict, () => [this.decode(look)]) && followed;
      }
      kept.push(entry);
    }
    if (kept.size()) page.set(N('Annots'), kept);
    return followed;
  }

  /** Web links stay. Links to a page stay if that page is in this file. Anything that runs or opens something goes. */
  private linkSurvives(note: PDFDict, alive: Set<string>): boolean {
    /** Keeps the page and the view, and nothing else that may have been tucked in behind them. */
    const reaches = (holder: PDFDict, key: string) => {
      const target = this.get(holder, key);
      const [page, ...view] = target instanceof PDFArray ? target.asArray() : [];
      if (!(page instanceof PDFRef) || !alive.has(page.toString())) return false;
      const plain = PDFArray.withContext(this.context);
      for (const o of [page, ...view.map((v) => this.look(v)).filter((v) => v instanceof PDFName || v instanceof PDFNumber || v === PDFNull)]) plain.push(o!);
      holder.set(N(key), plain);
      return true;
    };
    const old = this.get(note, 'A');
    if (note.has(N('Dest'))) {
      note.delete(N('A'));
      return reaches(note, 'Dest');
    }
    if (!(old instanceof PDFDict)) return true;
    const kind = nameOf(this.get(old, 'S')) ?? '';
    const action = PDFDict.withContext(this.context);
    for (const key of ACTION_WANTED[kind] ?? []) if (old.has(N(key))) action.set(N(key), old.get(N(key))!);
    note.set(N('A'), action);
    if (kind === 'URI') return true;
    if (kind === 'GoTo') return reaches(action, 'D');
    note.delete(N('A'));
    return nameOf(this.get(note, 'Subtype')) !== 'Link';
  }

  /** Adds a page that holds one image and nothing else. */
  addPicture({ size, turn, unit, pixels, grey, jpeg, data }: Picture): { ref: PDFRef; dict: PDFDict } {
    const { context } = this;
    const image = context.register(context.stream(data, {
      Type: 'XObject', Subtype: 'Image', Width: pixels.width, Height: pixels.height, BitsPerComponent: 8,
      ColorSpace: grey ? 'DeviceGray' : 'DeviceRGB', Filter: jpeg ? 'DCTDecode' : 'FlateDecode',
    }));
    // A hundredth of a dot in from every edge. PDFium rounds outwards to whole dots, so without it a sum that comes out a hair
    // too large stretches the picture by one dot and blurs small print. A4 is such a size, and so are many turned pages.
    const [x, y] = [size.width / pixels.width / 100, size.height / pixels.height / 100];
    const place = [size.width - 2 * x, 0, 0, size.height - 2 * y, x, y].map((n) => +n.toFixed(5)).join(' ');
    const dict = context.obj({
      Type: 'Page', MediaBox: [0, 0, size.width, size.height], Rotate: turn, Resources: { XObject: { Im: image } }, ...(unit !== 1 && { UserUnit: unit }),
      Contents: context.register(context.stream(`q ${place} cm /Im Do Q`)),
    }) as PDFDict;
    return { ref: context.register(dict), dict };
  }

  /** What sets this apart from its look: names, files, private data of the app that made it. */
  privateKeys(object: PDFObject): string[] {
    const dict = dictOf(object);
    const wanted = object instanceof PDFRawStream && DRAWN_WANTED[nameOf(this.get(object.dict, 'Subtype')) ?? ''];
    return (dict?.keys() ?? []).map((key) => plainName(key.asString())).filter((key) => (wanted ? !wanted.has(key) : PRIVATE_KEYS.includes(key)));
  }

  /** The size of a page's image in pixels, if the page is that image and nothing else. */
  pictureOn(page: PDFDict): Size | null {
    const only = (dict: PDFDict | undefined, keys: string[]): dict is PDFDict => !!dict && dict.keys().every((k) => keys.includes(plainName(k.asString())));
    const resources = dictOf(this.get(page, 'Resources'));
    const listed = resources && dictOf(this.get(resources, 'XObject'));
    const [image, more] = (listed?.values() ?? []).map((o) => this.look(o));
    const [content, rest] = contentOf(this.context, page);
    if (!only(page, ['Type', 'Parent', 'MediaBox', 'Rotate', 'Resources', 'Contents', 'UserUnit']) || !only(resources, ['XObject']) || more || rest || !content) return null;
    const place = /^q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im Do Q$/.exec(String.fromCharCode(...this.decode(content)))?.slice(1).map(Number);
    if (!place) return null;
    if (!(image instanceof PDFRawStream) || !only(image.dict, ['Type', 'Subtype', 'Width', 'Height', 'BitsPerComponent', 'ColorSpace', 'Filter', 'Length'])) return null;
    if (!image.dict.values().every((v) => v instanceof PDFName || v instanceof PDFNumber)) return null;
    const [width, height] = ['Width', 'Height'].map((key) => (this.get(image.dict, key) as PDFNumber).asNumber()) as [number, number];
    // It fills the page, but for the hundredth of a dot left at every edge. With margins it is somebody else's.
    const box = this.get(page, 'MediaBox');
    const [left, bottom, right, top] = (box instanceof PDFArray ? box.asArray() : []).map((n) => (n instanceof PDFNumber ? n.asNumber() : NaN));
    const [across, up, x, y] = place as [number, number, number, number];
    const near = (gap: number, side: number, dots: number) => Math.abs(gap) <= (side / dots) * 0.02 + 1e-4;
    if (![x - left!, right! - x - across].every((gap) => near(gap, across, width)) || ![y - bottom!, top! - y - up].every((gap) => near(gap, up, height))) return null;
    return nameOf(this.get(image.dict, 'Filter')) === 'FlateDecode' && !this.fills(image, width * height) ? null : { width, height };
  }

  /** Programs ignore pixels after the last row, so anything could be there. */
  private fills(image: PDFRawStream, pixels: number): boolean {
    const data = this.decode(image);
    let [a, b] = [1, 0];
    for (let at = 0; at < data.length; ) {
      for (const end = Math.min(at + 3000, data.length); at < end; at++) b += a += data[at]!;
      a %= 65521;
      b %= 65521;
    }
    // The packing ends with a sum over what is in it. Anything after that would push the sum away from the end.
    const sum = new DataView(image.contents.buffer, image.contents.byteOffset + image.contents.length - 4, 4).getUint32(0);
    return data.length === pixels * (nameOf(this.get(image.dict, 'ColorSpace')) === 'DeviceGray' ? 1 : 3) && sum === ((b << 16) | a) >>> 0;
  }

  stream(ref: PDFRef, stream: PDFRawStream): void {
    const { dict } = stream;
    if (this.options.scrub && nameOf(this.get(dict, 'Subtype')) === 'Image') {
      let photo: Photo | undefined;
      let clean: Uint8Array | undefined;
      try {
        photo = photoOf(this.context, stream);
        clean = photo?.clean();
      } catch (cause) {
        const way = this.options.strict ? 'Nothing was exported.' : 'Untick "Remove hidden data" to export it as it is.';
        throw new Error(`One photo is damaged, so its camera data could not be removed. ${way}`, { cause });
      }
      if (photo && clean) {
        if (clean !== stream.contents) {
          dict.set(N('Filter'), N(photo.packing));
          dict.delete(N('DecodeParms'));
          this.context.assign(ref, PDFRawStream.of(dict, clean));
        }
        return;
      }
    }
    if (!dict.has(N('Filter')) && stream.contents.length > 100) {
      const packed = this.context.flateStream(stream.contents);
      dict.set(N('Filter'), N('FlateDecode'));
      this.context.assign(ref, PDFRawStream.of(dict, (packed as PDFRawStream).contents));
    }
  }

  /** Records about the whole document, including tagging entries that do not say what they are. */
  isAboutTheWhole(o: PDFObject | undefined, alive: Set<string>, ref: PDFObject | undefined): boolean {
    const dict = this.look(o);
    if (!(dict instanceof PDFDict)) return false;
    if (ref instanceof PDFRef && alive.has(ref.toString())) return false;
    if (ABOUT_THE_WHOLE.has(nameOf(this.get(dict, 'Type')) ?? '')) return true;
    return dict.has(N('S')) && dict.has(N('P')) && ['K', 'Pg', 'ActualText', 'Alt', 'E'].some((k) => dict.has(N(k)));
  }

  /** A second net under the lists above: cuts any thread that still leads to such a record. */
  cutThreads(o: PDFObject, alive: Set<string>): void {
    if (o instanceof PDFArray) {
      o.asArray().forEach((v, i) => this.isAboutTheWhole(v, alive, v) && o.set(i, PDFNull));
      return;
    }
    const dict = dictOf(o);
    for (const [key, v] of dict?.entries() ?? []) if (this.isAboutTheWhole(v, alive, v)) dict!.delete(key);
  }

  /** Visits everything the catalog can still reach. */
  reachable(from: PDFObject, visit: (ref: PDFRef | undefined, object: PDFObject) => void): Set<string> {
    const seen = new Set<string>();
    const queue: PDFObject[] = [from];
    while (queue.length) {
      let object = queue.pop()!;
      let ref: PDFRef | undefined;
      if (object instanceof PDFRef) {
        ref = object;
        if (seen.has(ref.toString())) continue;
        seen.add(ref.toString());
        const target = this.context.lookup(ref);
        if (!target) continue;
        object = target;
      }
      visit(ref, object);
      const current = ref ? (this.context.lookup(ref) ?? object) : object;
      if (current instanceof PDFArray) for (const value of current.asArray()) queue.push(value);
      else for (const value of dictOf(current)?.values() ?? []) queue.push(value);
    }
    return seen;
  }
}

const isLayer = (scrubber: Scrubber, dict: PDFDict) => /^OC(G|MD)$/.test(nameOf(scrubber.get(dict, 'Type')) ?? '');

/** `unread` lists the positions of pages whose content could not be followed. Nothing was taken off their lists. */
export async function scrub(bytes: Uint8Array, options: ScrubOptions): Promise<{ bytes: Uint8Array<ArrayBuffer>; unread: number[] }> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: Infinity });
  const { context } = pdf;
  const scrubber = new Scrubber(context, options);
  const assembled = pdf.getPages().map((p) => ({ ref: p.ref, dict: p.node as PDFDict }));
  const pages = options.pages.map((p) => (typeof p === 'number' ? assembled[p]! : scrubber.addPicture(p)));
  const alive = new Set(pages.map((p) => p.ref.toString()));

  const tree = context.nextRef();
  const unread: number[] = [];
  for (const [i, { dict }] of pages.entries()) {
    if (typeof options.pages[i] === 'number' && ![scrubber.page(dict), scrubber.notes(dict, alive)].every(Boolean)) unread.push(i);
    dict.set(N('Parent'), tree);
  }
  const kids = PDFArray.withContext(context);
  for (const { ref } of pages) kids.push(ref);
  context.assign(tree, context.obj({ Type: 'Pages', Count: pages.length, Kids: kids }));
  const root = context.register(context.obj({ Type: 'Catalog', Pages: tree }));
  context.trailerInfo.Root = root;
  context.trailerInfo.Info = undefined;
  context.trailerInfo.ID = undefined;

  const expected = new Set([...alive, tree.toString()]);
  const kept = scrubber.reachable(root, (ref, object) => {
    const dict = dictOf(object);
    scrubber.cutThreads(object, expected);
    // Only pages whose layers are all shown get this far, so the names and switches of those have no use.
    if (dict && isLayer(scrubber, dict)) {
      for (const key of dict.keys()) dict.delete(key);
      dict.set(N('Type'), N('OCG'));
      dict.set(N('Name'), PDFString.of('Layer'));
    }
    if (options.scrub) for (const key of scrubber.privateKeys(object)) dict!.delete(N(key));
    if (ref && object instanceof PDFRawStream) scrubber.stream(ref, object);
  });
  for (const [ref] of context.enumerateIndirectObjects()) if (!kept.has(ref.toString())) context.delete(ref);

  const out = await pdf.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: Infinity });
  return { bytes: out as Uint8Array<ArrayBuffer>, unread };
}

export interface Structure {
  /** For each page that is one image and nothing else, the size of that image in pixels. */
  pictures: (Size | null)[];
  /** True when a layer could still be switched off. */
  layers: boolean;
  privateKeys: string[];
  /** The size of one unit on each page. */
  units: number[];
  /** What the fonts say about their letters, by the name of the font. */
  letters: Map<string, Set<string>>;
  /** Content, forms and pictures, in a shape that can be compared. */
  prints: Set<string>;
  /** Names of things that are listed on a page or form but never used there. */
  spare: string[];
  orphans: number;
  info: boolean;
  catalog: string[];
}

/** An independent look at a finished file, for the export check. */
export async function inspect(bytes: Uint8Array, strict = false): Promise<Structure> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: Infinity });
  const walker = new Scrubber(pdf.context, { scrub: true, strict: true });
  const found = new Set<string>();
  const root = pdf.context.trailerInfo.Root!;
  const tree = dictOf(pdf.context.lookup(root))?.get(N('Pages'));
  const expected = new Set([root, tree, ...pdf.getPages().map((p) => p.ref)].map(String));
  let layers = false;
  const letters = new Map<string, Set<string>>();
  const prints = new Set<string>();
  const seen = walker.reachable(root, (ref, object) => {
    const dict = dictOf(object);
    if (dict && isLayer(walker, dict)) layers ||= dict.keys().length !== 2 || nameOf(walker.get(dict, 'Type')) !== 'OCG' || !dict.has(N('Name'));
    if (walker.isAboutTheWhole(object, expected, ref)) found.add('records of other pages');
    for (const key of walker.privateKeys(object)) found.add(key);
    for (const key of ['EmbeddedFile', 'EF', 'JS', 'JavaScript']) if (dict?.has(N(key))) found.add(key);
    if (strict && object instanceof PDFRawStream) prints.add(fingerprint(pdf.context, object));
    if (dict && nameOf(walker.get(dict, 'Type')) === 'Font') {
      const name = bareName(nameOf(walker.get(dict, 'BaseFont')) ?? '');
      letters.set(name, new Set([...(letters.get(name) ?? []), ...(lettersOf(pdf.context, dict)?.values() ?? [])]));
    }
    if (!(object instanceof PDFRawStream) || nameOf(walker.get(object.dict, 'Subtype')) !== 'Image') return;
    try {
      const photo = photoOf(pdf.context, object);
      if (photo && photo.clean() !== photo.bytes) found.add('camera data');
    } catch {
      found.add('a photo that cannot be read');
    }
  });
  return {
    pictures: pdf.getPages().map((p) => walker.pictureOn(p.node)),
    layers,
    privateKeys: [...found],
    units: pdf.getPages().map((p) => { const unit = walker.get(p.node, 'UserUnit'); return unit instanceof PDFNumber ? unit.asNumber() : 1; }),
    letters,
    prints,
    spare: strict ? spareNames(pdf) : [],
    // The saver's own cross-reference and object streams are not document content.
    orphans: pdf.context.enumerateIndirectObjects().filter(([ref, o]) => {
      const kind = nameOf(dictOf(o)?.get(N('Type')));
      return !seen.has(ref.toString()) && kind !== 'XRef' && kind !== 'ObjStm' && !(o instanceof PDFNumber);
    }).length,
    info: !!pdf.context.trailerInfo.Info,
    catalog: dictOf(pdf.context.lookup(root))!.keys().map((k) => plainName(k.asString())),
  };
}

/**
 * Names that a page or form lists but never uses. The scrubber takes these out by following the content word by word. Here
 * the names are only looked for in the plain text of the content, so that a mistake there does not repeat itself here.
 */
function spareNames(pdf: PDFDocument): string[] {
  const { context } = pdf;
  const text = (o: PDFObject | undefined) => (o instanceof PDFRawStream ? new TextDecoder('latin1').decode(decode(context, o)) : '');
  const plain = (words: string) => new Set([...words.matchAll(/\/([^\s()<>[\]{}/%]+)/g)].map(([, name]) => plainName(name!)));
  const look = (o: PDFObject | undefined) => (o instanceof PDFRef ? context.lookup(o) : o);
  const everything = context.enumerateIndirectObjects().map(([, o]) => o);
  const lettersOfFont = (font: PDFDict) => (dictOf(get(context, font, 'CharProcs'))?.values() ?? []).map((o) => text(look(o)));
  // Content without a list of its own uses the list of whatever draws it.
  const borrowing = everything.flatMap((o) => {
    const dict = dictOf(o);
    if (!dict || dict.has(N('Resources'))) return [];
    if (nameOf(get(context, dict, 'Subtype')) === 'Type3') return lettersOfFont(dict);
    return nameOf(get(context, dict, 'Subtype')) === 'Form' ? [text(o)] : [];
  }).join('\n');
  return everything.flatMap((o) => {
    const dict = dictOf(o);
    const resources = dict && dictOf(get(context, dict, 'Resources'));
    if (!resources) return [];
    const own = [text(o), ...contentOf(context, dict).map(text), ...lettersOfFont(dict)].join('\n');
    const used = plain(`${own}\n${borrowing}`);
    return LISTED.flatMap((kind) => (dictOf(get(context, resources, kind))?.keys() ?? []).map((key) => plainName(key.asString())).filter((name) => !used.has(name)));
  });
}
