import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Need } from '../src/engine/draft.ts';
import { called, lender, standIns, type Free } from '../src/ui/lender.ts';

const need = (name: string, more: Partial<Need> = {}): Need => ({ name, letters: 'Q', family: 'Helvetica', bold: false, italic: false, widths: {}, ...more });
/** From the space to the tilde, and what else is named. */
const free = (family: string, style: Free['style'] = 'Regular', widths = {}, ...more: number[]): Free => ({ family, style, url: `/fonts/${family}-${style}.ttf`, widths, spans: [32, 126, ...more] });
const twinOf = (one: Need, all: Free[]) => standIns(one, all)[0] ?? null;
const ALL = [free('Arimo', 'Regular', { a: 0.556, i: 0.222 }), free('Arimo', 'Bold'), free('Carlito', 'Regular', { a: 0.479, i: 0.229 }), free('Tinos', 'Regular', {}, 0x20b9, 0x20b9), free('Tinos', 'BoldItalic'), free('Gelasio'), free('Cousine'), free('Caladea')];
const bytes = (n: number) => new Uint8Array([n]);
afterEach(() => vi.unstubAllGlobals());

describe('the free font that stands in', () => {
  it('is the twin by name, in the right style', () => {
    for (const [name, family] of [['ArialMT', 'Arimo'], ['ABCDEF+Helvetica', 'Arimo'], ['TimesNewRomanPSMT', 'Tinos'], ['Georgia', 'Gelasio'], ['CourierNew', 'Cousine'], ['Cambria', 'Caladea'], ['Calibri', 'Carlito']] as const)
      expect(twinOf(need(name), ALL)).toMatchObject({ font: { family, style: 'Regular' }, exact: true });
    expect(twinOf(need('Arial-BoldMT', { bold: true }), ALL)!.font.style).toBe('Bold');
    expect(twinOf(need('TimesNewRomanPS-BoldItalicMT', { bold: true, italic: true }), ALL)!.font.style).toBe('BoldItalic');
    expect(twinOf(need('Fraunces-ExtraBold', { family: 'Times' }), ALL)!.font.style).toBe('Regular');
  });
  it('is else the one with the most similar letters of its kind', () => {
    expect(twinOf(need('Lato', { widths: { a: 0.48, i: 0.23 } }), ALL)).toMatchObject({ font: { family: 'Carlito' }, exact: false });
    expect(twinOf(need('Inter', { widths: { a: 0.56, i: 0.22 } }), ALL)!.font.family).toBe('Arimo');
    // A narrow one is no twin of the usual one.
    expect(twinOf(need('ArialNarrow'), ALL)!.exact).toBe(false);
    expect(twinOf(need('Garamond', { family: 'Times' }), ALL)!.font.family).toBe('Tinos');
  });
  it('is nothing when there are none', () => {
    expect(twinOf(need('Arial'), [])).toBeNull();
  });
});

it('names a font as people do', () => {
  expect(['Arial-BoldMT', 'ABCDEF+TimesNewRomanPS-BoldItalicMT', 'TimesNewRomanPSMT', 'Futura-Medium', 'Georgia'].map(called)).toEqual(['Arial Bold', 'Times New Roman Bold Italic', 'Times New Roman', 'Futura Medium', 'Georgia']);
});

describe('who lends a font', () => {
  it('is this device first, and each font is asked for once', async () => {
    const find = vi.fn(async () => bytes(1));
    const lend = vi.fn(async () => {});
    const from = lender({ fonts: { open: async () => true, ask: async () => true, find } }, lend, async () => ALL);
    expect(await from.find([need('Futura')])).toBe(true);
    expect(lend).toHaveBeenCalledWith([{ name: 'Futura', bytes: bytes(1) }]);
    expect(await from.find([need('Futura')])).toBe(false);
    expect(find).toHaveBeenCalledTimes(1);
    expect(lend).toHaveBeenCalledTimes(1);
  });
  it('is a free one where this device has none, and it says so', async () => {
    vi.stubGlobal('fetch', async () => new Response(bytes(2)));
    const lend = vi.fn(async () => {});
    const from = lender({}, lend, async () => ALL);
    expect(await from.find([need('ArialMT')])).toBe(true);
    expect(lend).toHaveBeenCalledWith([{ name: 'ArialMT', bytes: bytes(2) }]);
    expect(from.close([])).toEqual({ text: 'Some letters come from Arimo, which looks like Arial.' });
  });
  it('offers the fonts of this computer, and then takes the real one', async () => {
    vi.stubGlobal('fetch', async () => new Response(bytes(2)));
    let allowed = false;
    const lend = vi.fn(async () => {});
    const from = lender({ fonts: { open: async () => allowed, ask: async () => (allowed = true), find: async () => bytes(3) } }, lend, async () => ALL);
    await from.find([need('ArialMT')]);
    const offer = from.close([])!.ask!;
    expect(offer.label).toBe('Use the fonts on this computer');
    expect(await offer.run()).toBe(true);
    // The free one stays behind it, for letters that the real one lacks.
    expect(lend).toHaveBeenLastCalledWith([{ name: 'ArialMT', bytes: bytes(3) }, { name: 'ArialMT', bytes: bytes(2) }]);
    expect(from.close([])!.ask).toBeUndefined();
  });
  it('offers them too when no free font came along', async () => {
    let allowed = false;
    const lend = vi.fn(async () => {});
    const from = lender({ fonts: { open: async () => allowed, ask: async () => (allowed = true), find: async () => bytes(3) } }, lend, async () => []);
    const needs = [need('Futura-Medium')];
    expect(await from.find(needs)).toBe(false);
    expect(await from.close(needs)!.ask!.run()).toBe(true);
    expect(lend).toHaveBeenLastCalledWith([{ name: 'Futura-Medium', bytes: bytes(3) }]);
  });
  it('brings a second free font for a letter that the first one lacks, behind it', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => (asked.push(url), new Response(bytes(url.includes('Caladea') ? 4 : 5))));
    const lend = vi.fn(async () => {});
    const from = lender({}, lend, async () => ALL);
    const cambria = (letters: string) => need('Cambria', { letters, family: 'Times' });
    expect(await from.find([cambria('Q')])).toBe(true);
    expect(from.close([])!.text).toBe('Some letters come from Caladea, which looks like Cambria.');
    expect(await from.find([cambria('\u20b9')])).toBe(true);
    expect(lend).toHaveBeenLastCalledWith([{ name: 'Cambria', bytes: bytes(4) }, { name: 'Cambria', bytes: bytes(5) }]);
    expect(asked).toEqual(['/fonts/Caladea-Regular.ttf', '/fonts/Tinos-Regular.ttf']);
    expect(from.close([])!.text).toBe('Some letters come from Tinos, the closest font here to Cambria.');
    // What no font has is not looked for.
    expect(await from.find([cambria('\u5de5')])).toBe(false);
    expect(asked).toHaveLength(2);
    expect(from.missed.size).toBe(0);
  });
  it('brings one for a letter that the very font of this device lacks', async () => {
    vi.stubGlobal('fetch', async () => new Response(bytes(5)));
    const lend = vi.fn(async () => {});
    const from = lender({ fonts: { open: async () => true, ask: async () => true, find: async () => bytes(3) } }, lend, async () => ALL);
    const georgia = need('Georgia', { letters: '\u20b9', family: 'Times' });
    expect(await from.find([georgia])).toBe(true);
    expect(lend).toHaveBeenLastCalledWith([{ name: 'Georgia', bytes: bytes(3) }]);
    // It is asked for again only when the real one does not have it.
    expect(await from.find([georgia])).toBe(true);
    expect(lend).toHaveBeenLastCalledWith([{ name: 'Georgia', bytes: bytes(3) }, { name: 'Georgia', bytes: bytes(5) }]);
  });
  it('lends regular and bold apart where both have one name', async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response(bytes(url.includes('Bold') ? 7 : 6)));
    const lend = vi.fn(async () => {});
    const from = lender({}, lend, async () => ALL);
    const inter = (bold: boolean) => need('InterVariable', { bold, widths: { a: 0.556 } });
    expect(await from.find([inter(false)])).toBe(true);
    expect(await from.find([inter(true)])).toBe(true);
    expect(lend).toHaveBeenLastCalledWith([{ name: 'InterVariable', bytes: bytes(6) }, { name: 'InterVariable', bytes: bytes(7) }]);
    expect(await from.find([inter(true), inter(false)])).toBe(false);
  });
  it('names the font that lends to the line that is open', async () => {
    vi.stubGlobal('fetch', async () => new Response(bytes(2)));
    const from = lender({}, async () => {}, async () => ALL);
    await from.find([need('ArialMT')]);
    await from.find([need('Cambria', { family: 'Times' })]);
    expect(from.close([], 'ArialMT')!.text).toBe('Some letters come from Arimo, which looks like Arial.');
    expect(from.close([], 'Cambria')!.text).toBe('Some letters come from Caladea, which looks like Cambria.');
  });
  it('fetches a font once more when the service worker takes over, so that it is kept', async () => {
    const asked: string[] = [];
    let takes = () => {};
    vi.stubGlobal('fetch', async (url: string) => (asked.push(url), new Response(bytes(2))));
    vi.stubGlobal('navigator', { serviceWorker: { controller: null, addEventListener: (_: string, heard: () => void) => (takes = heard) } });
    const from = lender({}, async () => {}, async () => ALL);
    await from.find([need('ArialMT')]);
    expect(asked).toHaveLength(1);
    takes();
    expect(asked).toEqual(['/fonts/Arimo-Regular.ttf', '/fonts/Arimo-Regular.ttf']);
  });
  it('tries again when a font could not be loaded, and remembers which letters it was about', async () => {
    let there = false;
    vi.stubGlobal('fetch', async () => { if (!there) throw new TypeError('offline'); return new Response(bytes(2)); });
    const from = lender({}, async () => {}, async () => ALL);
    expect(await from.find([need('ArialMT')])).toBe(false);
    expect([...from.missed]).toEqual(['Q']);
    expect(await from.find([])).toBe(false);
    expect([...from.missed]).toEqual(['Q']);
    there = true;
    expect(await from.find([need('ArialMT')])).toBe(true);
    expect(from.missed.size).toBe(0);
  });
  it('brings no other font only for the room between letters', async () => {
    const from = lender({}, async () => {}, async () => ALL);
    expect(await from.find([need('ArialMT', { letters: '' })])).toBe(false);
  });
});
