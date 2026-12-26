import { beforeAll, describe, expect, it } from 'vitest';
import { jpegSegment, tinyJpeg } from '../fixtures/hostile.ts';
import { disguisedLayers, halves, oddFields, oneFont, photoIn, sameWords } from '../fixtures/telling.ts';
import { bytesSource, type Pdfium } from '../src/engine/pdfium.ts';
import { inspect } from '../src/engine/scrub.ts';
import { exported, findSecret, loadEngine } from './tools.ts';

let engine: Pdfium;
beforeAll(async () => void (engine = await loadEngine()));
const SECRET = 'HUSHWORD';

describe('a font that two pages share', () => {
  const listed = async (bytes: Uint8Array) => [...((await inspect(bytes)).letters.get('Telling') ?? [])].join('');
  it.each([
    ['spells the covered name in its numbering', '', 'Priya Raman', 'Many Papers in my archive are Rare', 'as they come', true],
    ['spells it again with every letter in sight before', 'Many Papers in my archive are Rare ', 'Priya Raman', 'more papers', 'as they come', false],
    ['has the letters in alphabetical order', '', 'Priya Raman', 'Many Papers in my archive are Rare', 'by alphabet', false],
    ['has them in that order, and the covered name happens to rise', '', 'Abel', 'Abel may bleed', 'by alphabet', false],
    ['has digits that only the covered number uses', 'Account ', '7391', 'Account and more', 'by alphabet', true],
    ['has quotes that only the covered words use', 'Account ', '"count"', 'Account and more', 'by alphabet', false],
  ] as const)('and %s', async (_, before, covered, open, numbered, picture) => {
    const { bytes, problems, pictures } = await exported(engine, oneFont(before, covered, open, numbered), { blackOut: true });
    expect({ problems, pictures }).toEqual({ problems: [], pictures: picture ? [1] : [] });
    if (picture) expect(await listed(bytes)).toBe('');
    // Nothing covered, nothing to give away.
    expect((await exported(engine, oneFont(before, covered, open, numbered))).pictures).toEqual([]);
  });
});

it.each(Object.keys(halves))('half a sheet does not carry the other half along %s', async (name) => {
  const original = halves[name]!(SECRET);
  expect(await findSecret(engine, original, SECRET)).not.toEqual([]);
  const { bytes, problems, pictures } = await exported(engine, original, { blackOut: true });
  expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
  expect({ problems, pictures }).toEqual({ problems: [], pictures: [1] });
});

it('pages that only place their own things with the same words stay pages', async () => {
  const { bytes, problems, pictures, text } = await exported(engine, sameWords(SECRET), { blackOut: true });
  expect({ problems, pictures, text }).toEqual({ problems: [], pictures: [], text: 'KEEP this page' });
  expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
});

it.each(Object.keys(disguisedLayers))('a hidden layer is found behind %s', async (name) => {
  const { bytes, problems, pictures } = await exported(engine, disguisedLayers[name]!(SECRET));
  expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
  expect({ problems, pictures }).toEqual({ problems: [], pictures: [1] });
});

it.each(Object.keys(oddFields))('a form can be exported with %s', async (name) => {
  const [build, picture] = oddFields[name]!;
  const { problems, pictures, text, difference } = await exported(engine, build());
  expect({ problems, pictures }).toEqual({ problems: [], pictures: picture ? [1] : [] });
  expect(difference).toBeLessThan(40);
  if (!picture) expect(text).toMatch(/KEEP this page\s+Anna/);
});

describe('camera data goes, however the photo is packed', () => {
  const photo = tinyJpeg(jpegSegment(0xe1, Buffer.from(`Exif\0\0${SECRET}`)));
  const latin = (text: string) => new Uint8Array(Buffer.from(text, 'latin1'));
  const asText = (bytes: Uint8Array) => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 4) {
      const part = bytes.subarray(i, i + 4);
      let n = [0, 1, 2, 3].reduce((sum, k) => sum * 256 + (part[k] ?? 0), 0);
      const five = Array.from({ length: 5 }, () => { const c = n % 85; n = Math.floor(n / 85); return String.fromCharCode(c + 33); }).reverse().join('');
      out += part.length === 4 && five === '!!!!!' ? 'z' : five.slice(0, part.length + 1);
    }
    return latin(`${out}~>`);
  };
  /** A JPEG 2000 file without a real picture, to see which of its parts are kept. */
  const part = (kind: string, data: Uint8Array) => { const head = Buffer.alloc(8); head.writeUInt32BE(8 + data.length); head.write(kind, 4, 'latin1'); return Buffer.concat([head, data]); };

  it.each([
    ['as text', '[/ASCII85Decode /DCTDecode]', asText(photo)],
    ['as digits', '[/ASCIIHexDecode /DCTDecode]', latin(`${Buffer.from(photo).toString('hex')}>`)],
    ['under a short name', '/DCT', photo],
  ])('%s', async (_, filter, data) => {
    const { bytes, problems } = await exported(engine, photoIn(filter, data));
    expect(problems).toEqual([]);
    expect(await findSecret(engine, bytes, SECRET)).toEqual([]);
    const kept = await exported(engine, photoIn(filter, data), { scrub: false });
    expect((await inspect(kept.bytes)).privateKeys).toContain('camera data');
  });

  it('as JPEG 2000', async () => {
    const { cleanJpx } = await import('../src/engine/jpeg.ts');
    const code = Buffer.from([0xff, 0x4f, 0xff, 0x51, 0, 4, 1, 2, 0xff, 0x64, 0, 4 + SECRET.length, 0, 1, ...Buffer.from(SECRET), 0xff, 0x90, 9, 9, 9]);
    const plain = Buffer.from([0xff, 0x4f, 0xff, 0x51, 0, 4, 1, 2, 0xff, 0x90, 9, 9, 9]);
    const [start, header] = [part('jP  ', latin('\r\n\x87\n')), part('jp2h', latin('header'))];
    const full = new Uint8Array(Buffer.concat([start, header, part('xml ', latin(SECRET)), part('uuid', latin(SECRET)), part('jp2c', code)]));
    expect(Buffer.from(cleanJpx(full))).toEqual(Buffer.concat([start, header, part('jp2c', plain)]));
    expect(Buffer.from(cleanJpx(new Uint8Array(code)))).toEqual(plain);
    const clean = new Uint8Array(Buffer.concat([start, header, part('jp2c', plain)]));
    expect(cleanJpx(clean)).toBe(clean);
    expect(() => cleanJpx(clean.subarray(0, clean.length - 9))).toThrow();
  });
});

it('a file without a list of its fields shows them on the table too', async () => {
  const file = engine.open(bytesSource(oddFields['fields the file has no list of']![0]()));
  const { data, width } = file.render(1, 400, 500);
  let dark = 0;
  for (let y = 180; y < 200; y++) for (let x = 40; x < 240; x++) if (data[(y * width + x) * 4]! < 128) dark++;
  file.close();
  expect(dark).toBeGreaterThan(20);
});
