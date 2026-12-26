import { beforeAll, describe, expect, it } from 'vitest';
import { careless, columns, guide, turned, WAYS } from '../fixtures/reading.ts';
import { HYPHEN, layerOf } from '../src/engine/lines.ts';
import { darken } from '../src/engine/night.ts';
import { bytesSource, type PdfDocument, type Pdfium } from '../src/engine/pdfium.ts';
import { loadEngine } from './tools.ts';

let engine: Pdfium;
const open = (bytes: Uint8Array, password?: string) => engine.open(bytesSource(bytes), password);
const layer = (file: PdfDocument, index: number) => layerOf(file.glyphs(index));
beforeAll(async () => {
  engine = await loadEngine();
});

describe('words on a page', () => {
  it.each(WAYS.map((way, index) => ({ ...way, index })))('lie on their letters: turned $turn, cropped $crop', async ({ index }) => {
    const file = open(await turned());
    const { width, height } = file.size(index);
    const picture = file.render(index, width * 2, height * 2);
    const { lines, text } = layer(file, index);
    expect(text).toContain('Quiet harbour');
    const inside = (x: number, y: number) => lines.some((l) => x >= l.x * 2 - 2 && x <= (l.x + l.width) * 2 + 2 && y >= l.y * 2 - 2 && y <= (l.y + l.height) * 2 + 2);
    let astray = 0;
    const inked = new Set<number>();
    for (let y = 0; y < picture.height; y++)
      for (let x = 0; x < picture.width; x++) {
        if (picture.data[(y * picture.width + x) * 4]! > 120) continue;
        if (!inside(x, y)) astray++;
        lines.forEach((l, i) => x >= l.x * 2 && x <= (l.x + l.width) * 2 && y >= l.y * 2 && y <= (l.y + l.height) * 2 && inked.add(i));
      }
    expect(astray).toBe(0);
    expect(inked.size).toBe(lines.length);
    expect(lines).toHaveLength(3);
    file.close();
  });

  it('say which way each line runs', async () => {
    const file = open(await turned());
    const way = (index: number) => {
      const { text, lines } = layer(file, index);
      return Object.fromEntries(lines.map((l) => [text.slice(l.at, l.to).trim(), l.way]));
    };
    expect(way(0)).toEqual({ 'Quiet harbour': 0, 'boats at rest': 0, upwards: 270 });
    expect(way(1)).toEqual({ 'Quiet harbour': 90, 'boats at rest': 90, upwards: 0 });
    expect(way(2)).toEqual({ 'Quiet harbour': 180, 'boats at rest': 180, upwards: 90 });
    file.close();
  });

  it('come in the order they are read, line by line, with far apart parts on their own', async () => {
    const file = open(await columns());
    const { text, lines, boxes } = layer(file, 0);
    expect(lines.map((l) => text.slice(l.at, l.to).trim())).toEqual([
      'The café opens early and serves an exam\u00ad',
      'ple of what is best about the town.',
      'Nobody waits long.',
      'The second column begins',
      'where the first one ends.',
      'Total',
      '112.50',
    ]);
    expect(boxes).toHaveLength(text.length * 4);
    file.close();
  });

  it('outside the cropped page are not there', async () => {
    const file = open(await careless());
    expect(layer(file, 0).text.trim()).toBe('Visible harbour words');
    file.close();
  });
  it('keep a hyphen that is drawn, even where the font calls it the soft one', () => {
    const three = (kind: number) => layerOf({ codes: Uint32Array.of(65, 0xad, 66), boxes: Float32Array.from([0, 0, 9, 9, 9, 0, 18, 9, 18, 0, 27, 9]), ways: new Float32Array(3), kinds: Uint8Array.of(0, kind, 0) }).text;
    expect(three(0)).toBe('A-B');
    expect(three(HYPHEN)).toBe('A\u00adB');
  });
  it('survive a font that gives a letter an impossible number', () => {
    const one = (code: number) => layerOf({ codes: Uint32Array.of(65, code, 66), boxes: Float32Array.from([0, 0, 9, 9, 9, 0, 18, 9, 18, 0, 27, 9]), ways: new Float32Array(3), kinds: new Uint8Array(3) }).text;
    expect(one(0xffffff)).toBe('A\ufffdB');
    expect(one(0xd800)).toBe('A\ufffdB');
  });
});

describe('a locked file', () => {
  it('opens only with its password', async () => {
    const bytes = await guide(6, 'sea breeze');
    expect(() => open(bytes)).toThrowError(expect.objectContaining({ reason: 'password' }));
    expect(() => open(bytes, 'land breeze')).toThrowError(expect.objectContaining({ reason: 'password' }));
    const file = open(bytes, 'sea breeze');
    expect(layer(file, 0).text).toContain('Harbour guide');
    file.close();
  });
  it('takes a password with letters beyond English', async () => {
    const file = open(await guide(6, 'Müñchen'), 'Müñchen');
    expect(file.pageCount).toBe(6);
    file.close();
  });
});

describe('chapters', () => {
  it('have their titles, depth and page, however they point there', async () => {
    const file = open(await guide());
    const chapters = file.chapters();
    expect(chapters.map(({ title, depth, page }) => [title, depth, page])).toEqual([
      ['Welcome', 0, 0],
      ['Boats – old & new', 0, 1],
      ['Ropes', 1, 2],
      ['The lighthouse', 1, 3],
      ['Leaving', 0, 4],
    ]);
    expect(chapters[0]!.at).toBeNull();
    // 220 points from the bottom of a page 842 points high.
    expect(file.spot(3, chapters[3]!.at!)).toBeCloseTo((842 - 220) / 842, 3);
    file.close();
  });
  it('that run in circles come to an end', async () => {
    const bytes = await guide();
    const { PDFDocument, PDFDict, PDFName } = await import('@cantoo/pdf-lib');
    const pdf = await PDFDocument.load(bytes);
    const root = pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const last = pdf.context.lookup(root.get(PDFName.of('Last')), PDFDict);
    last.set(PDFName.of('Next'), root.get(PDFName.of('First'))!);
    const file = open(await pdf.save());
    expect(file.chapters()).toHaveLength(5);
    file.close();
  });
  it('are none in a file without them', async () => {
    const file = open(await columns());
    expect(file.chapters()).toEqual([]);
    file.close();
  });
});

describe('links', () => {
  it('lead to a page or to the web, and to nothing else', async () => {
    const file = open(await guide());
    const links = file.links(0);
    expect(links.map((l) => ('url' in l ? l.url : `page ${l.page + 1}`))).toEqual(['page 4', 'https://example.org/boats?a=1&b=2', 'mailto:harbour@example.org', 'http://www.example.org/tides']);
    const [first] = links;
    expect(first!.box.left).toBeCloseTo(64 / 595, 3);
    expect(first!.box.top).toBeCloseTo((842 - 412) / 842, 3);
    expect(first!.box.right).toBeCloseTo(200 / 595, 3);
    file.close();
  });
  it('outside the cropped page are not there, and never hold a space, which the Mac would refuse to open', async () => {
    const file = open(await careless());
    expect(file.links(0).map((l) => 'url' in l && l.url)).toEqual(['https://example.org/my%20file.pdf', 'https://example.org/', 'mailto:the%20harbour@example.org', 'https://example.org/%20/a?b=c%20d']);
    file.close();
  });
});

describe('pictures of a page', () => {
  it('can be drawn in part, and the part is the same as in the whole', async () => {
    const file = open(await turned());
    for (const index of [0, 1, 5]) {
      const { width, height } = file.size(index);
      const whole = file.render(index, width * 2, height * 2);
      const part = { x: 101, y: 57, width: 333, height: 211 };
      const seen = file.renderPart(index, { width: width * 2, height: height * 2 }, part);
      expect([seen.width, seen.height]).toEqual([333, 211]);
      let most = 0;
      for (let y = 0; y < part.height; y++) for (let x = 0; x < part.width; x++) most = Math.max(most, Math.abs(seen.data[(y * part.width + x) * 4]! - whole.data[((y + part.y) * whole.width + x + part.x) * 4]!));
      expect(most).toBeLessThanOrEqual(2);
    }
    file.close();
  });
  it('tell where photos lie, for dark pages', async () => {
    const file = open(await guide());
    expect(file.photos(0)).toEqual([]);
    const [photo, ...more] = file.photos(1);
    expect(more).toEqual([]);
    expect(photo!.left).toBeCloseTo(64 / 595, 2);
    expect(photo!.top).toBeCloseTo((842 - 340) / 842, 2);
    expect(photo!.right).toBeCloseTo(304 / 595, 2);
    expect(photo!.bottom).toBeCloseTo((842 - 180) / 842, 2);
    file.close();
  });
});

describe('dark pages', () => {
  const dark = (r: number, g: number, b: number) => {
    const data = new Uint8ClampedArray([r, g, b, 255]);
    darken({ width: 1, height: 1, data }, []);
    return [...data];
  };
  it('turn white paper dark and black words light, without the glare of full black and white', () => {
    const [paper, ink] = [dark(255, 255, 255), dark(0, 0, 0)];
    for (const v of paper.slice(0, 3)) expect(v).toBeLessThan(45);
    for (const v of ink.slice(0, 3)) expect(v).toBeGreaterThan(215);
    expect(paper[3]).toBe(255);
  });
  it('keep colours what they are', () => {
    const [r, g, b] = dark(200, 30, 30);
    expect(r).toBeGreaterThan(g! + 80);
    expect(Math.abs(g! - b!)).toBeLessThan(20);
    const [r2, , b2] = dark(20, 40, 160);
    expect(b2).toBeGreaterThan(r2! + 80);
  });
  it('leave photos alone', async () => {
    const file = open(await guide());
    const { width, height } = file.size(1);
    const [plain, night] = [file.render(1, width, height), file.render(1, width, height)];
    darken(night, file.photos(1));
    const at = (picture: typeof plain, x: number, y: number) => [...picture.data.slice((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 3)];
    expect(at(night, 180, 842 - 260)).toEqual(at(plain, 180, 842 - 260));
    expect(at(night, 20, 20)).not.toEqual(at(plain, 20, 20));
    expect(at(night, 400, 842 - 260)[0]).toBeLessThan(70);
    file.close();
  });
  it('are ready quickly even when they are large', () => {
    const [width, height] = [1200, 1697];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < data.length; i += 44) data[i] = 90;
    const best = (work: () => void) => Math.min(...[1, 2, 3].map(() => {
      const start = performance.now();
      work();
      return performance.now() - start;
    }));
    // Told in walks over the same dots, because other programs can keep the computer busy meanwhile.
    let sum = 0;
    const walk = best(() => { for (let i = 0; i < data.length; i++) sum += data[i]!; });
    const took = best(() => darken({ width, height, data }, []));
    expect(sum).toBeGreaterThan(0);
    expect(took / walk).toBeLessThan(6);
  });
});
