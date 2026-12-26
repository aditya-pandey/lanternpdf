import { expect, it } from 'vitest';
import jpegJs from 'jpeg-js';
import { jpegSegment, tinyJpeg } from '../fixtures/hostile.ts';
import { cleanJpeg, jpegOrientation, jpegSize, uprightBy, withoutTurn } from '../src/engine/jpeg.ts';

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const exif = (little: boolean, orientation: number) => {
  const v = new DataView(new ArrayBuffer(26));
  v.setUint16(0, little ? 0x4949 : 0x4d4d);
  v.setUint16(2, 42, little);
  v.setUint32(4, 8, little);
  v.setUint16(8, 1, little);
  v.setUint16(10, 0x0112, little);
  v.setUint16(12, 3, little);
  v.setUint32(14, 1, little);
  v.setUint16(18, orientation, little);
  return jpegSegment(0xe1, Uint8Array.from([...ascii('Exif\0\0'), ...new Uint8Array(v.buffer)]));
};

it('reads size and sideways photos in both byte orders', () => {
  expect(jpegSize(tinyJpeg(new Uint8Array()))).toEqual({ width: 8, height: 8 });
  expect(jpegOrientation(tinyJpeg(new Uint8Array()))).toBe(1);
  expect(jpegOrientation(tinyJpeg(exif(true, 6)))).toBe(6);
  expect(jpegOrientation(tinyJpeg(exif(false, 8)))).toBe(8);
  expect(jpegOrientation(tinyJpeg(exif(false, 99)))).toBe(1);
});

it('drops private segments and trailing files, keeps colour information and the exact picture', () => {
  const profile = jpegSegment(0xe2, ascii('ICC_PROFILE\0\x01\x01data'));
  const jfif = jpegSegment(0xe0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
  const clean = tinyJpeg(Uint8Array.from([...jfif, ...profile]));
  const dirty = Uint8Array.from([
    ...tinyJpeg(Uint8Array.from([...jfif, ...exif(true, 6), ...profile, ...jpegSegment(0xe2, ascii('MPF\0secret')), ...jpegSegment(0xfe, ascii('secret'))])),
    ...ascii('a whole video, say'),
  ]);
  expect(cleanJpeg(dirty)).toEqual(clean);
  expect(cleanJpeg(clean)).toBe(clean);
  expect(jpegJs.decode(clean).data.length).toBe(8 * 8 * 4);
});

it('refuses a photo it cannot read through', () => {
  expect(() => cleanJpeg(ascii('not a photo'))).toThrow();
  expect(() => cleanJpeg(tinyJpeg(exif(true, 6)).slice(0, 60))).toThrow();
});

it('knows how to stand a photo upright for all eight ways a camera can store it', () => {
  // Where the first stored dot and the end of the first stored row belong, by the EXIF standard. The photo is stored 40 wide and 30 high.
  const [w, h] = [40, 30];
  const places: Record<number, [number[], number[]]> = {
    1: [[0, 0], [w, 0]], 2: [[w, 0], [0, 0]], 3: [[w, h], [0, h]], 4: [[0, h], [w, h]],
    5: [[0, 0], [0, w]], 6: [[h, 0], [h, w]], 7: [[h, w], [h, 0]], 8: [[0, w], [0, 0]],
  };
  for (const [way, [first, rowEnd]] of Object.entries(places)) {
    const { size, matrix: [a, b, , , e, f] } = uprightBy(Number(way), { width: w, height: h });
    expect([size.width, size.height], way).toEqual(Number(way) > 4 ? [h, w] : [w, h]);
    expect([[e, f], [a * w + e, b * w + f]], way).toEqual([first, rowEnd]);
    const [, , c, d] = uprightBy(Number(way), { width: w, height: h }).matrix;
    const corner = [a * w + c * h + e, b * w + d * h + f];
    expect(corner.every((n, i) => n === 0 || n === [size.width, size.height][i]), way).toBe(true);
  }
});

it('can say of a sideways photo that it stands upright, so that no browser turns it as well', () => {
  for (const little of [true, false]) {
    const lying = tinyJpeg(exif(little, 6));
    const before = lying.slice();
    const told = withoutTurn(lying);
    expect(jpegOrientation(told)).toBe(1);
    expect(told.length).toBe(lying.length);
    expect(told.filter((byte, i) => byte !== lying[i]).length).toBe(1);
    expect(lying).toEqual(before);
  }
  const plain = tinyJpeg(new Uint8Array());
  expect(withoutTurn(plain)).toBe(plain);
});
