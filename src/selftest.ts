/**
 * Packaged-app check. Built only when VITE_SELFTEST is set, so it is not in anything people install.
 * Opens, draws and rebuilds real files in workers, then reports.
 */
import { mount, unmount } from 'svelte';
import { forget } from './core/session.ts';
import PagesWorker from './engine/pages.worker.ts?worker';
import type { PagesWorker as Pages } from './engine/pages.worker.ts';
import { connect } from './engine/rpc.ts';
import type { Arrived } from './host/bridge.ts';
import App from './ui/App.svelte';

type Line = { check: string; ok: boolean; note: string };

type Io = {
  inputs: Arrived[];
  probe: string;
  write(name: string, file: Blob): Promise<void>;
  /** Puts the window out of sight just before the export, if this run asks for it. */
  hide?(): Promise<boolean>;
};

export async function selftest(all: Io): Promise<Line[]> {
  // Papers are for the scanner, and the rest is for everything else.
  const paper = (file: Arrived) => /^Paper /.test(file.name);
  const io: Io = { ...all, inputs: all.inputs.filter((file) => !paper(file)) };
  const lines: Line[] = [];
  const run = async (check: string, work: () => Promise<string>) => {
    const began = performance.now();
    (window as { selftestNote?: (text: string) => void }).selftestNote?.(check);
    try {
      lines.push({ check, ok: true, note: `${await work()} (${Math.round(performance.now() - began)} ms)` });
    } catch (error) {
      lines.push({ check, ok: false, note: String(error) });
    }
  };
  const must = (value: unknown, message: string) => {
    if (!value) throw new Error(message);
  };

  const { remote } = connect<Pages>(new PagesWorker());
  for (const [i, input] of io.inputs.entries()) {
    const id = String(i);
    await run(`open and draw ${input.name}`, async () => {
      const { pdf, pages } = await remote.open(id, await input.read(), !/\.pdf$/i.test(input.name));
      const { width, height } = pages[0]!;
      const picture = await remote.render(id, 0, 200, Math.round((200 * height) / width));
      const canvas = document.createElement('canvas');
      canvas.width = picture.width;
      canvas.height = picture.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      must(data.some((v, n) => n % 4 !== 3 && v < 200), 'the page came out blank');
      await io.write(`copy-${i}.pdf`, pdf);
      return `${pages.length} pages, ${pdf.size} bytes`;
    });
  }
  await run('the words of a page can be changed', async () => {
    const one = await io.inputs[0]!.read();
    await remote.write('0', one);
    const { lines } = await remote.shape('0', 0, []);
    const line = lines[0]!;
    must(line, 'no line was found');
    const change = { page: 0, at: line.at, old: line.text, text: `${line.text} and more` };
    const { told, lines: now } = await remote.shape('0', 0, [change]);
    must(told[0]!.ok && now.some((l) => l.text === change.text), `it was not made: ${JSON.stringify(told)}`);
    const { pdf } = await remote.edited('0', [change], []);
    return `"${line.text}" became "${change.text}", ${pdf.size} bytes`;
  });
  await run('what repeats on the pages can be taken off', async () => {
    await remote.write('0', await io.inputs[0]!.read());
    const found = await remote.watermarks('0');
    const one = found.find(({ kind }) => kind === 'drawing');
    must(one, `it was not found: ${JSON.stringify(found.map(({ kind, text }) => [kind, text]))}`);
    const pages = await remote.clean('0', one!.bits);
    must(pages.length === one!.pages.length && pages.length > 1, `it came off ${pages.length} of ${one!.pages.length} pages`);
    return `a drawing came off ${pages.length} pages`;
  });
  await run('IndexedDB keeps a file', async () => {
    const open = indexedDB.open('selftest', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('f');
    const db = await new Promise<IDBDatabase>((yes, no) => {
      open.onsuccess = () => yes(open.result);
      open.onerror = () => no(open.error);
    });
    const finished = (r: IDBRequest) =>
      new Promise<unknown>((yes, no) => {
        r.onsuccess = () => yes(r.result);
        r.onerror = () => no(r.error);
      });
    await finished(db.transaction('f', 'readwrite').objectStore('f').put(new Blob(['kept']), 'k'));
    const back = (await finished(db.transaction('f').objectStore('f').get('k'))) as Blob;
    must((await back.text()) === 'kept', 'came back different');
    db.close();
    indexedDB.deleteDatabase('selftest');
    return 'same bytes back';
  });
  await run('page cannot reach the network', async () => {
    const result = await fetch(io.probe, { mode: 'no-cors' }).then(() => 'reached', () => 'blocked');
    must(result === 'blocked', 'the page reached the probe');
    return result;
  });
  await run('worker cannot reach the network', async () => {
    const result = await remote.probe(io.probe);
    must(result === 'blocked', `the worker ${result} the probe`);
    return result;
  });
  await run('the real interface: one PDF from outside is read', () => reading(io));
  await run('the real interface: words are changed on the page', () => writing(io));
  // The hidden-window check hands over none, and `proof-mac.mjs` counts the scanned pages.
  if (all.inputs.some(paper)) await run('the real interface: photos of paper are laid flat', () => scanning({ ...all, inputs: all.inputs.filter(paper) }));
  await run('the real interface: open, lift, place, cut, export', () => drive(io));
  return lines;
}

async function until<T>(what: string, look: () => T | null | undefined | false): Promise<T> {
  (window as { selftestNote?: (text: string) => void }).selftestNote?.(`waiting for ${what};`);
  for (let i = 0; i < 200; i++) {
    const found = look();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited 10 seconds for ${what}. On screen: ${document.body.innerText.slice(0, 300)}`);
}
const button = (name: RegExp, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => name.test(b.getAttribute('aria-label') ?? b.textContent ?? ''));
const press = async (name: RegExp, within?: ParentNode) => (await until(`button ${name}`, () => button(name, within))).click();
const order = () => [...document.querySelectorAll('.cell .label, .cut')].map((e) => (e.matches('.cut') ? '/' : e.textContent!.replace(/\s/g, ''))).join(' ');

/** Hands over one PDF the way a double click in Finder does. */
async function reading(io: Io): Promise<string> {
  await forget();
  const app = mount(App, {
    target: document.getElementById('app')!,
    props: { host: { kind: 'web', camera: false, photograph: async () => [], listen: async (take) => take([io.inputs[0]!], true), pick: async () => [], save: async () => '', saveAll: async () => '' } },
  });
  const began = performance.now();
  const canvas = await until('the first page', () => document.querySelector<HTMLCanvasElement>('.reader .leaf.drawn canvas'));
  const took = Math.round(performance.now() - began);
  const word = await until('its words', () => /[a-z]{4,}/i.exec(document.querySelector('.reader [data-at]')?.textContent ?? '')?.[0]);
  await press(/^Search$/, document.querySelector('.reader')!);
  const field = await until('the search field', () => document.querySelector<HTMLInputElement>('.find input'));
  field.value = word;
  field.dispatchEvent(new InputEvent('input', { bubbles: true }));
  await until('a match', () => /^1 of \d+$/.test(document.querySelector('.find .result')?.textContent ?? ''));
  const now = await until('the mark', () => document.querySelector('.reader .now'));
  /** The share of dark dots of the picture under a box on the screen. */
  const ink = (box: DOMRect) => {
    const all = canvas.getBoundingClientRect();
    const more = canvas.width / all.width;
    const { data } = canvas.getContext('2d')!.getImageData((box.x - all.x) * more, (box.y - all.y) * more, Math.max(1, box.width * more), Math.max(1, box.height * more));
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! + data[i + 1]! + data[i + 2]! < 300) dark++;
    return dark / (data.length / 4);
  };
  const inside = ink(now.getBoundingClientRect());
  if (inside < 0.05) throw new Error(`the mark for "${word}" does not lie on its letters: ${inside}`);
  const corner = () => { const all = canvas.getBoundingClientRect(); return ink(new DOMRect(all.x + 4, all.y + 4, 20, 20)); };
  const dark = async () => (button(/^Dark/) || (await press(/^More$/)), await press(/^Dark/));
  await dark();
  await until('dark paper', () => corner() > 0.99);
  await dark();
  await until('white paper', () => corner() === 0);
  if (order()) throw new Error('reading put pages on the table');
  await press(/^Arrange$/, document.querySelector('.reader')!);
  const pages = await until('the table', () => !document.querySelector('.reader') && order());
  await press(/^Clear all pages$/);
  await press(/^Clear all pages$/);
  await until('an empty table', () => button(/^Choose files$/));
  await unmount(app);
  return `first page after ${took} ms, found "${word}", ${Math.round(inside * 100)}% ink under the mark, then ${pages}`;
}

/** Changes a line the way a person does, with letters from a font of this computer, and saves the file. */
async function writing(io: Io): Promise<string> {
  await forget();
  let saved: Blob | undefined;
  const fonts = __NATIVE__ ? (await import('./host/tauri.ts')).tauriHost.fonts : undefined;
  if (fonts && ((await fonts.find('Georgia-Bold'))!.length < 10_000 || (await fonts.find('No Such Font')))) throw new Error('the fonts of this computer are not found by name');
  const app = mount(App, {
    target: document.getElementById('app')!,
    props: { host: { kind: 'web', camera: false, ...(fonts && { fonts }), photograph: async () => [], listen: async (take) => take([io.inputs[0]!], true), pick: async () => [], save: async (name, file) => ((saved = file), `Saved ${name}.`), saveAll: async () => '' } },
  });
  const canvas = await until('the first page', () => document.querySelector<HTMLCanvasElement>('.reader .leaf.drawn canvas'));
  if (button(/^Edit text$/)) await press(/^Edit text$/);
  else (await press(/^More$/), await press(/^Edit text$/));
  const line = await until('a line', () => document.querySelector<HTMLElement>('button.line:not(.stuck)'));
  const box = line.getBoundingClientRect();
  const old = line.getAttribute('aria-label')!.replace('Change: ', '');
  const at = { bubbles: true, cancelable: true, clientX: box.right - 2, clientY: box.y + box.height / 2, button: 0, detail: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' };
  const under = document.elementFromPoint(at.clientX, at.clientY)!;
  under.dispatchEvent(new PointerEvent('pointerdown', at));
  under.dispatchEvent(new MouseEvent('mousedown', at));
  window.dispatchEvent(new MouseEvent('mouseup', at));
  under.dispatchEvent(new MouseEvent('click', at));
  const field = await until('the cursor', () => document.querySelector('.line.open') && document.querySelector<HTMLInputElement>('.field'));
  field.focus();
  const times: number[] = [];
  let now = old;
  for (const letter of ' Quay') {
    const wide = document.querySelector('.line.open')!.getBoundingClientRect().width;
    const began = performance.now();
    document.execCommand('insertText', false, letter);
    now += letter;
    // A space at the end of a line paints nothing yet.
    await until(`the letter ${letter}`, () => (letter === ' ' ? field.value === now : document.querySelector('.line.open')!.getBoundingClientRect().width > wide));
    times.push(Math.round(performance.now() - began));
  }
  await press(/^Done$/);
  await until('the picture', () => canvas.isConnected);
  field.blur();
  await press(/^Download$/);
  await until('the finished file', () => saved);
  await io.write('edited.pdf', saved!);
  for (const key of Object.keys(localStorage)) if (key.startsWith('lantern-pdf-edits/')) localStorage.removeItem(key);
  await unmount(app);
  return `"${old}" became "${now}", each letter after ${times.join(', ')} ms`;
}

/** Takes every photo through the scanner, in another look each, and exports what became of them. */
async function scanning(io: Io): Promise<string> {
  await forget();
  const saved: string[] = [];
  const app = mount(App, {
    target: document.getElementById('app')!,
    props: {
      host: {
        kind: 'web', camera: false, listen: async () => {}, pick: async () => [], photograph: async () => io.inputs, saveAll: async () => '',
        save: async (name, file) => (await io.write('scan.pdf', file), saved.push(name), `Saved ${name}.`),
      },
    },
  });
  await press(/^Scan paper$/);
  const notes: string[] = [];
  for (const [i, { name }] of io.inputs.entries()) {
    const began = performance.now();
    await until(`the paper in ${name}`, () => {
      // Mounted for the second time, the app also says that it is already open.
      const problem = [...document.querySelectorAll('.problems p')].find((p) => p.textContent!.includes(name));
      if (problem) throw new Error(problem.textContent!);
      return !document.querySelector('.home') && new RegExp(`Photo ${i + 1} of|^$`).test(document.querySelector('.scan header p')?.textContent?.trim() ?? '-') && button(/^Straighten$/);
    });
    const found = Math.round(performance.now() - began);
    if (/not clear/.test(document.querySelector('.scan footer')!.textContent!)) throw new Error(`the paper in ${name} was not found`);
    await press(/^Straighten$/);
    const flat = () => !document.querySelector('.scan .busy') && document.querySelector<HTMLCanvasElement>('.scan canvas.page');
    await until('the flat page', flat);
    const drawn = Math.round(performance.now() - began) - found;
    if (i % 2) {
      document.querySelector<HTMLInputElement>('.scan input[aria-label="Black and white"]')!.click();
      await new Promise((r) => setTimeout(r, 50));
      await until('the page in black and white', flat);
    }
    notes.push(`${name}: found after ${found} ms, flat after ${drawn} ms`);
    if (i < io.inputs.length - 1) await press(/^Next photo$/);
  }
  await press(/^Done$/);
  const want = io.inputs.map((_, i) => `A${i + 1}`).join(' ');
  await until(`the scans ${want}`, () => !document.querySelector('.scan') && order() === want);
  await press(/^Export PDF$/);
  await until('the export', () => saved.length || (button(/^Save$/)?.click(), false));
  await press(/^Clear all pages$/);
  await press(/^Clear all pages$/);
  await until('an empty table', () => button(/^Choose files$/));
  await unmount(app);
  return notes.join(', ');
}

/** Presses the same buttons a person would, with files handed over instead of picked. */
async function drive(io: Io): Promise<string> {

  await forget();
  const saved: string[] = [];
  const app = mount(App, {
    target: document.getElementById('app')!,
    props: {
      host: {
        kind: 'web',
        camera: false,
        listen: async () => {},
        pick: async () => io.inputs,
        photograph: async () => [],
        save: async (name, file) => (await io.write(`ui-${name}`, file), saved.push(name), `Saved ${name}.`),
        saveAll: async (files) => {
          for (const { name, file } of files) await io.write(`ui-${name}`, file), saved.push(name);
          return 'Saved to a folder.';
        },
      },
    },
  });
  await press(/^Choose files$/);
  const before = await until('every page drawn', () => {
    const pictures = [...document.querySelectorAll('.cell canvas')];
    return pictures.length > 1 && pictures.every((c) => c.classList.contains('drawn')) && order();
  });
  const names = before.split(' ');
  (document.querySelector('[data-page]') as HTMLElement).click();
  await press(/^Place at the end$/);
  const moved = [...names.slice(1), names[0]].join(' ');
  await until(`the order ${moved}`, () => order() === moved);
  await press(new RegExp(`^Gap before page ${names.length}:`));
  await press(/^Cut here$/);
  await until('a cut', () => order().includes('/'));
  const hidden = await io.hide?.();
  if (hidden) await until('the window to be out of sight', () => document.visibilityState === 'hidden');
  const began = performance.now();
  await press(/^Export 2 PDFs$/);
  await until('the export', () => saved.length === 2 || (button(/^Save$/)?.click(), false));
  const took = `${hidden ? 'out of sight' : 'in view'} in ${Math.round(performance.now() - began)} ms`;
  const font = getComputedStyle(document.body).fontFamily.split(',')[0];
  const loaded = document.fonts.check(`16px ${font}`);
  await press(/^Clear all pages$/);
  await press(/^Clear all pages$/);
  await until('an empty table', () => button(/^Choose files$/));
  await unmount(app);
  return `${before} became ${moved.replace(/ (\S+)$/, ' / $1')}, exported ${took}, saved ${saved.join(' and ')}, font ${loaded ? 'loaded' : 'MISSING'}`;
}
