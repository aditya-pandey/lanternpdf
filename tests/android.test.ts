import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { androidHost } from '../src/host/android.ts';

type Reply = (what: string, about: Record<string, unknown>) => unknown;

/** The other side of the bridge, as `Files.java` behaves. */
function phone(reply: Reply = () => null) {
  const asked: [string, Record<string, unknown>][] = [];
  const written: Record<string, number[][]> = {};
  let full = Infinity;
  const shell = {
    camera: () => true,
    tint: vi.fn(),
    ask(nth: number, what: string, about: string) {
      asked.push([what, JSON.parse(about)]);
      queueMicrotask(() => {
        try {
          window.lanternPdf!.answer(nth, true, reply(what, JSON.parse(about)));
        } catch (error) {
          window.lanternPdf!.answer(nth, false, (error as Error).message);
        }
      });
    },
    write(draft: string, piece: string) {
      const bytes = [...Buffer.from(piece, 'base64')];
      if ((full -= bytes.length) < 0) return 'There is not enough room on this phone.';
      (written[draft] ??= []).push(bytes);
      return '';
    },
  };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { LanternPdf: shell }));
  // Every WebView has this one, and Node has not.
  vi.stubGlobal('FileReader', class {
    result = '';
    onload = () => {};
    readAsDataURL = async (piece: Blob) => ((this.result = `data:;base64,${Buffer.from(await piece.arrayBuffer()).toString('base64')}`), this.onload());
  });
  return { asked, written, shell, holds: (bytes: number) => (full = bytes), named: (what: string) => asked.filter(([name]) => name === what).map(([, about]) => about) };
}
const blob = (size: number, seed = 7) => new Blob([Uint8Array.from({ length: size }, (_, i) => (i * seed) & 255)]);
const NOTHING = { files: [], news: '' };
const start = async () => {
  const [files, handle] = [vi.fn(), vi.fn(() => false)];
  await androidHost.listen(files, () => {});
  androidHost.onBack!(handle);
  return { files, handle };
};

beforeEach(() => void vi.unstubAllGlobals());

describe('files on their way out', () => {
  /** Android lends the page a place for every finished file, and gives it an address once it is whole. */
  const lending = (more: Reply = () => null) => {
    let [drafts, whole] = [0, 0];
    return phone((what, about) => (what === 'take' ? NOTHING : what === 'lend' ? `d${++drafts}` : what === 'finish' ? `content://lent/${++whole}` : more(what, about)));
  };

  it('are handed over whole, in pieces and in order, before anybody asks where they shall go', async () => {
    const { asked, written } = lending((what) => (what === 'save' ? 'Saved Bill (1).pdf.' : null));
    await start();
    const file = blob(2_500_001);
    expect(await androidHost.save('Bill.pdf', file)).toBe('Saved Bill (1).pdf.');
    expect(asked.slice(1)).toEqual([['lend', { name: 'Bill.pdf' }], ['finish', { draft: 'd1', size: 2_500_001 }], ['save', { files: ['content://lent/1'] }]]);
    expect(written.d1!.length).toBeGreaterThan(2);
    // One call may never hold more than a small piece, because WebView keeps it several times.
    expect(Math.max(...written.d1!.map((piece) => piece.length))).toBeLessThanOrEqual(1_000_000);
    expect(Buffer.compare(Buffer.from(written.d1!.flat()), Buffer.from(await file.arrayBuffer()))).toBe(0);
  });

  it('are not saved when the person changes their mind', async () => {
    lending();
    await start();
    expect(await androidHost.save('Bill.pdf', blob(10))).toBeNull();
    expect(await androidHost.saveAll([{ name: 'a.pdf', file: blob(10) }, { name: 'b.pdf', file: blob(10) }])).toBeNull();
  });

  it('leave nothing behind when the phone is full, and say why', async () => {
    const { holds, named } = lending();
    await start();
    holds(4_000_000);
    const files = ['a.pdf', 'b.pdf'].map((name) => ({ name, file: blob(3_000_000) }));
    await expect(androidHost.saveAll(files)).rejects.toThrow('There is not enough room on this phone.');
    expect(named('drop')).toEqual([{ draft: 'd2' }, { files: ['content://lent/1'] }]);
    expect(named('save')).toEqual([]);
  });

  it('go together when there are several, to a folder or to another app', async () => {
    const { named, written } = lending((what) => (what === 'save' ? 'Saved 2 files in Taxes.' : null));
    await start();
    const files = [{ name: 'a.pdf', file: blob(5) }, { name: 'b.pdf', file: blob(0) }];
    expect(await androidHost.saveAll(files)).toBe('Saved 2 files in Taxes.');
    await androidHost.share!(files);
    expect(named('save')).toEqual([{ files: ['content://lent/1', 'content://lent/2'] }]);
    expect(named('share')).toEqual([{ files: ['content://lent/3', 'content://lent/4'] }]);
    expect(Object.keys(written)).toEqual(['d1', 'd3']);
  });
});

describe('files on their way in', () => {
  const one = { id: '4', name: 'Bill.pdf', opened: true, scan: false };

  it('are asked for at the start and whenever Android says that some came', async () => {
    let next = { files: [one], news: '' };
    phone(() => next);
    const { files } = await start();
    expect(files).toHaveBeenCalledTimes(1);
    expect(files.mock.calls[0]![0]).toMatchObject([{ name: 'Bill.pdf' }]);
    expect(files.mock.calls[0]![1]).toBe(true);
    next = { files: [], news: '' };
    window.lanternPdf!.arrived();
    await vi.waitFor(() => expect(files).toHaveBeenCalledTimes(1));
    next = { files: [{ ...one, name: 'Photo.jpg', opened: false, scan: true }], news: '' };
    window.lanternPdf!.arrived();
    await vi.waitFor(() => expect(files).toHaveBeenCalledTimes(2));
    expect(files.mock.calls[1]![0]).toMatchObject([{ name: 'Photo.jpg', scan: true }]);
    expect(files.mock.calls[1]![1]).toBe(false);
  });

  it('are read under their number, and a file that is gone is said to be gone', async () => {
    phone(() => ({ files: [one], news: '' }));
    const { files } = await start();
    const fetched = vi.fn(async (_: string) => new Response('%PDF-'));
    vi.stubGlobal('fetch', fetched);
    const [file] = files.mock.calls[0]![0];
    expect(await (await file.read()).text()).toBe('%PDF-');
    expect(fetched.mock.calls[0]![0]).toBe('/given/4');
    fetched.mockImplementation(async () => new Response('', { status: 410 }));
    await expect(file.read()).rejects.toThrow('The app it came from did not hand it over.');
  });

  it('are said to have found no room when that is what went wrong', async () => {
    phone(() => ({ files: [one], news: '' }));
    const { files } = await start();
    vi.stubGlobal('fetch', async () => new Response('', { status: 507 }));
    await expect(files.mock.calls[0]![0][0].read()).rejects.toThrow('There is not enough room on this phone.');
  });

  it('stay in Android until the page has stored them, when they are photos of a paper, and not longer', async () => {
    const { named } = phone((what) => (what === 'take' ? NOTHING : what === 'camera' ? [{ ...one, name: 'Photo.jpg', opened: false, scan: true }] : null));
    await start();
    vi.stubGlobal('fetch', async () => new Response('light'));
    const [photo] = await androidHost.photograph('any');
    expect(await (await photo!.read()).text()).toBe('light');
    expect(named('done')).toEqual([]);
    photo!.done!();
    photo!.done!();
    expect(named('done')).toEqual([{ id: '4' }]);
  });

  it('come from the camera or from the photos on the phone', async () => {
    const { asked } = phone((what) => (what === 'take' ? { files: [], news: '' } : [{ ...one, name: 'Photo.jpg' }]));
    await start();
    expect(await androidHost.photograph('any')).toMatchObject([{ name: 'Photo.jpg' }]);
    await androidHost.photograph('files');
    await androidHost.pick();
    expect(asked.slice(1)).toEqual([['camera', {}], ['pick', { photos: true }], ['pick', { photos: false }]]);
  });
});

it('tells Android which file is open in the reader, because nothing else keeps it', async () => {
  const { named } = phone((what) => (what === 'take' ? { files: [{ id: '4', name: 'Bill.pdf', opened: true, scan: false }], news: '' } : null));
  const { files } = await start();
  androidHost.reading!(files.mock.calls[0]![0][0]);
  androidHost.reading!(null);
  expect(named('reading')).toEqual([{ id: '4' }, { id: null }]);
});

it('passes on what Android has to say once the app is back', async () => {
  phone(() => ({ files: [], news: 'Lantern PDF was closed before it could save.' }));
  const said = vi.fn();
  androidHost.onNews!(said);
  await start();
  expect(said).toHaveBeenCalledWith('Lantern PDF was closed before it could save.');
});

it('lets the page close what lies on top when somebody goes back', async () => {
  phone(() => ({ files: [], news: '' }));
  const { handle } = await start();
  expect(window.lanternPdf!.back()).toBe(false);
  handle.mockReturnValue(true);
  expect(window.lanternPdf!.back()).toBe(true);
});

it('keeps the same rules against the network as the web app and the Mac app', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const [java, vite, mac, rust] = ['src-android/java/app/lanternpdf/Site.java', 'vite.config.ts', 'src-tauri/tauri.conf.json', 'src-tauri/src/main.rs'].map(read) as [string, string, string, string];
  const page = /PAGE_POLICY = "([^"]+)"/.exec(java)![1]!;
  const web = [.../const POLICY =\s+((?:"[^"]+"[\s+]*)+);/.exec(vite)![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join('');
  expect(page).toBe(`${web}; frame-ancestors 'none'`);
  expect(page).toBe(JSON.parse(mac).app.security.csp.replace(' ipc: http://ipc.localhost', ''));
  expect(/WORKER_POLICY = "([^"]+)"/.exec(java)![1]).toBe(/WORKER_CSP: &str =\s+"([^"]+)"/.exec(rust)![1]);
});

it('asks Android for no permission, and keeps what is on the table on this phone', () => {
  const manifest = readFileSync(new URL('../src-android/AndroidManifest.xml', import.meta.url), 'utf8');
  expect(manifest).not.toContain('uses-permission');
  expect(manifest).toContain('android:allowBackup="false"');
  expect(manifest).toContain('MetricsOptOut" android:value="true"');
});

it('says who opens PDFs, and hears when the person is back from choosing', async () => {
  const { asked } = phone((what) => (what === 'take' ? NOTHING : what === 'opener' ? false : null));
  await start();
  expect(await androidHost.opener!.isOurs()).toBe(false);
  expect(await androidHost.opener!.make()).toBeNull();
  expect(asked.map(([what]) => what)).toEqual(['take', 'opener', 'make opener']);
  const back = vi.fn();
  window.addEventListener('focus', back);
  window.lanternPdf!.resumed();
  expect(back).toHaveBeenCalledOnce();
});
