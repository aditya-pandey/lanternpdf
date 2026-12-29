/**
 * The only file that talks to raw PDFium.
 * Runs in a worker in the app and in Node in the tests, so it uses no browser APIs.
 */
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { Facts } from '../core/recipe.ts';
import { times, type Matrix } from './content.ts';
import { ASTRAY, HYPHEN, MADE, type Glyphs } from './lines.ts';
import { scaleDown } from './scale.ts';

/** Reads a slice on demand, so a 300 MB scan never has to sit in WASM memory. */
export interface ByteSource {
  size: number;
  read(at: number, length: number): Uint8Array;
}

export const bytesSource = (bytes: Uint8Array): ByteSource => ({
  size: bytes.length,
  read: (at, length) => bytes.subarray(at, at + length),
});

export class OpenError extends Error {
  constructor(readonly reason: 'password' | 'damaged') {
    super(reason === 'password' ? 'This PDF is locked with a password.' : 'This file is damaged or is not a PDF.');
  }
}

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

export interface Size {
  width: number;
  height: number;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const RENDER_ANNOTATIONS = 0x01;
const RENDER_RGBA = 0x10;
const BITMAP_BGRA = 4;
const FULL_SAVE = 2;
const ERROR_PASSWORD = 4;
const FLATTEN_FAILED = 0;
const WIDGET = 20;
const HIGHLIGHT = 9;
/** It is printed too. */
const PRINTED = 4;
/** A form drawn by a program inside the file, which only Adobe's software runs. The pages hold a stand-in. */
const DRAWN_BY_ADOBE = 2;
const [PATH, IMAGE, FORM] = [2, 3, 5];
/** Forms inside forms. PDFium itself stops far earlier than a file that never ends. */
const DEEPEST = 12;
/** Points. Printers let colours run about 9 over the edge. */
const BLEED = 20;
/** A crop mark has two parts, a letter drawn as a shape has more than this. */
const SIMPLE_SHAPE = 8;
const HIDDEN = 2;
const NO_VIEW = 32;
const READ_AHEAD = 1 << 18;
/** Where a chapter or a link leads: inside this file, or to an address. */
const [GO_TO, ADDRESS] = [1, 3];
const [TO_POINT, TO_TOP, TO_BOX, TO_TOP_OF_ALL] = [1, 3, 5, 7];
/** A table of contents that never ends is broken. */
const MOST_CHAPTERS = 20_000;
/** Shares of the page. A picture as large as the page is a scan, a tiny one an ornament. */
const [SCAN, ORNAMENT] = [0.8, 0.004];
/** Shares of full light. A picture this bright is a drawing on white. */
const DRAWING = 0.8;

export class Pdfium {
  private constructor(readonly api: WrappedPdfiumModule) {}

  /** The WASM is always handed in. The package's own default would fetch it from a CDN. */
  static async load(wasm: { url: string } | { binary: Uint8Array<ArrayBuffer> }): Promise<Pdfium> {
    const api = await init(
      'url' in wasm ? { locateFile: () => wasm.url } : { wasmBinary: wasm.binary.buffer, locateFile: (f: string) => f },
    );
    api.PDFiumExt_Init();
    return new Pdfium(api);
  }

  heap(): Uint8Array<ArrayBuffer> {
    const { memory } = this.api.pdfium.wasmExports as unknown as { memory: WebAssembly.Memory };
    return new Uint8Array(memory.buffer as ArrayBuffer);
  }

  /** Allocates, runs, always frees. */
  withMemory<T>(bytes: number, run: (pointer: number) => T): T {
    const pointer = this.api.pdfium.wasmExports.malloc(bytes);
    if (!pointer) throw new Error('Not enough memory for this page.');
    try {
      return run(pointer);
    } finally {
      this.api.pdfium.wasmExports.free(pointer);
    }
  }

  floats(count: number, run: (pointer: number) => boolean): Float32Array | null {
    return this.withMemory(count * 4, (p) => (run(p) ? new Float32Array(this.heap().slice(p, p + count * 4).buffer) : null));
  }

  fileAccess(source: ByteSource): { pointer: number; release(): void } {
    const { pdfium } = this.api;
    let block = new Uint8Array(0);
    let blockAt = 0;
    const callback = pdfium.addFunction((_param: number, at: number, target: number, length: number) => {
      const start = at >>> 0;
      const size = length >>> 0;
      if (start + size > source.size) return 0;
      try {
        if (start < blockAt || start + size > blockAt + block.length) {
          block = source.read(start, Math.min(Math.max(size, READ_AHEAD), source.size - start)) as Uint8Array<ArrayBuffer>;
          blockAt = start;
        }
        this.heap().set(block.subarray(start - blockAt, start - blockAt + size), target >>> 0);
        return 1;
      } catch {
        return 0;
      }
    }, 'iiiii');
    const pointer = pdfium.wasmExports.malloc(12);
    pdfium.setValue(pointer, source.size, 'i32');
    pdfium.setValue(pointer + 4, callback, 'i32');
    pdfium.setValue(pointer + 8, 0, 'i32');
    return {
      pointer,
      release: () => {
        pdfium.removeFunction(callback);
        pdfium.wasmExports.free(pointer);
      },
    };
  }

  open(source: ByteSource, password = ''): PdfDocument {
    const access = this.fileAccess(source);
    const handle = this.api.FPDF_LoadCustomDocument(access.pointer, password);
    if (!handle) {
      const locked = this.api.FPDF_GetLastError() === ERROR_PASSWORD;
      access.release();
      throw new OpenError(locked ? 'password' : 'damaged');
    }
    return new PdfDocument(this, handle, access.release, source);
  }

  create(): PdfDocument {
    const handle = this.api.FPDF_CreateNewDocument();
    if (!handle) throw new Error('Could not start a new PDF.');
    return new PdfDocument(this, handle, () => {});
  }
}

export interface Letter {
  /** Empty when the font does not say. */
  char: string;
  font: string;
  under: boolean;
}

/** A point in a page's own measure. A file may leave one of the two out. */
export interface Spot {
  x: number | null;
  y: number | null;
}
interface Target {
  page: number;
  /** Null is the whole page. */
  at: Spot | null;
}
export interface Chapter extends Target {
  title: string;
  /** How many chapters it lies in. */
  depth: number;
}
/** Boxes are shares of the page as it is seen. */
export type Link = { box: Box } & ({ url: string } | Target);

/** Other kinds of address could start programs or open files, so they lead nowhere. */
function webAddress(text: string): string | null {
  const full = /^www\./i.test(text) ? `http://${text}` : text;
  const { protocol } = URL.canParse(full) ? new URL(full) : { protocol: '' };
  if (!['http:', 'https:', 'mailto:'].includes(protocol)) return null;
  // A space would end the address on its way to the browser.
  return /\s/.test(full) ? new URL(full).href.replaceAll(' ', '%20') : full;
}
/** A crop leaves it outside the page. */
const astray = ({ left, top, right, bottom }: Box) => right <= 0 || left >= 1 || bottom <= 0 || top >= 1;
const touches = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** One picture where a page draws it. Only good while that page is open. */
export interface Shown {
  /** From a square of one by one to its place on the page. */
  at: Matrix;
  /** Its size in pixels. */
  pixels: Size;
  /** Width and height of its place, in units of the page, however it is turned there. */
  place: Size;
  /** The number of bytes it takes in the file. */
  weight: number;
  /** Those bytes. */
  raw(): Uint8Array;
  /** The picture alone, without a mask, in the colours of the screen. */
  draw(width: number, height: number): Pixels | null;
}

export class PdfDocument {
  /** PDFium draws filled-in fields only through this. Without it the screen would hide what the export shows. */
  private readonly form: { env: number; info: number } | null = null;

  constructor(
    private readonly engine: Pdfium,
    readonly handle: number,
    private readonly release: () => void,
    /** The file this was opened from. A document made here has none. */
    readonly original?: ByteSource,
  ) {
    const { api } = engine;
    if (api.FPDF_GetFormType(handle) === 0) return;
    const info = api.PDFiumExt_OpenFormFillInfo();
    const env = info && api.PDFiumExt_InitFormFillEnvironment(handle, info);
    if (!env) throw new OpenError('damaged');
    api.FPDF_SetFormFieldHighlightAlpha(env, 0);
    this.form = { env, info };
  }

  close(): void {
    if (this.form) {
      this.engine.api.PDFiumExt_ExitFormFillEnvironment(this.form.env);
      this.engine.api.PDFiumExt_CloseFormFillInfo(this.form.info);
    }
    this.engine.api.FPDF_CloseDocument(this.handle);
    this.release();
  }

  get pageCount(): number {
    return this.engine.api.FPDF_GetPageCount(this.handle);
  }

  /** Size as seen: rotation and crop applied. */
  size(index: number): Size {
    const f = this.engine.floats(2, (p) => this.engine.api.FPDF_GetPageSizeByIndexF(this.handle, index, p));
    if (!f || !(f[0]! > 0) || !(f[1]! > 0)) throw new OpenError('damaged');
    return { width: f[0]!, height: f[1]! };
  }

  /** What PDFium can tell. `factsOf` knows more: PDFium misses signatures inside a form, and calls an empty list of fields a form. */
  facts(): Facts {
    const { api } = this.engine;
    const signatures = Array.from({ length: Math.max(0, api.FPDF_GetSignatureCount(this.handle)) }, (_, i) => api.FPDF_GetSignatureObject(this.handle, i));
    const kind = api.FPDF_GetFormType(this.handle);
    return {
      formFields: kind !== 0,
      adobeOnly: kind === DRAWN_BY_ADOBE,
      bookmarks: api.FPDFBookmark_GetFirstChild(this.handle, 0) !== 0,
      signatures: signatures.some((signature) => api.FPDFSignatureObj_GetContents(signature, 0, 0) > 0),
      attachments: api.FPDFDoc_GetAttachmentCount(this.handle) > 0,
    };
  }

  /** Pages already seen to have no fields that got lost from the file's list of fields. */
  private readonly seen = new Set<number>();
  withPage<T>(index: number, run: (page: number) => T): T {
    const { api } = this.engine;
    const page = api.FPDF_LoadPage(this.handle, index);
    if (!page) throw new Error(`Page ${index + 1} could not be read.`);
    // A page taken out of a form keeps its fields but not the file's list of them, and PDFium then does not draw them.
    // Other programs do, so here they become part of the page as it is opened. The file itself stays as it is.
    if (this.original && !this.form && !this.seen.has(index)) {
      this.seen.add(index);
      let lost = false;
      this.eachNote(page, (note) => (lost ||= api.FPDFAnnot_GetSubtype(note) === WIDGET));
      if (lost) {
        api.FPDF_ClosePage(page);
        this.flattenFields(index);
        return this.withPage(index, run);
      }
    }
    try {
      return run(page);
    } finally {
      api.FPDF_ClosePage(page);
    }
  }

  /** `turn` is clockwise degrees added for this drawing only. Width and height are those of the turned picture. */
  render(index: number, width: number, height: number, turn = 0): Pixels {
    return this.draw(index, { width, height }, { x: 0, y: 0, width, height }, turn);
  }

  /** A part of the picture `render` would make at the size of `whole`, for looking closely without drawing all of it. */
  renderPart(index: number, whole: Size, part: { x: number; y: number } & Size): Pixels {
    return this.draw(index, whole, part, 0);
  }

  private draw(index: number, whole: Size, { x, y, width, height }: { x: number; y: number } & Size, turn: number): Pixels {
    const quarter = turn / 90;
    const { api } = this.engine;
    return this.withPage(index, (page) =>
      this.engine.withMemory(width * height * 4, (buffer) => {
        const bitmap = api.FPDFBitmap_CreateEx(width, height, BITMAP_BGRA, buffer, width * 4);
        if (!bitmap) throw new Error('Not enough memory for this page.');
        try {
          api.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
          api.FPDF_RenderPageBitmap(bitmap, page, -x, -y, whole.width, whole.height, quarter, RENDER_ANNOTATIONS | RENDER_RGBA);
          if (this.form) {
            api.FORM_OnAfterLoadPage(page, this.form.env);
            api.FPDF_FFLDraw(this.form.env, bitmap, page, -x, -y, whole.width, whole.height, quarter, RENDER_ANNOTATIONS | RENDER_RGBA);
            api.FORM_OnBeforeClosePage(page, this.form.env);
          }
          const data = new Uint8ClampedArray(this.engine.heap().slice(buffer, buffer + width * height * 4).buffer);
          return { width, height, data };
        } finally {
          api.FPDFBitmap_Destroy(bitmap);
        }
      }),
    );
  }

  /** `turn` is applied only while reading, because the order of words depends on which way up a page is. */
  text(index: number, turn = 0): string {
    const { api } = this.engine;
    return this.withPage(index, (page) => {
      const upright = api.FPDFPage_GetRotation(page);
      if (turn) api.FPDFPage_SetRotation(page, (upright + turn / 90) % 4);
      const text = api.FPDFText_LoadPage(page);
      if (turn) api.FPDFPage_SetRotation(page, upright);
      if (!text) return '';
      try {
        const count = api.FPDFText_CountChars(text);
        if (count <= 0) return '';
        return this.engine.withMemory((count + 1) * 2, (p) => {
          api.FPDFText_GetText(text, 0, count, p);
          return api.pdfium.UTF16ToString(p);
        });
      } finally {
        api.FPDFText_ClosePage(text);
      }
    });
  }

  // For reading. Everything here is told as the page is seen, from its top left corner.

  /** From a page's own measure to shares of the page as it is seen: x = [0] + [1]x + [2]y, y = [3] + [4]x + [5]y. */
  private asSeen(page: number): (x: number, y: number) => [number, number] {
    const { api } = this.engine;
    const far = 1_000_000;
    const point = (right: number, down: number) =>
      this.engine.withMemory(16, (p) => {
        api.FPDF_DeviceToPage(page, 0, 0, far, far, 0, right, down, p, p + 8);
        return [api.pdfium.getValue(p, 'double'), api.pdfium.getValue(p + 8, 'double')] as [number, number];
      });
    const [zero, right, down] = [point(0, 0), point(far, 0), point(0, far)];
    const [a, b, c, d] = [right[0] - zero[0], right[1] - zero[1], down[0] - zero[0], down[1] - zero[1]];
    const size = a * d - b * c;
    return (x, y) => [((x - zero[0]) * d - (y - zero[1]) * c) / size, ((y - zero[1]) * a - (x - zero[0]) * b) / size];
  }
  private boxSeen(to: (x: number, y: number) => [number, number], points: [number, number][]): Box {
    const all = points.map(([x, y]) => to(x, y));
    const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])];
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  }

  /** Every letter with its place in points. A crop can leave letters outside the page, and those are marked. */
  glyphs(index: number): Glyphs {
    const { api } = this.engine;
    const { width, height } = this.size(index);
    return this.withPage(index, (page) => {
      const text = api.FPDFText_LoadPage(page);
      const count = text ? Math.max(0, api.FPDFText_CountChars(text)) : 0;
      const found: Glyphs = { codes: new Uint32Array(count), boxes: new Float32Array(count * 4), ways: new Float32Array(count), kinds: new Uint8Array(count) };
      if (!text) return found;
      const to = this.asSeen(page);
      const [ox, oy] = to(0, 0);
      try {
        this.engine.withMemory(32, (p) => {
          for (let i = 0; i < count; i++) {
            found.codes[i] = api.FPDFText_GetUnicode(text, i);
            found.kinds[i] = (api.FPDFText_IsGenerated(text, i) > 0 ? MADE : 0) | (api.FPDFText_IsHyphen(text, i) > 0 ? HYPHEN : 0);
            if (found.kinds[i]! & MADE || !api.FPDFText_GetLooseCharBox(text, i, p)) continue;
            const view = new Float32Array(this.engine.heap().buffer, p, 4);
            const [l, t, r, b] = [view[0]!, view[1]!, view[2]!, view[3]!];
            const { left, top, right, bottom } = this.boxSeen(to, [[l, t], [r, b]]);
            found.boxes.set([left * width, top * height, right * width, bottom * height], i * 4);
            // The angle is told against the clock, on a page whose y runs upwards.
            const angle = api.FPDFText_GetCharAngle(text, i);
            const [ax, ay] = to(Math.cos(angle), -Math.sin(angle));
            found.ways[i] = (Math.atan2((ay - oy) * height, (ax - ox) * width) * 180) / Math.PI;
            if (astray({ left, top, right, bottom })) found.kinds[i]! |= ASTRAY;
          }
        });
        return found;
      } finally {
        api.FPDFText_ClosePage(text);
      }
    });
  }

  /** The words of a chapter's title, or an address, which PDFium hands over as bytes. */
  private bytesOf(ask: (buffer: number, length: number) => number, unit = 1): Uint8Array {
    const length = ask(0, 0) * unit;
    if (length <= unit) return new Uint8Array(0);
    return this.engine.withMemory(length, (p) => (ask(p, length / unit), this.engine.heap().slice(p, p + length - unit)));
  }
  private target(dest: number): Target | null {
    const { api } = this.engine;
    const page = dest ? api.FPDFDest_GetDestPageIndex(this.handle, dest) : -1;
    if (page < 0 || page >= this.pageCount) return null;
    const at = this.engine.withMemory(40, (p): Spot | null => {
      const kind = api.FPDFDest_GetView(dest, p, p + 4);
      const value = (n: number) => api.pdfium.getValue(p + 4 + n * 4, 'float');
      if (kind === TO_TOP || kind === TO_TOP_OF_ALL) return { x: null, y: value(0) };
      if (kind === TO_BOX) return { x: value(0), y: value(3) };
      if (kind !== TO_POINT || !api.FPDFDest_GetLocationInPage(dest, p, p + 4, p + 8, p + 12, p + 16, p + 20)) return null;
      const known = (n: number) => (api.pdfium.getValue(p + n * 4, 'i32') ? api.pdfium.getValue(p + 12 + n * 4, 'float') : null);
      return known(0) === null && known(1) === null ? null : { x: known(0), y: known(1) };
    });
    return { page, at };
  }

  /** The file's own table of contents, in reading order. */
  chapters(): Chapter[] {
    const { api } = this.engine;
    const found: Chapter[] = [];
    const met = new Set<number>();
    const walk = (first: number, depth: number) => {
      for (let one = first; one && !met.has(one) && met.size < MOST_CHAPTERS; one = api.FPDFBookmark_GetNextSibling(this.handle, one)) {
        met.add(one);
        const title = new TextDecoder('utf-16le').decode(this.bytesOf((p, n) => api.FPDFBookmark_GetTitle(one, p, n)).slice(0, -1)).replace(/[\0-\x1f\x7f]+/g, ' ').trim();
        const action = api.FPDFBookmark_GetAction(one);
        const goal = this.target(api.FPDFBookmark_GetDest(this.handle, one) || (action && api.FPDFAction_GetType(action) === GO_TO ? api.FPDFAction_GetDest(this.handle, action) : 0));
        if (goal) found.push({ title: title || `Page ${goal.page + 1}`, depth, ...goal });
        walk(api.FPDFBookmark_GetFirstChild(this.handle, one), goal ? depth + 1 : depth);
      }
    };
    walk(api.FPDFBookmark_GetFirstChild(this.handle, 0), 0);
    return found;
  }

  /** How far down the page a point lies, from 0 to 1. */
  spot(index: number, { x, y }: Spot): number {
    return this.withPage(index, (page) => {
      const to = this.asSeen(page);
      const [, fromX] = to(1, 0);
      const [, zero] = to(0, 0);
      // On a page that is turned on its side the way down is the file's x. Without it only the top is certain.
      const sideways = Math.abs(fromX - zero) > 1e-9;
      if (sideways ? x === null : y === null) return 0;
      return Math.min(Math.max(to(x ?? 0, y ?? 0)[1], 0), 1);
    });
  }

  /** Links that lead somewhere in this file or to the web, and addresses that only stand in the text. */
  links(index: number): Link[] {
    const { api } = this.engine;
    const ascii = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    return this.withPage(index, (page) => {
      const to = this.asSeen(page);
      const found: Link[] = [];
      this.engine.withMemory(24, (p) => {
        api.pdfium.setValue(p, 0, 'i32');
        while (api.FPDFLink_Enumerate(page, p, p + 4)) {
          const link = api.pdfium.getValue(p + 4, 'i32');
          if (!api.FPDFLink_GetAnnotRect(link, p + 8)) continue;
          const [l, t, r, b] = [8, 12, 16, 20].map((at) => api.pdfium.getValue(p + at, 'float')) as [number, number, number, number];
          const box = this.boxSeen(to, [[l, t], [r, b]]);
          const action = api.FPDFLink_GetAction(link);
          const kind = action ? api.FPDFAction_GetType(action) : 0;
          const goal = this.target(api.FPDFLink_GetDest(this.handle, link) || (kind === GO_TO ? api.FPDFAction_GetDest(this.handle, action) : 0));
          const url = kind === ADDRESS ? webAddress(ascii(this.bytesOf((q, n) => api.FPDFAction_GetURIPath(this.handle, action, q, n)))) : null;
          if (goal) found.push({ box, ...goal });
          else if (url) found.push({ box, url });
        }
      });
      const text = api.FPDFText_LoadPage(page);
      const list = text && api.FPDFLink_LoadWebLinks(text);
      if (list) {
        const drawn = found.length;
        for (let i = 0; i < api.FPDFLink_CountWebLinks(list); i++) {
          const url = webAddress(new TextDecoder('utf-16le').decode(this.bytesOf((q, n) => api.FPDFLink_GetURL(list, i, q, n), 2)));
          if (!url) continue;
          for (let n = 0; n < api.FPDFLink_CountRects(list, i); n++) {
            const box = this.engine.withMemory(32, (q) => {
              if (!api.FPDFLink_GetRect(list, i, n, q, q + 8, q + 16, q + 24)) return null;
              const [l, t, r, b] = [0, 8, 16, 24].map((at) => api.pdfium.getValue(q + at, 'double')) as [number, number, number, number];
              return this.boxSeen(to, [[l, t], [r, b]]);
            });
            if (box && !found.slice(0, drawn).some((other) => touches(other.box, box))) found.push({ box, url });
          }
        }
        api.FPDFLink_CloseWebLinks(list);
      }
      if (text) api.FPDFText_ClosePage(text);
      return found.filter(({ box }) => !astray(box));
    });
  }

  /** Where photos lie. On a dark page they keep their colours, but a scan or a drawing on white turns dark like the rest. */
  photos(index: number): Box[] {
    const { api } = this.engine;
    const places: Box[] = [];
    const to = this.withPage(index, (page) => this.asSeen(page));
    this.eachShown(index, ({ at: [a, b, c, d, e, f], pixels }) => {
      if (pixels.width * pixels.height < 64) return;
      const box = this.boxSeen(to, [[e, f], [e + a, f + b], [e + c, f + d], [e + a + c, f + b + d]]);
      const own = { left: Math.max(box.left, 0), top: Math.max(box.top, 0), right: Math.min(box.right, 1), bottom: Math.min(box.bottom, 1) };
      const share = Math.max(0, own.right - own.left) * Math.max(0, own.bottom - own.top);
      if (share > ORNAMENT && share < SCAN) places.push(own);
    });
    if (!places.length) return [];
    const size = this.size(index);
    const wide = 240;
    const { width, height, data } = this.render(index, wide, Math.max(1, Math.round((wide * size.height) / size.width)));
    return places.filter(({ left, top, right, bottom }) => {
      let [light, dots] = [0, 0];
      for (let y = Math.floor(top * height); y < bottom * height && y < height; y++)
        for (let x = Math.floor(left * width); x < right * width && x < width; x++, dots++) {
          const i = (y * width + x) * 4;
          light += data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
        }
      return dots > 0 && light / dots / 255 < DRAWING;
    });
  }

  /** What sits on a page: used to prove that a blacked-out page is one image and nothing else. */
  inventory(index: number): { objects: number; images: number; annotations: number } {
    const { api } = this.engine;
    return this.withPage(index, (page) => {
      const objects = api.FPDFPage_CountObjects(page);
      let images = 0;
      for (let i = 0; i < objects; i++) if (api.FPDFPageObj_GetType(api.FPDFPage_GetObject(page, i)) === IMAGE) images++;
      return { objects, images, annotations: api.FPDFPage_GetAnnotCount(page) };
    });
  }

  /** Runs through the pictures a page draws, also inside its forms, always in the same order. With `only` it goes to that one alone. */
  eachShown(index: number, visit: (picture: Shown, nth: number) => void, only?: number): void {
    const { api } = this.engine;
    let nth = -1;
    const list = (count: number, get: (i: number) => number, around: Matrix, depth: number) => {
      for (let i = 0; i < count; i++) {
        const object = get(i);
        const kind = api.FPDFPageObj_GetType(object);
        if (kind !== IMAGE && kind !== FORM) continue;
        if (kind === IMAGE && ++nth !== (only ?? nth)) continue;
        const own = this.engine.floats(6, (p) => api.FPDFPageObj_GetMatrix(object, p));
        if (!own) continue;
        const place = times([...own] as Matrix, around);
        if (kind === IMAGE) visit(this.shown(object, place), nth);
        else if (depth < DEEPEST) list(api.FPDFFormObj_CountObjects(object), (n) => api.FPDFFormObj_GetObject(object, n), place, depth + 1);
      }
    };
    this.withPage(index, (page) => list(api.FPDFPage_CountObjects(page), (i) => api.FPDFPage_GetObject(page, i), [1, 0, 0, 1, 0, 0], 0));
  }

  private shown(object: number, at: Matrix): Shown {
    const { api } = this.engine;
    const place = { width: Math.hypot(at[0], at[1]), height: Math.hypot(at[2], at[3]) };
    const pixels = this.engine.withMemory(8, (p) =>
      api.FPDFImageObj_GetImagePixelSize(object, p, p + 4) ? { width: api.pdfium.getValue(p, 'i32'), height: api.pdfium.getValue(p + 4, 'i32') } : { width: 0, height: 0 },
    );
    const weight = api.FPDFImageObj_GetImageDataRaw(object, 0, 0);
    return {
      at,
      pixels,
      place,
      weight,
      raw: () => this.engine.withMemory(Math.max(1, weight), (p) => (api.FPDFImageObj_GetImageDataRaw(object, p, weight), this.engine.heap().slice(p, p + weight))),
      draw: (width, height) => {
        const bitmap = api.FPDFImageObj_GetBitmap(object);
        if (!bitmap) return null;
        try {
          const format = api.FPDFBitmap_GetFormat(bitmap);
          const at = api.FPDFBitmap_GetBuffer(bitmap);
          const [wide, high, stride] = [api.FPDFBitmap_GetWidth(bitmap), api.FPDFBitmap_GetHeight(bitmap), api.FPDFBitmap_GetStride(bitmap)];
          const channels = format === 1 ? 1 : format === 2 ? 3 : 4;
          return scaleDown({ width: wide, height: high, stride, channels, rgb: false, data: this.engine.heap().subarray(at, at + stride * high) }, width, height);
        } finally {
          api.FPDFBitmap_Destroy(bitmap);
        }
      },
    };
  }

  /** Runs through the notes of a page, last one first, so that they can be removed on the way. */
  private eachNote(page: number, visit: (note: number, index: number) => void): void {
    const { api } = this.engine;
    for (let i = api.FPDFPage_GetAnnotCount(page) - 1; i >= 0; i--) {
      const note = api.FPDFPage_GetAnnot(page, i);
      if (!note) continue;
      visit(note, i);
      api.FPDFPage_CloseAnnot(note);
    }
  }

  /** Where notes sit that `isGone` picks, in pixels of a picture of the page. */
  noteBoxes(index: number, isGone: (kind: number, has: (key: string) => boolean) => boolean, width: number, height: number, turn = 0): Box[] {
    const { api } = this.engine;
    return this.withPage(index, (page) => {
      const boxes: Box[] = [];
      this.eachNote(page, (note) => {
        const corners = isGone(api.FPDFAnnot_GetSubtype(note), (key) => api.FPDFAnnot_HasKey(note, key)) ? this.engine.floats(4, (p) => api.FPDFAnnot_GetRect(note, p)) : null;
        if (!corners) return;
        const points = [[corners[0]!, corners[1]!], [corners[2]!, corners[3]!]].map(([x, y]) =>
          this.engine.withMemory(8, (p) => {
            api.FPDF_PageToDevice(page, 0, 0, width, height, turn / 90, x!, y!, p, p + 4);
            return [api.pdfium.getValue(p, 'i32'), api.pdfium.getValue(p + 4, 'i32')] as [number, number];
          }),
        );
        const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
        boxes.push({ left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) });
      });
      return boxes;
    });
  }

  /** Every letter of a page in the order it was written, with the name of its font, and whether it lies under one of the boxes. */
  letters(index: number, boxes: [number, number, number, number][] = []): Letter[] {
    const { api } = this.engine;
    const names = new Map<string, string>();
    return this.withPage(index, (page) => {
      const text = api.FPDFText_LoadPage(page);
      if (!text) return [];
      try {
        return this.engine.withMemory(36 + 256, (p) =>
          Array.from({ length: Math.max(0, api.FPDFText_CountChars(text)) }, (_, i) => {
            const length = api.FPDFText_GetFontInfo(text, i, p + 36, 256, p + 32);
            const raw = length > 0 && length <= 256 ? String.fromCharCode(...this.engine.heap().subarray(p + 36, p + 35 + length)) : '';
            if (!names.has(raw)) names.set(raw, raw.replace(/^[A-Z]{6}\+/, ''));
            const box = api.FPDFText_GetCharBox(text, i, p, p + 8, p + 16, p + 24) ? [0, 16, 8, 24].map((at) => api.pdfium.getValue(p + at, 'double')) : null;
            const under = boxes.some((b) => !box || !(box[2]! < b[0] || b[2] < box[0]! || box[3]! < b[1] || b[3] < box[1]!));
            const code = api.FPDFText_GetUnicode(text, i);
            return { char: api.FPDFText_HasUnicodeMapError(text, i) > 0 ? '' : String.fromCodePoint(code), font: names.get(raw)!, under };
          }),
        );
      } finally {
        api.FPDFText_ClosePage(text);
      }
    });
  }

  /**
   * True when words, pictures or drawings lie outside the visible page, where nobody sees them but any program can find them.
   * Crop marks and colours that run over the edge for printing do not count.
   */
  hidesOutside(index: number): boolean {
    const { api } = this.engine;
    const [left, bottom, right, top] = this.areaOf(index, { x: 0, y: 0, width: 1, height: 1 });
    const over = (l: number, b: number, r: number, t: number, by: number) => l < left - by || b < bottom - by || r > right + by || t > top + by;
    return this.withPage(index, (page) => {
      for (let i = api.FPDFPage_CountObjects(page) - 1; i >= 0; i--) {
        const object = api.FPDFPage_GetObject(page, i);
        const kind = api.FPDFPageObj_GetType(object);
        if (kind !== IMAGE && kind !== FORM && !(kind === PATH && api.FPDFPath_CountSegments(object) > SIMPLE_SHAPE)) continue;
        const box = this.engine.floats(4, (p) => api.FPDFPageObj_GetBounds(object, p, p + 4, p + 8, p + 12));
        if (box && over(box[0]!, box[1]!, box[2]!, box[3]!, BLEED)) return true;
      }
      const text = api.FPDFText_LoadPage(page);
      if (!text) return false;
      try {
        return this.engine.withMemory(32, (p) => {
          for (let i = api.FPDFText_CountChars(text) - 1; i >= 0; i--) {
            if (api.FPDFText_GetUnicode(text, i) <= 32 || !api.FPDFText_GetCharBox(text, i, p, p + 8, p + 16, p + 24)) continue;
            const [l, r, b, t] = [0, 8, 16, 24].map((at) => api.pdfium.getValue(p + at, 'double')) as [number, number, number, number];
            if (r < left - 1 || l > right + 1 || t < bottom - 1 || b > top + 1) return true;
          }
          return false;
        });
      } finally {
        api.FPDFText_ClosePage(text);
      }
    });
  }

  /** Left, bottom, right and top of a part of the page, in the page's own measure. The part is given in fractions of the page as seen. */
  areaOf(index: number, part: { x: number; y: number; width: number; height: number }): [number, number, number, number] {
    const { api } = this.engine;
    const fine = 100_000;
    return this.withPage(index, (page) => {
      const points = [[part.x, part.y], [part.x + part.width, part.y + part.height]].map(([x, y]) =>
        this.engine.withMemory(16, (p) => {
          api.FPDF_DeviceToPage(page, 0, 0, fine, fine, 0, Math.round(x! * fine), Math.round(y! * fine), p, p + 8);
          return [api.pdfium.getValue(p, 'double'), api.pdfium.getValue(p + 8, 'double')] as [number, number];
        }),
      );
      const [[ax, ay], [bx, by]] = points as [[number, number], [number, number]];
      return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
    });
  }

  /** Stops PDFium from drawing these notes, in the open document only. */
  hideNotes(index: number, notes: number[]): void {
    if (!notes.length) return;
    const { api } = this.engine;
    this.withPage(index, (page) => this.eachNote(page, (note, i) => notes.includes(i) && api.FPDFAnnot_SetFlags(note, api.FPDFAnnot_GetFlags(note) | HIDDEN)));
  }

  /** The number a page has inside its file. */
  pageNumber(index: number): number {
    return this.engine.api.EPDFDoc_GetPageObjectNumberByIndex(this.handle, index);
  }

  /** Some of the pages as a file of their own, written by PDFium. */
  copyOf(indexes: number[]): Uint8Array<ArrayBuffer> {
    const copy = this.engine.create();
    try {
      copy.importPages(this, indexes);
      return copy.save();
    } finally {
      copy.close();
    }
  }

  importPages(from: PdfDocument, indexes: number[]): void {
    const { api } = this.engine;
    try {
      const ok = this.engine.withMemory(indexes.length * 4, (p) => {
        indexes.forEach((index, i) => api.pdfium.setValue(p + i * 4, index, 'i32'));
        return api.FPDF_ImportPagesByIndex(this.handle, from.handle, p, indexes.length, this.pageCount);
      });
      if (!ok) throw new Error('PDFium said no.');
    } catch (cause) {
      throw new Error('Some pages are built in a way that cannot be copied.', { cause });
    }
  }

  turn(index: number, degrees: number): void {
    if (degrees % 360 === 0) return;
    const { api } = this.engine;
    this.withPage(index, (page) => api.FPDFPage_SetRotation(page, (api.FPDFPage_GetRotation(page) + degrees / 90) % 4));
  }

  hasFields(index: number): boolean {
    let found = false;
    this.withPage(index, (page) => this.eachNote(page, (note) => (found ||= this.engine.api.FPDFAnnot_GetSubtype(note) === WIDGET)));
    return found;
  }

  /**
   * Turns form fields into plain page content, so their look survives and their hidden values do not.
   * Pages without fields are left alone, because flattening also drops links.
   * Fields that only show in print go first, or they would appear.
   */
  flattenFields(index: number): boolean {
    if (!this.hasFields(index)) return false;
    const { api } = this.engine;
    return this.withPage(index, (page) => {
      this.eachNote(page, (note, i) => api.FPDFAnnot_GetFlags(note) & (HIDDEN | NO_VIEW) && api.FPDFPage_RemoveAnnot(page, i));
      if (api.FPDFPage_Flatten(page, 0) === FLATTEN_FAILED) throw new Error('A form on one page could not be flattened.');
      return true;
    });
  }

  /** Adds a page holding exactly one image that fills it. */
  addImagePage(size: Size, image: { jpeg: Uint8Array } | { pixels: Pixels }): void {
    const { api } = this.engine;
    const page = api.FPDFPage_New(this.handle, this.pageCount, size.width, size.height);
    if (!page) throw new Error('Could not add a page.');
    try {
      const object = api.FPDFPageObj_NewImageObj(this.handle);
      const ok = 'jpeg' in image ? this.loadJpeg(object, image.jpeg) : this.loadPixels(object, image.pixels);
      if (!ok) {
        api.FPDFPageObj_Destroy(object);
        throw new Error('This image could not be placed.');
      }
      api.FPDFImageObj_SetMatrix(object, size.width, 0, 0, size.height, 0, 0);
      api.FPDFPage_InsertObject(page, object);
      if (!api.FPDFPage_GenerateContent(page)) throw new Error('Could not write the page.');
    } finally {
      api.FPDF_ClosePage(page);
    }
  }

  private loadJpeg(object: number, jpeg: Uint8Array): boolean {
    const access = this.engine.fileAccess(bytesSource(jpeg));
    try {
      return this.engine.api.FPDFImageObj_LoadJpegFileInline(0, 0, object, access.pointer);
    } finally {
      access.release();
    }
  }

  private loadPixels(object: number, { width, height, data }: Pixels): boolean {
    const { api } = this.engine;
    const stride = Math.ceil((width * 3) / 4) * 4;
    return this.engine.withMemory(stride * height, (buffer) => {
      const heap = this.engine.heap();
      for (let y = 0; y < height; y++) {
        let to = buffer + y * stride;
        for (let from = y * width * 4, end = from + width * 4; from < end; from += 4) {
          heap[to++] = data[from + 2]!;
          heap[to++] = data[from + 1]!;
          heap[to++] = data[from]!;
        }
      }
      const bitmap = api.FPDFBitmap_CreateEx(width, height, 2, buffer, stride);
      if (!bitmap) return false;
      try {
        return api.FPDFImageObj_SetBitmap(0, 0, object, bitmap);
      } finally {
        api.FPDFBitmap_Destroy(bitmap);
      }
    });
  }

  /** Lays marks over words, as other programs know them. Areas are told as the page is seen: x, y, width, height in points. */
  mark(index: number, marks: { areas: [number, number, number, number][]; ink: [number, number, number]; note: string }[]): void {
    const { api } = this.engine;
    const { width, height } = this.size(index);
    const far = 1_000_000;
    this.withPage(index, (page) => {
      const own = (x: number, y: number) =>
        this.engine.withMemory(16, (p) => {
          api.FPDF_DeviceToPage(page, 0, 0, far, far, 0, Math.round((x / width) * far), Math.round((y / height) * far), p, p + 8);
          return [api.pdfium.getValue(p, 'double'), api.pdfium.getValue(p + 8, 'double')] as [number, number];
        });
      const before = api.FPDFPage_GetAnnotCount(page);
      /** All of them or none. A half-written one would show in the open file and go into its next copy. */
      const undo = (): void => {
        while (api.FPDFPage_GetAnnotCount(page) > before && api.FPDFPage_RemoveAnnot(page, api.FPDFPage_GetAnnotCount(page) - 1));
      };
      for (const { areas, ink, note } of marks) {
        const made = api.FPDFPage_CreateAnnot(page, HIGHLIGHT);
        if (!made) {
          undo();
          throw new Error('A mark could not be written into the PDF.');
        }
        let whole = false;
        try {
          // Upper left, upper right, lower left, lower right, as the words are read.
          const quads = areas.map(([x, y, w, h]) => [own(x, y), own(x + w, y), own(x, y + h), own(x + w, y + h)]);
          const [across, up] = [0, 1].map((n) => quads.flat().map((point) => point[n as 0 | 1]));
          const floats = (values: number[], use: (p: number) => boolean) =>
            this.engine.withMemory(values.length * 4, (p) => {
              values.forEach((value, i) => api.pdfium.setValue(p + i * 4, value, 'float'));
              return use(p);
            });
          // Left, top, right, bottom.
          let ok = floats([Math.min(...across!), Math.max(...up!), Math.max(...across!), Math.min(...up!)], (p) => api.FPDFAnnot_SetRect(made, p));
          for (const quad of quads) ok = floats(quad.flat(), (p) => api.FPDFAnnot_AppendAttachmentPoints(made, p)) && ok;
          ok = api.EPDFAnnot_SetColor(made, 0, ...ink) && ok;
          ok = api.FPDFAnnot_SetFlags(made, PRINTED) && ok;
          ok = this.engine.withMemory((note.length + 1) * 2, (p) => {
            api.pdfium.stringToUTF16(note, p, (note.length + 1) * 2);
            return api.FPDFAnnot_SetStringValue(made, 'Contents', p);
          }) && ok;
          if (!ok || !api.EPDFAnnot_GenerateAppearance(made)) throw new Error('A mark could not be written into the PDF.');
          whole = true;
        } finally {
          api.FPDFPage_CloseAnnot(made);
          if (!whole) undo();
        }
      }
    });
  }
  /** Takes the last ones off again. */
  unmark(index: number, count: number): void {
    const { api } = this.engine;
    this.withPage(index, (page) => {
      for (let i = 0; i < count; i++) api.FPDFPage_RemoveAnnot(page, api.FPDFPage_GetAnnotCount(page) - 1);
    });
  }
  /** What is written on the marks of a page. */
  notes(index: number): string[] {
    const { api } = this.engine;
    const found: string[] = [];
    this.withPage(index, (page) =>
      this.eachNote(page, (note) => {
        if (api.FPDFAnnot_GetSubtype(note) === HIGHLIGHT) found.unshift(new TextDecoder('utf-16le').decode(this.bytesOf((p, n) => api.FPDFAnnot_GetStringValue(note, 'Contents', p, n)).slice(0, -1)).replace(/\0/g, ''));
      }),
    );
    return found;
  }

  /** Its owner locked it against changes, or against reading without a password. */
  guarded(): boolean {
    return this.engine.api.FPDF_GetSecurityHandlerRevision(this.handle) >= 0;
  }

  /** Always a complete new file, never an update appended to an old one. */
  save(): Uint8Array<ArrayBuffer> {
    const { api } = this.engine;
    const parts: Uint8Array[] = [];
    let total = 0;
    const callback = api.pdfium.addFunction((_self: number, data: number, size: number) => {
      const part = this.engine.heap().slice(data >>> 0, (data >>> 0) + (size >>> 0));
      parts.push(part);
      total += part.length;
      return 1;
    }, 'iiii');
    try {
      const ok = this.engine.withMemory(8, (writer) => {
        api.pdfium.setValue(writer, 1, 'i32');
        api.pdfium.setValue(writer + 4, callback, 'i32');
        return api.FPDF_SaveAsCopy(this.handle, writer, FULL_SAVE);
      });
      if (!ok) throw new Error('The PDF could not be written.');
    } finally {
      api.pdfium.removeFunction(callback);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
}
