// Opens and drops files the way macOS does, into the finished Mac app: node scripts/proof-open.mjs [another.app]
// Build the app first. Works on a copy with a name and a storage of its own, in a window nobody sees, and clears it away.
// Leaves pictures of the real window in fixtures/out.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { long } from '../fixtures/long.mjs';
import { offer, stamped } from '../fixtures/to-edit.mjs';

const id = 'app.lanternpdf.opentest';
const out = resolve('fixtures/out/open');
const app = resolve(process.argv[2] ?? 'src-tauri/target/release/bundle/macos/Lantern PDF.app');
const copy = `${out}/Lantern PDF Test.app`;
const talk = `${out}/talk`;
const samples = resolve('fixtures/out/samples');
const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const sh = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clear = () => {
  try { sh(lsregister, '-u', copy); } catch {}
  for (const f of [out, `${homedir()}/Library/WebKit/${id}`, `${homedir()}/Library/Caches/${id}`]) rmSync(f, { recursive: true, force: true });
};

clear();
mkdirSync(talk, { recursive: true });
if (!existsSync(`${samples}/Lease agreement.pdf`)) sh('node', 'fixtures/samples.mjs');
sh('clang', '-dynamiclib', '-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', '-o', `${out}/helper.dylib`, 'scripts/proof-open.m');
sh('ditto', app, copy);
sh('plutil', '-replace', 'CFBundleIdentifier', '-string', id, `${copy}/Contents/Info.plist`);
// Without the hardened runtime, because the finished app rightly refuses to load the helper.
sh('codesign', '--force', '--sign', '-', copy);

let asked = 0;
let pid = 0;
async function ask(what) {
  const n = ++asked;
  writeFileSync(`${talk}/${n}.tmp`, JSON.stringify(what));
  renameSync(`${talk}/${n}.tmp`, `${talk}/${n}.json`);
  for (let i = 0; i < 400; i++) {
    if (existsSync(`${talk}/${n}.out`)) {
      const { value } = JSON.parse(readFileSync(`${talk}/${n}.out`, 'utf8'));
      if (typeof value === 'string' && value.startsWith('ERROR')) throw new Error(value);
      return value;
    }
    await wait(25);
  }
  throw new Error(`the app did not answer ${JSON.stringify(what)}`);
}
const js = (code) => ask({ do: 'js', code });
const order = () => js(`return [...document.querySelectorAll('.cell .label, .cut')].map((e) => e.matches('.cut') ? '/' : e.textContent.replace(/\\s/g, '')).join(' ')`);
const sources = () => js(`return [...document.querySelectorAll('.sources .name')].map((e) => e.textContent)`);
const problems = () => js(`return [...document.querySelectorAll('.problems p')].map((e) => e.textContent)`);
/** Only what a person could press: the table under the reader has some of the same buttons. */
const press = (name) => js(`const b = [...document.querySelectorAll('button')].find((b) => !b.closest('[inert]') && (b.getAttribute('aria-label') ?? b.textContent).trim() === ${JSON.stringify(name)}); b.click(); return b.textContent`);
async function until(what, look, right) {
  let last;
  for (let i = 0; i < 100; i++) {
    last = await look();
    if (right(last)) return last;
    await wait(100);
  }
  assert.fail(`waited for ${what}, got ${JSON.stringify(last)}; problems: ${JSON.stringify(await problems())}`);
}
const has = (n) => until(`${n} files`, sources, (all) => all.length === n);
/** How many files there should be by now. Steps may fail without dragging the next ones along. */
const more = async (n, work) => { const before = (await sources()).length; await work(); return has(before + n); };
/** Through Launch Services, exactly like "Open with" in Finder. */
const open = (files, first = false) => sh('open', '-g', ...(first ? ['-n', '--env', `DYLD_INSERT_LIBRARIES=${out}/helper.dylib`, '--env', `LP_DIR=${talk}`] : []), '-a', copy, ...files);
async function start(files) {
  asked = 0;
  rmSync(talk, { recursive: true, force: true });
  mkdirSync(talk);
  open(files, true);
  await until('the page', () => js(`return !!document.querySelector('.home, .view, .reader')`), Boolean);
  pid = Number(sh('pgrep', '-f', `${copy}/Contents/MacOS/lantern-pdf`).trim());
}
async function quit() {
  await ask({ do: 'quit' });
  for (let i = 0; i < 100; i++) { try { process.kill(pid, 0); } catch { pid = 0; return; } await wait(50); }
  assert.fail('the app did not quit');
}
/** A single PDF is read. Resolves once its first page is drawn, with its name. */
const reads = (name) => until(`${name} to be read`, () => js(`return document.querySelector('.reader .drawn') ? document.querySelector('.reader').getAttribute('aria-label') : null`), (now) => now === name);
const close = async () => { await press('Close'); await until('the reader to go', () => js(`return !document.querySelector('.reader')`), Boolean); };
/** Whether a page is whole in view. */
const inSight = (label) => js(`const v = document.querySelector('.view').getBoundingClientRect(); const c = [...document.querySelectorAll('[data-page]')].find((e) => e.textContent.replace(/\\s/g, '') === '${label}'); if (!c) return false; const b = c.getBoundingClientRect(); return b.top >= v.top - 1 && b.bottom <= v.bottom + 1`);

let failed = false;
const step = async (name, work) => {
  try { console.log('ok  ', name, '|', (await work()) ?? ''); } catch (error) { failed = true; console.log('FAIL', name, '|', error.message.split('\n').slice(0, 6).join(' ')); }
};
const odd = `${out}/Zürich #2 100% (final)?.PDF`;
const strange = `${out}/notes.txt`;
const broken = `${out}/broken.pdf`;
const folder = `${out}/Receipts`;
mkdirSync(folder);
mkdirSync(`${out}/saved`);
copyFileSync(`${samples}/Site plans.pdf`, odd);
writeFileSync(strange, 'words');
writeFileSync(broken, 'not a pdf at all');
const file = (name) => `${samples}/${name}`;

try {
  await step('the app is sealed, under its own name', () => {
    sh('codesign', '--verify', '--deep', '--strict', app);
    assert.equal(sh('plutil', '-extract', 'CFBundleIdentifier', 'raw', `${app}/Contents/Info.plist`).trim(), 'app.lanternpdf.desktop');
  });

  await step('macOS offers the app for PDF, JPEG and PNG, and what opens them on a double click stays what it was', () => {
    if (/^(\/private)?\/tmp\//.test(app)) return 'not checked: macOS never offers an app from a temporary folder';
    writeFileSync(`${out}/who.swift`, `import AppKit; import UniformTypeIdentifiers
      let ws = NSWorkspace.shared
      for t in [UTType.pdf, .jpeg, .png] { print(ws.urlsForApplications(toOpen: t).contains { $0.path == CommandLine.arguments[1] }, ws.urlForApplication(toOpen: t)?.path ?? "none") }`);
    const who = () => sh('swift', `${out}/who.swift`, app).trim().split('\n').map((l) => [l.startsWith('true '), l.slice(l.indexOf(' ') + 1)]);
    const before = who();
    // macOS learns of an app when somebody first sees it in Finder. A fresh build has not been seen yet.
    sh(lsregister, app);
    const all = who();
    assert.ok(all.every(([offered]) => offered), JSON.stringify(all));
    assert.deepEqual(all.map(([, path]) => path), before.map(([, path]) => path));
    assert.ok(all.every(([, path]) => path !== app), 'the build itself opens them');
    return `these stay: ${all.map(([, path]) => path.split('/').at(-1)).join(', ')}`;
  });

  await step('Open with starts the app with four files, in order, and names the one it cannot take', async () => {
    await start([file('Lease agreement.pdf'), odd, file('Site photo.jpg'), strange]);
    assert.deepEqual(await has(3), ['Lease agreement.pdf', 'Zürich #2 100% (final)?.PDF', 'Site photo.jpg']);
    assert.deepEqual(await problems(), ['notes.txt: not a PDF, JPEG or PNG.']);
    return order();
  });

  await step('one PDF opened while the app runs is read. The table and the earlier message stay', async () => {
    const before = await sources();
    open([file('Harbour guide.pdf')]);
    await reads('Harbour guide.pdf');
    assert.equal((await problems()).length, 1);
    await ask({ do: 'picture', to: `${out}/../mac-reader.png` });
    await close();
    assert.deepEqual(await sources(), before);
  });

  await step('the reader offers to share, and prints one whole page on each sheet', async () => {
    open([file('Harbour guide.pdf')]);
    await reads('Harbour guide.pdf');
    assert.equal(await js(`return !!document.querySelector('.reader button[aria-label="Share"]')`), true, 'Share');
    await press('More');
    await press('Print');
    const paper = `${out}/printed.pdf`;
    // It is there before it is complete.
    for (let i = 0; i < 200 && !(existsSync(paper) && readFileSync(paper, 'latin1').trimEnd().endsWith('%%EOF')); i++) await wait(100);
    writeFileSync(`${out}/paper.swift`, `import PDFKit
      let d = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
      print(d.pageCount)
      let p = d.page(at: 1)!, size = p.bounds(for: .mediaBox).size
      try! NSBitmapImageRep(data: p.thumbnail(of: size, for: .mediaBox).tiffRepresentation!)!.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))`);
    assert.equal(sh('swift', `${out}/paper.swift`, paper, `${out}/../mac-printed.png`).trim(), '9', 'sheets');
    assert.deepEqual(await js(`return [...document.querySelectorAll('.reader .tip')].map((e) => e.textContent)`), []);
    await close();
    return 'a sheet: fixtures/out/mac-printed.png';
  });

  const words = (path) => {
    writeFileSync(`${out}/words.swift`, `import PDFKit
      print(PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!.string!)`);
    return sh('swift', `${out}/words.swift`, path);
  };
  const saved = async (name) => {
    await press('More');
    await press('Download');
    await until('the finished file', () => existsSync(`${out}/saved/${name}`), Boolean);
    await wait(300);
    return `${out}/saved/${name}`;
  };

  await step('a line is changed in place, with letters its font does not have, and saved', async () => {
    const path = await offer(out);
    const before = readFileSync(path).toString('base64');
    open([path]);
    await reads('Offer in Cambria.pdf');
    if (!(await js(`const b = [...document.querySelectorAll('.reader button')].find((b) => b.getAttribute('aria-label') === 'Edit text'); b?.click(); return !!b`))) { await press('More'); await press('Edit text'); }
    await until('the lines', () => js(`return !!document.querySelector('.line[aria-label*="Price"]')`), Boolean);
    await js(`const r = document.querySelector('.line[aria-label*="Price"]').getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, clientX: r.right - 2, clientY: r.y + r.height / 2, button: 0, detail: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' };
      const under = document.elementFromPoint(at.clientX, at.clientY);
      under.dispatchEvent(new PointerEvent('pointerdown', at)); under.dispatchEvent(new MouseEvent('mousedown', at));
      window.dispatchEvent(new MouseEvent('mouseup', at)); under.dispatchEvent(new MouseEvent('click', at));`);
    await until('the cursor', () => js(`return !!document.querySelector('.line.open') && !!document.querySelector('.field')`), Boolean);
    await js(`const f = document.querySelector('.field'); f.focus(); f.setSelectionRange(f.value.length, f.value.length)`);
    for (const letter of ' \u0159 \u20b9 9') { await js(`document.execCommand('insertText', false, ${JSON.stringify(letter)})`); await wait(60); }
    await until('the new words', () => js(`return document.querySelector('.line.open')?.getAttribute('aria-label') ?? document.querySelector('.field')?.value`), (now) => /4500 \u0159 \u20b9 9/.test(now ?? ''));
    await wait(1200);
    const note = await js(`return [...document.querySelectorAll('.note')].map((n) => n.textContent.trim()).join(' ')`);
    await ask({ do: 'picture', to: `${out}/../mac-edit.png` });
    await press('Done');
    await wait(500);
    const file = await saved('Offer in Cambria edited.pdf');
    assert.match(words(file), /Price 4500 \u0159 \u20b9 9/);
    copyFileSync(file, `${out}/../mac-edited.pdf`);
    assert.equal(readFileSync(path).toString('base64'), before, 'the file itself changed');
    await close();
    return note;
  });

  await step('a watermark comes off every page, and is not in the saved file', async () => {
    const { path, count } = await stamped(out);
    assert.match(words(path), /SAMPLE COPY/);
    open([path]);
    await reads('Lease with watermark.pdf');
    await press('More');
    await press('Remove watermark');
    await until('the watermark', () => js(`return !!document.querySelector('section[aria-label="Watermarks"] li')`), Boolean);
    await press('Remove \u201cSAMPLE COPY\u201d');
    await until('it to go', () => js(`return [...document.querySelectorAll('.note')].map((n) => n.textContent).join(' ')`), (now) => now.includes(`Removed from ${count} pages.`));
    await press('Done');
    const text = words(await saved('Lease with watermark edited.pdf'));
    assert.ok(!text.includes('SAMPLE COPY') && text.length > 200, text.slice(0, 200));
    await close();
    return `${count} pages`;
  });

  await step('a photo opened while the app runs is shown on the table', async () => {
    await more(1, () => open([file('Site photo.jpg')]));
    await until('the new page in view', () => inSight('D1'), Boolean);
    assert.equal((await problems()).length, 1);
  });

  await step('a window in the Dock comes back when a file is opened', async () => {
    await ask({ do: 'window', put: 'away' });
    await until('the window to go', () => ask({ do: 'window' }), (w) => w.away);
    open([file('Site plans.pdf')]);
    await reads('Site plans.pdf');
    await until('the window to come back', () => ask({ do: 'window' }), (w) => !w.away);
    await more(1, () => press('Arrange'));
  });

  await step('a file that came from the internet opens too, and is not changed', async () => {
    const loaded = `${out}/Downloaded.pdf`;
    copyFileSync(file('Site plans.pdf'), loaded);
    sh('xattr', '-w', 'com.apple.quarantine', '0083;00000000;Safari;', loaded);
    const before = [sh('xattr', '-l', loaded), readFileSync(loaded).toString('base64')];
    open([loaded]);
    await reads('Downloaded.pdf');
    await close();
    await more(1, () => ask({ do: 'drag', files: [loaded] }));
    assert.ok(readFileSync(loaded).toString('base64') === before[1], 'the file itself changed');
    const marks = (text) => [...text.matchAll(/^([\w.]+)(\(\d+\))?:/gm)].map((m) => m[1]).join(' ');
    const after = sh('xattr', '-l', loaded);
    const clean = file('Site plans.pdf');
    assert.ok(!sh('xattr', clean).includes('quarantine'), 'opening a file marked it as coming from the internet');
    return `marks before: ${marks(before[0])}; after: ${marks(after)}`;
  });

  await step('the window takes files dragged from Finder, wherever they are dropped', async () => {
    const { types, hit, bar } = await ask({ do: 'window' });
    assert.deepEqual(bar, [], 'the title bar would swallow a file');
    await wait(5000);
    assert.ok(hit, 'something else lies over the page');
    assert.ok(types.some((t) => /file-url|NSFilenames/.test(t)), types.join(', '));
    await more(2, async () => {
      const drag = await ask({ do: 'drag', files: [file('Site plans.pdf'), file('Site photo.jpg')] });
      assert.deepEqual([drag.over, drag.took, drag.operation], ['Drop to add at the end', true, 1]);
    });
    await more(1, () => ask({ do: 'drag', old: [file('Invoice 0419.pdf')] }));
    assert.equal(await js(`return !!document.querySelector('.over')`), false, 'the sign went away');
    assert.deepEqual(await problems(), [], 'an old message goes once something new is dropped');
  });

  await step('a drag that leaves again changes nothing', async () => {
    const before = (await sources()).length;
    const { over } = await ask({ do: 'drag', files: [file('Site plans.pdf')], leave: true });
    assert.equal(over, 'Drop to add at the end');
    await until('the sign to go', () => js(`return !document.querySelector('.over')`), Boolean);
    await wait(300);
    assert.equal((await sources()).length, before);
  });

  await step('folders and things that are not files say what to do', async () => {
    const before = (await sources()).length;
    await ask({ do: 'drag', files: [folder] });
    await until('a message', problems, (p) => /folder/.test(p[0]));
    const { over } = await ask({ do: 'drag', promise: true });
    assert.equal(over, null, 'no sign that it can be dropped');
    const said = await until('a message', problems, (p) => p.length === 2 && /not a file yet/.test(p[1]));
    assert.equal((await sources()).length, before);
    return said.join(' / ');
  });

  await step('a second drop straight after a bad one does not hide what went wrong', async () => {
    await wait(5000);
    await more(2, () => Promise.all([ask({ do: 'drag', files: [broken, file('Lease agreement.pdf')] }), ask({ do: 'drag', files: [file('Site photo.jpg')] })]));
    assert.match((await problems()).join(), /broken\.pdf/);
    return problems();
  });

  /** Dark dots of the real window in a box of the page. Only there does it show whether a tint lets the letters through. */
  const inkIn = async (name, box) => {
    await ask({ do: 'picture', to: `${out}/../${name}.png` });
    if (!existsSync(`${out}/ink`)) {
      writeFileSync(`${out}/ink.swift`, `import AppKit
      let a = CommandLine.arguments, r = NSBitmapImageRep(data: try! Data(contentsOf: URL(fileURLWithPath: a[1])))!
      let v = a[2...].map { Double($0)! }, by = Double(r.pixelsWide) / v[0], bar = Double(r.pixelsHigh) - v[1] * by
      var n = 0
      for y in Int(v[3] * by + bar)..<Int(v[5] * by + bar) { for x in Int(v[2] * by)..<Int(v[4] * by) { let c = r.colorAt(x: x, y: y)!; if c.redComponent + c.greenComponent + c.blueComponent < 1.2 { n += 1 } } }
      print(n)`);
      sh('swiftc', '-o', `${out}/ink`, `${out}/ink.swift`);
    }
    return Number(sh(`${out}/ink`, `${out}/../${name}.png`, ...box.map(String)).trim());
  };
  const boxOf = (code) => js(`const r = (${code}).getBoundingClientRect(); return [innerWidth, innerHeight, r.left + 2, r.top + 1, r.right - 2, r.bottom - 1]`);

  await step('after quitting, a file from the list of recent files shows all of its pages', async () => {
    open([await long(`${out}/Long.pdf`)]);
    await reads('Long.pdf');
    await wait(1500);
    await close();
    await quit();
    await start([]);
    // With pages on the table the app starts there.
    await until('the home screen', () => js(`const b = [...document.querySelectorAll('button')].find((b) => !b.closest('[inert]') && /^Home$/.test((b.getAttribute('aria-label') ?? b.textContent).trim())); if (!document.querySelector('.home')) b?.click(); return !!document.querySelector('.home')`), Boolean);
    await until('the list', () => js(`const b = [...document.querySelectorAll('.recent .file')].find((b) => b.textContent.includes('Long.pdf')); b?.click(); return !!b`), Boolean);
    await reads('Long.pdf');
    await wait(1000);
    const blank = await js(`const scroll = document.querySelector('.reader .scroll'), blank = [];
      for (let n = 0; n < 8; n++) {
        scroll.scrollTop = (scroll.scrollHeight * n) / 8;
        await new Promise((r) => setTimeout(r, 500));
        const c = document.querySelector('[data-leaf="' + n + '"] canvas');
        const d = c?.getContext('2d').getImageData(0, 0, c.width, c.height).data ?? [];
        let ink = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 120) ink++;
        if (ink < 500) blank.push(n + 1);
      }
      scroll.scrollTop = 0;
      return blank`);
    assert.deepEqual(blank, [], 'blank pages');
  });

  await step('chosen words can still be read, while reading and while editing', async () => {
    await wait(800);
    const line = `document.querySelector('[data-leaf="0"] [data-at]:nth-of-type(3)')`;
    const box = await boxOf(line);
    const plain = await inkIn('mac-plain', box);
    await js(`const l = ${line}, r = l.getBoundingClientRect();
      const at = (x) => ({ bubbles: true, cancelable: true, clientX: x, clientY: r.y + r.height / 2, button: 0, buttons: 1, detail: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' });
      l.dispatchEvent(new PointerEvent('pointerdown', at(r.left + 1))); l.dispatchEvent(new MouseEvent('mousedown', at(r.left + 1)));
      window.dispatchEvent(new MouseEvent('mousemove', at(r.right - 1))); window.dispatchEvent(new MouseEvent('mouseup', at(r.right - 1)));`);
    await until('the chosen words', () => js(`return document.querySelectorAll('.chosen i').length`), Boolean);
    const chosen = await inkIn('mac-chosen', box);
    await until('Edit beside the words', () => js(`const b = document.querySelector('.chosen-menu [aria-label="Change this text"]'); b?.click(); return !!b`), Boolean);
    await until('the cursor', () => js(`return !!document.querySelector('.line.open') && !!document.querySelector('.field')`), Boolean);
    await js(`const f = document.querySelector('.field'); f.focus(); f.setSelectionRange(0, f.value.length); f.dispatchEvent(new Event('select', { bubbles: true }))`);
    await until('the held words', () => js(`return !!document.querySelector('.held')`), Boolean);
    const held = await inkIn('mac-held', box);
    await press('Done');
    await wait(500);
    await press('Home');
    assert.ok(plain > 300 && chosen > plain * 0.6 && held > plain * 0.6, `dark dots: ${plain} plain, ${chosen} chosen, ${held} while editing`);
    return `dark dots: ${plain} plain, ${chosen} chosen, ${held} while editing`;
  });

  await step('after quitting, a double click on a PDF goes straight to reading, and the last table is still there', async () => {
    const before = await sources();
    await wait(500);
    await quit();
    await start([odd]);
    await reads('Zürich #2 100% (final)?.PDF');
    await until('the last table', sources, (now) => now.length === before.length);
    await press('Arrange');
    assert.deepEqual(await has(before.length + 1), [...before, 'Zürich #2 100% (final)?.PDF']);
    await until('the new page in view', () => inSight(`${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[before.length]}1`), Boolean);
    await wait(400);
    await ask({ do: 'picture', to: `${out}/../mac-table.png` });
  });

  await step('a file opened while a page is up close puts the page away and shows the new one', async () => {
    await js(`document.querySelector('[data-page]').focus()`);
    await js(`document.querySelector('[data-page]').dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }))`);
    await until('the page up close', () => js(`return !!document.querySelector('.loupe')`), Boolean);
    const all = await more(1, () => open([file('Site photo.jpg')]));
    await until('the table', () => js(`return !document.querySelector('.loupe')`), Boolean);
    await until('the new page in view', () => inSight(`${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[all.length - 1]}1`), Boolean);
  });

  await step('sixty files opened at once', async () => {
    await press('Clear all pages');
    await wait(100);
    await press('Clear all pages');
    await until('the home screen', () => js(`return !!document.querySelector('.home')`), Boolean);
    await wait(700);
    await ask({ do: 'picture', to: `${out}/../mac-home.png` });
    const many = Array.from({ length: 60 }, (_, i) => `${out}/${String(i + 1).padStart(2, '0')}.pdf`);
    for (const f of many) copyFileSync(file('Invoice 0419.pdf'), f);
    open(many);
    assert.deepEqual(await has(60), many.map((f) => f.split('/').pop()));
    await quit();
  });
} finally {
  if (pid) try { process.kill(pid); } catch {}
  await wait(300);
  clear();
}
process.exit(failed ? 1 : 0);
