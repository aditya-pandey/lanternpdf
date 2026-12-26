import { PDFDocument, PDFHexString, PDFName, type PDFDict, type PDFRawStream, type PDFRef } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { asJpeg, flat, jpegKeys, pagesWith, paper } from '../fixtures/scans.ts';
import { Album, isOrdinary, type Packed } from '../src/engine/album.ts';
import { changesBetween } from '../src/engine/changes.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { worstPatch } from '../src/export/look.ts';
import { worstShade } from '../src/export/verify.ts';
import { loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));

const [W, H] = [300, 200];
const source = paper(W, H);
const three = Uint8Array.from(source.data.filter((_, i) => i % 4 < 3));
const greys = Uint8Array.from({ length: W * H }, (_, i) => Math.round((source.data[i * 4]! + source.data[i * 4 + 1]! + source.data[i * 4 + 2]!) / 3));
const invert = (data: Uint8Array) => data.map((v) => 255 - v);
const inks = Uint8Array.from({ length: W * H * 4 }, (_, i) => (i % 4 === 3 ? 0 : 255 - three[(i >> 2) * 3 + (i % 4)]!));
const wide = Uint8Array.from({ length: three.length * 2 }, (_, i) => three[i >> 1]!);
const nibbles = Uint8Array.from({ length: (W / 2) * H }, (_, i) => (Math.round(greys[i * 2]! / 17) << 4) | Math.round(greys[i * 2 + 1]! / 17));
const rgb = { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' };
const grey = { ...rgb, ColorSpace: 'DeviceGray' };
const add = (pdf: PDFDocument, dict: object, data: Uint8Array | string) => pdf.context.register(pdf.context.stream(data, dict as never));
const mask = (pdf: PDFDocument, extra: object = {}) => add(pdf, { ...grey, Width: 30, Height: 20, ...extra }, flat(Uint8Array.from({ length: 600 }, (_, i) => (i % 30) * 8)));
const tint = { FunctionType: 2, Domain: [0, 1], C0: [1, 1, 1], C1: [0.1, 0.2, 0.7], N: 1 };

/** Every way to hold a picture that can be packed again. */
const ordinary: Record<string, (pdf: PDFDocument) => PDFRef> = {
  'a colour JPEG': (pdf) => add(pdf, jpegKeys(source), asJpeg(source)),
  'colours without loss': (pdf) => add(pdf, rgb, flat(three)),
  'colours turned round by Decode': (pdf) => add(pdf, { ...rgb, Decode: [1, 0, 1, 0, 1, 0] }, flat(invert(three))),
  '16 bits for each colour': (pdf) => add(pdf, { ...rgb, BitsPerComponent: 16 }, flat(wide)),
  greys: (pdf) => add(pdf, grey, flat(greys)),
  '16 greys': (pdf) => add(pdf, { ...grey, BitsPerComponent: 4 }, flat(nibbles)),
  'four inks': (pdf) => add(pdf, { ...rgb, ColorSpace: 'DeviceCMYK' }, flat(inks)),
  'a single ink': (pdf) => add(pdf, { ...rgb, ColorSpace: ['Separation', 'Blue', 'DeviceRGB', tint] }, flat(invert(greys))),
  'a palette': (pdf) => add(pdf, { ...rgb, ColorSpace: ['Indexed', 'DeviceRGB', 255, PDFHexString.of(Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0').repeat(3)).join(''))] }, flat(greys)),
  'colours with a calibration of their own': (pdf) => add(pdf, { ...rgb, ColorSpace: pdf.context.register(pdf.context.obj(['CalRGB', { WhitePoint: [0.9505, 1, 1.089], Gamma: [2.2, 2.2, 2.2], Matrix: [0.4124, 0.2126, 0.0193, 0.3576, 0.7152, 0.1192, 0.1805, 0.0722, 0.9505] }])) }, flat(three)),
  'a mask that hides nothing': (pdf) => add(pdf, { ...rgb, SMask: add(pdf, { ...grey, Width: 30, Height: 20 }, flat(new Uint8Array(600).fill(255))) }, flat(three)),
};
/** Pictures that only work dot for dot. */
const special: Record<string, (pdf: PDFDocument) => PDFRef> = {
  'a picture with a soft edge': (pdf) => add(pdf, { ...rgb, SMask: mask(pdf) }, flat(three)),
  'a picture with a mask nobody can read': (pdf) => add(pdf, { ...rgb, SMask: add(pdf, { ...grey, Width: 30, Height: 20 }, new Uint8Array(600).fill(255)) }, flat(three)),
  'a picture with a mask that has too few rows': (pdf) => add(pdf, { ...rgb, SMask: add(pdf, { ...grey, Width: 30, Height: 20 }, flat(new Uint8Array(500).fill(255))) }, flat(three)),
  'a picture with a stencil as its mask': (pdf) => add(pdf, { ...rgb, Mask: add(pdf, { ...rgb, ColorSpace: undefined, ImageMask: true, BitsPerComponent: 1, Width: 16, Height: 2 }, flat(Uint8Array.from([0xf0, 0x0f, 0xff, 0]))) }, flat(three)),
  'a stencil': (pdf) => add(pdf, { ...grey, ColorSpace: undefined, ImageMask: true, BitsPerComponent: 1 }, flat(Uint8Array.from({ length: Math.ceil(W / 8) * H }, (_, i) => (i * 7919) % 256))),
  'a colour that means nothing': (pdf) => add(pdf, { ...rgb, Mask: [240, 255, 240, 255, 220, 240] }, flat(three)),
  'a JPEG of another size than the file says': (pdf) => add(pdf, { ...jpegKeys(source), Height: H - 20 }, asJpeg(source)),
  'a mask that was mixed into the colours': (pdf) => add(pdf, { ...rgb, SMask: mask(pdf, { Matte: [1, 1, 1] }) }, flat(three)),
};
const PLACE = '216 0 0 144 30 40 cm';
const onPage = (Im: (pdf: PDFDocument) => PDFRef, draw = `0.8 0.9 0.7 rg 0 0 300 250 re f q ${PLACE} /Im Do Q`) => pagesWith((pdf) => [{ size: [300, 250], draw, pictures: { Im: Im(pdf) } }]);

/** Packs every picture without loss, at a size of its own, so that nothing but the way it is held changes. */
async function swapAll(bytes: Uint8Array, width?: number): Promise<{ bytes: Uint8Array; album: Album }> {
  const album = await Album.open(engine, bytes);
  const swaps = new Map(
    album.prints.map((print) => {
      const pixels = album.draw(print, width ? { width, height: Math.round((width * print.pixels.height) / print.pixels.width) } : print.pixels)!;
      return [print, { pixels, bits: 8, grey: false, jpeg: false, data: flat(Uint8Array.from(pixels.data.filter((_, i) => i % 4 < 3)), 1) } satisfies Packed];
    }),
  );
  return { bytes: await album.save(swaps), album };
}
function apart(a: Uint8Array, b: Uint8Array): [number, number] {
  const [one, two] = [a, b].map((bytes) => {
    const file = engine.open(bytesSource(bytes));
    const seen = file.render(0, 600, 500);
    file.close();
    return seen;
  }) as [ReturnType<typeof paper>, ReturnType<typeof paper>];
  return [worstPatch(one, two), worstShade(one, two)];
}

describe('a picture can be packed again and looks the same when it holds', () => {
  it.each(Object.keys(ordinary))('%s', async (name) => {
    const before = await onPage(ordinary[name]!);
    const { bytes, album } = await swapAll(before);
    expect(album.prints).toHaveLength(1);
    expect(album.prints[0]!.pixels).toEqual({ width: W, height: H });
    expect(album.prints[0]!.dots).toBeCloseTo(100, 1);
    const [patch, shade] = apart(before, bytes);
    expect(patch).toBeLessThan(2);
    expect(shade).toBeLessThan(1);
    expect(await changesBetween(before, bytes)).toEqual({ others: 0, pictures: [[expect.any(Uint8Array), expect.any(Uint8Array)]] });
    album.close();
  });
  it.each(Object.keys(special))('is left alone when it is %s', async (name) => {
    const album = await Album.open(engine, await onPage(special[name]!));
    expect(album.prints).toEqual([]);
    album.close();
  });
});

describe('the dots of a picture are counted', () => {
  const dots = async (draw: string, more: (pdf: PDFDocument) => Record<string, PDFRef> = () => ({}), also: { UserUnit?: number } = {}) => {
    const album = await Album.open(
      engine,
      await pagesWith((pdf) => [{ size: [300, 250], draw, pictures: { Im: ordinary.greys!(pdf), ...more(pdf) }, also: (node) => Object.entries(also).forEach(([k, v]) => node.set(PDFName.of(k), pdf.context.obj(v))) }]),
    );
    const found = album.prints.map((p) => Math.round(p.dots));
    album.close();
    return found;
  };
  it('where it is drawn largest', async () => expect(await dots(`q ${PLACE} /Im Do Q q 21.6 0 0 14.4 0 0 cm /Im Do Q`)).toEqual([100]));
  it('when it lies on its side or at a slant', async () => {
    expect(await dots('q 0 216 -144 0 200 20 cm /Im Do Q')).toEqual([100]);
    expect(await dots('q 129.6 172.8 -115.2 86.4 130 0 cm /Im Do Q')).toEqual([100]);
  });
  it('along the side that is stretched most', async () => expect(await dots('q 216 0 0 288 0 0 cm /Im Do Q')).toEqual([50]));
  it('on a page with larger units', async () => expect(await dots(`q ${PLACE} /Im Do Q`, undefined, { UserUnit: 2 })).toEqual([50]));
  it('through forms that make it smaller', async () => {
    const form = (pdf: PDFDocument) => ({ Fm: add(pdf, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 999, 999], Matrix: [0.5, 0, 0, 0.5, 0, 0], Resources: { XObject: { In: ordinary['a colour JPEG']!(pdf) } } }, `q ${PLACE} /In Do Q`) });
    expect(await dots('q 0.5 0 0 0.5 0 0 cm /Fm Do Q', form)).toEqual([400]);
  });
});

describe('a picture stays as it is', () => {
  const left = async (fill: Parameters<typeof pagesWith>[0]) => {
    const album = await Album.open(engine, await pagesWith(fill));
    const many = album.prints.length;
    album.close();
    return many;
  };
  const size = [300, 250] as [number, number];
  it('when a pattern uses it too, at a size nobody looked at', async () => {
    const fill = (pattern: boolean) => (pdf: PDFDocument) => {
      const Im = ordinary.greys!(pdf);
      const P = add(pdf, { Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 300, 200], XStep: 300, YStep: 200, Resources: { XObject: { Im } } }, 'q 300 0 0 200 0 0 cm /Im Do Q');
      return [{ size, draw: 'q 30 0 0 20 0 0 cm /Im Do Q', pictures: { Im }, also: (node: PDFDict) => pattern && (node.get(PDFName.of('Resources')) as PDFDict).set(PDFName.of('Pattern'), pdf.context.obj({ P })) }];
    };
    expect(await left(fill(false))).toBe(1);
    expect(await left(fill(true))).toBe(0);
  });
  it('when a note uses it too', async () => {
    const fill = (pdf: PDFDocument) => {
      const Im = ordinary.greys!(pdf);
      const N = add(pdf, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 200], Resources: { XObject: { Im } } }, 'q 300 0 0 200 0 0 cm /Im Do Q');
      const note = pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Stamp', F: 4, Rect: [0, 0, 300, 200], AP: { N } }));
      return [{ size, draw: 'q 30 0 0 20 0 0 cm /Im Do Q', pictures: { Im }, also: (node: PDFDict) => node.set(PDFName.of('Annots'), pdf.context.obj([note])) }];
    };
    expect(await left(fill)).toBe(0);
  });
  it('when the same bytes mean something else in another one', async () => {
    const bytes = flat(greys);
    const palette = ['Indexed', 'DeviceRGB', 255, PDFHexString.of('00ff80'.repeat(256))];
    const fill = (other: object) => (pdf: PDFDocument) => [{ size, draw: 'q 30 0 0 20 0 0 cm /A Do Q q 30 0 0 20 50 0 cm /B Do Q', pictures: { A: add(pdf, grey, bytes), B: add(pdf, { ...grey, ...other }, bytes) } }];
    expect(await left(fill({}))).toBe(2);
    expect(await left(fill({ ColorSpace: palette }))).toBe(0);
  });
  it('when the page says for itself what plain colours mean', async () => {
    const fill = (name: string) => (pdf: PDFDocument) => [{ size, draw: `q ${PLACE} /Im Do Q`, pictures: { Im: ordinary.greys!(pdf) }, also: (node: PDFDict) => (node.get(PDFName.of('Resources')) as PDFDict).set(PDFName.of('ColorSpace'), pdf.context.obj({ [name]: ['CalGray', { WhitePoint: [0.95, 1, 1.09], Gamma: 1.8 }] })) }];
    expect(await left(fill('Plain'))).toBe(1);
    for (const name of ['DefaultGray', 'DefaultRGB', 'DefaultCMYK']) expect(await left(fill(name))).toBe(0);
  });
  it('when it is a JPEG 2000 that may hold how see-through it is', () => {
    const kept = async (colours: number, more: object = {}) => {
      const pdf = await PDFDocument.create({ updateMetadata: false });
      return isOrdinary(pdf.context.stream(new Uint8Array([0xff, 0x4f, 0xff, 0x51, 0, 47, ...new Array<number>(34).fill(1), 0, colours]), { ...rgb, Filter: 'JPXDecode', ...more } as never) as PDFRawStream);
    };
    return expect(Promise.all([kept(3), kept(1), kept(4), kept(2), kept(3, { SMaskInData: 1 }), kept(1, { ImageMask: true })])).resolves.toEqual([true, true, false, false, false, false]);
  });
  it('when memory runs out while it is unpacked', async () => {
    const album = await Album.open(engine, await onPage((pdf) => add(pdf, { ...jpegKeys({ width: 1200, height: 1200 }) }, asJpeg({ width: 1200, height: 1200, data: new Uint8ClampedArray(1200 * 1200 * 4) }))));
    // PDFium hands out a black picture then, or stops.
    expect(album.draw(album.prints[0]!, { width: 100, height: 100 })).toBeNull();
    const inside = album as unknown as { file: { eachShown(): void } };
    const { file } = inside;
    inside.file = { eachShown: () => { throw new WebAssembly.RuntimeError('unreachable'); } };
    expect(album.draw(album.prints[0]!, { width: 100, height: 100 })).toBeNull();
    inside.file = { eachShown: () => { throw new Error('something else'); } };
    expect(() => album.draw(album.prints[0]!, { width: 100, height: 100 })).toThrow('something else');
    inside.file = file;
    album.close();
  });
  it('when it is tiny', async () => expect(await left((pdf) => [{ size, draw: `q ${PLACE} /Im Do Q`, pictures: { Im: add(pdf, { ...rgb, Width: 10, Height: 10 }, three.slice(0, 300)) } }])).toBe(0));
});

it('two pictures with the same number of bytes are told apart', async () => {
  const [light, dark] = [new Uint8Array(W * H).fill(200), new Uint8Array(W * H).fill(90)];
  const raw = { ...grey, Filter: undefined };
  const album = await Album.open(engine, await pagesWith((pdf) => [{ size: [300, 250], draw: 'q 30 0 0 20 0 0 cm /A Do Q q 60 0 0 40 50 0 cm /B Do Q', pictures: { A: add(pdf, raw, light), B: add(pdf, raw, dark) } }]));
  expect(album.prints.map((print) => [Math.round(print.dots), album.draw(print, { width: 1, height: 1 })!.data[0]])).toEqual([[720, 200], [360, 90]]);
  album.close();
});

it('copes with a very long list, such as a line drawn by hand', async () => {
  const album = await Album.open(engine, await pagesWith((pdf) => {
    const note = pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Ink', Rect: [0, 0, 9, 9], InkList: [Array.from({ length: 200_000 }, (_, i) => i % 9)] }));
    return [{ size: [300, 250], draw: `q ${PLACE} /Im Do Q`, pictures: { Im: ordinary.greys!(pdf) }, also: (node: PDFDict) => node.set(PDFName.of('Annots'), pdf.context.obj([note])) }];
  }));
  expect(album.prints).toHaveLength(1);
  const saved = await album.save(new Map());
  expect(await changesBetween(saved, saved)).toEqual({ others: 0, pictures: [] });
  album.close();
});

describe('saving twice from one album', () => {
  it('brings back what the first time left out', async () => {
    const before = await onPage(ordinary['colours with a calibration of their own']!);
    const { bytes, album } = await swapAll(before, 150);
    const again = await album.save(new Map());
    const calibrated = async (file: Uint8Array) => (await PDFDocument.load(file, { updateMetadata: false })).context.enumerateIndirectObjects().some(([, object]) => String(object).includes('WhitePoint'));
    expect([await calibrated(before), await calibrated(bytes), await calibrated(again)]).toEqual([true, false, true]);
    album.close();
    expect(await changesBetween(before, again)).toEqual({ others: 0, pictures: [] });
    expect(apart(before, again)).toEqual([0, 0]);
  });
});
