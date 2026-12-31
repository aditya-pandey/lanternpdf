// Uses the real app like a person would, with the server gone and the network off.
// npm run build && node fixtures/samples.mjs && node scripts/walk.mjs
// While fixing one part, name it: node scripts/walk.mjs desk rough
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { chromium } from 'playwright-core';
import { edits, editsFonts, editsFree, editsOut, editsTouch, water, waterTouch } from './walk-edit.mjs';
import { again, againTouch, developers, outside } from './walk-home.mjs';
import { readerTools, readerToolsTouch } from './walk-reader.mjs';
import { locked, reads, readsBusy, readsRough, readsTouch } from './walk-reads.mjs';
import { crops, cropsTouch, numbers, numbersTouch, picks, picksTouch } from './walk-pick.mjs';
import { scan, scanRough, scanTouch } from './walk-scan.mjs';

const port = Number(process.env.WALK_PORT ?? 4198);
const samples = 'fixtures/out/samples';
const out = 'fixtures/out/walk';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--port', port, '--strictPort'], { stdio: 'pipe', detached: true });
const stop = () => { try { process.kill(-server.pid); } catch {} };
setTimeout(() => (console.log([...done, 'FAIL took longer than 300 seconds'].join('\n')), stop(), process.exit(1)), 300_000).unref();
let grumbles = '';
server.stderr.on('data', (d) => (grumbles += d));
const early = () => (console.log(`FAIL no server on port ${port}. ${grumbles}`), process.exit(1));
server.once('exit', early);
await new Promise((r) => server.stdout.on('data', (d) => String(d).includes(String(port)) && r()));
server.off('exit', early);
// All walks in one Chrome wait for each other and take three times as long.
const browsers = await Promise.all([1, 2, 3].map(() => chromium.launch({ channel: 'chrome' })));
let opened = 0;

const strangers = [];
async function open(options) {
  const context = await browsers[opened++ % browsers.length].newContext({ baseURL: `http://localhost:${port}`, acceptDownloads: true, ...options });
  await context.addInitScript(() => delete window.showSaveFilePicker);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text().slice(0, 200)));
  context.on('request', (r) => /^(blob|data):/.test(r.url()) || new URL(r.url()).host === `localhost:${port}` || strangers.push(r.url()));
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  return { context, page, problems };
}
const order = (page) => page.evaluate(() => [...document.querySelectorAll('.cell .label, .cut')].map((e) => (e.className.includes('cut') ? '/' : e.textContent.replace(/\s/g, ''))).join(' '));
const said = (page) => page.locator('.spoken[aria-live]').textContent();
const lifted = (page) => page.locator('.lifted .label').allTextContents().then((all) => all.map((t) => t.replace(/\s/g, '')).join(' '));
const active = (page) => page.evaluate(() => { const a = document.activeElement; return a.getAttribute('aria-label') ?? (a === document.body ? 'nothing' : a.textContent.trim()); });
const keys = async (page, ...all) => { for (const key of all) await page.keyboard.press(key); };
/** Page numbers that are whole on the screen. */
const inView = (page) => page.evaluate(() => {
  const view = document.querySelector('.view').getBoundingClientRect();
  return [...document.querySelectorAll('[data-page]')].filter((e) => { const b = e.getBoundingClientRect(); return b.top >= view.top && b.bottom <= view.bottom; }).map((e) => Number(e.getAttribute('aria-label').match(/\d+/)[0]));
});
const cell = (page, name) => page.locator('[data-page]').filter({ hasText: new RegExp(`^\\s*${name[0]}\\s*${name.slice(1)}\\s*$`) });
async function choose(page, button, names) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: button, exact: true }).click()]);
  await chooser.setFiles(names.map((n) => `${samples}/${n}`));
  if (button === 'Choose files' && names.length === 1 && names[0].endsWith('.pdf')) await arranged(page);
}
/** A single PDF opens to be read. These walks want it on the table. */
async function arranged(page) {
  // On a phone it is in the menu.
  if (!(await page.locator('.reader .arrange').count())) await page.locator('.reader').getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.reader .arrange').click();
  await page.locator('.reader').waitFor({ state: 'detached' });
}
/** Presses the bar beside the name, where no button is. */
async function besideName(page) {
  const free = await page.locator('.app > header').evaluate((bar) => { for (let x = 200; x < bar.clientWidth; x += 4) if ([x - 6, x, x + 6].every((at) => !document.elementFromPoint(at, 34)?.closest('button, a'))) return x; });
  await page.locator('.app > header').click({ position: { x: free, y: 34 } });
}
const settled = async (page, want) => {
  for (let i = 0; i < 40 && (await order(page)) !== want; i++) await page.waitForTimeout(100);
  assert.equal(await order(page), want);
  // Pages slide into place, so wait until nothing moves before measuring positions.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)).then(() => Promise.allSettled(document.getAnimations().map((m) => m.finished))));
};
const middle = async (locator) => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 3, b]; };
/** A browser only saves by itself soon after the press. On a busy computer that has passed, and the ticket offers a Save button. */
async function exported(page, name, start = () => page.keyboard.press('ControlOrMeta+s')) {
  const [file] = await Promise.all([page.waitForEvent('download'), start().then(async () => {
    await page.locator('.result, .problems').first().waitFor({ timeout: 15_000 });
    if (await page.locator('.problems').count()) throw new Error(`the export was refused: ${await alert(page)}`);
    if (!(await page.locator('.result').textContent()).match(/Saved|Sent/)) await page.getByRole('button', { name: /^Save/ }).click();
  })]);
  const path = `${out}/${name}-${file.suggestedFilename()}`;
  await file.saveAs(path);
  if (!path.endsWith('.zip')) return [path];
  return Object.entries(unzipSync(readFileSync(path))).map(([n, bytes]) => (writeFileSync(`${out}/${n}`, bytes), `${out}/${n}`));
}

/** The whole file, followed by everything packed inside it. */
function unpacked(path) {
  const bytes = readFileSync(path);
  const parts = [bytes];
  for (let at = bytes.indexOf('stream\n'); at >= 0; at = bytes.indexOf('stream\n', at + 1)) try { parts.push(inflateSync(bytes.subarray(at + 7), { finishFlush: 2 })); } catch {}
  return Buffer.concat(parts);
}

const done = [];
const step = (text) => done.push(`ok   ${text}`);

async function desk({ context, page, problems }) {
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Invoice 0419.pdf', 'Site plans.pdf', 'Site photo.jpg']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 C1 C2 C3 D1');
  step('four files opened offline, in order');

  await cell(page, 'A2').click();
  await cell(page, 'A4').click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Place before page 7' }).click();
  await settled(page, 'A1 A5 A6 A2 A3 A4 A7 A8 A9 B1 C1 C2 C3 D1');
  step('mouse: lifted three pages and placed them');

  const [x, y] = await middle(cell(page, 'A6'));
  const [, y2, first] = await middle(cell(page, 'A1'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y, { steps: 4 });
  await page.mouse.move(first.x + 8, y2, { steps: 8 });
  await page.mouse.up();
  await settled(page, 'A6 A1 A5 A2 A3 A4 A7 A8 A9 B1 C1 C2 C3 D1');
  assert.equal(await page.locator('.lifted').count(), 0);
  step('mouse: dragged a page to the front');

  await cell(page, 'A9').focus();
  for (const key of ['ArrowRight', 'c', 'r', 'ArrowRight', 'Delete']) await page.keyboard.press(key);
  await settled(page, 'A6 A1 A5 A2 A3 A4 A7 A8 A9 / B1 C2 C3 D1');
  for (const key of ['Home', ' ', 'm', 'ArrowRight', 'ArrowRight', 'Enter']) await page.keyboard.press(key);
  await settled(page, 'A1 A6 A5 A2 A3 A4 A7 A8 A9 / B1 C2 C3 D1');
  assert.match(await said(page), /page 6, now 2 of 13/);
  await page.keyboard.press('ControlOrMeta+z');
  await settled(page, 'A6 A1 A5 A2 A3 A4 A7 A8 A9 / B1 C2 C3 D1');
  await page.waitForTimeout(100);
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName), /Lease agreement.pdf, page 6/, 'focus stays on the page after undo');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await settled(page, 'A1 A6 A5 A2 A3 A4 A7 A8 A9 / B1 C2 C3 D1');
  step('keyboard only: cut, turn, remove, lift, place, undo, redo');

  await page.reload();
  await settled(page, 'A1 A6 A5 A2 A3 A4 A7 A8 A9 / B1 C2 C3 D1');
  step('everything came back after a reload');

  const files = await exported(page, 'desk');
  assert.deepEqual(problems, []);
  await context.close();
  return files;
}

async function touch({ context, page, problems }) {
  const cdp = await context.newCDPSession(page);
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Site plans.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3');

  const [sx, sy] = await middle(cell(page, 'A5'));
  await finger('touchStart', sx, sy);
  for (let i = 1; i <= 12; i++) await finger('touchMove', sx, sy - i * 12);
  await finger('touchEnd');
  await page.waitForTimeout(300);
  assert.ok((await page.locator('.view').evaluate((v) => v.scrollTop)) > 40, 'a swipe scrolls');
  assert.equal(await page.locator('.lifted').count(), 0, 'a swipe lifts nothing');
  await page.locator('.view').evaluate((v) => (v.scrollTop = 0));

  await cell(page, 'A2').tap();
  await page.getByRole('button', { name: 'Place before page 1', exact: true }).tap();
  await settled(page, 'A2 A1 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3');

  const [hx, hy] = await middle(cell(page, 'A5'));
  const [, ty, top] = await middle(cell(page, 'A1'));
  await finger('touchStart', hx, hy);
  await page.waitForTimeout(400);
  for (let i = 1; i <= 10; i++) await finger('touchMove', hx + ((top.x + 6 - hx) * i) / 10, hy + ((ty - hy) * i) / 10);
  await finger('touchEnd');
  await settled(page, 'A2 A5 A1 A3 A4 A6 A7 A8 A9 B1 B2 B3');
  step('phone: a swipe scrolls, a tap lifts and places, a held finger drags');

  const slow = async (name, ms) => {
    const [x, y] = await middle(cell(page, name));
    await finger('touchStart', x, y);
    await page.waitForTimeout(ms);
    await finger('touchEnd');
    await page.waitForTimeout(150);
  };
  await slow('A5', 380);
  assert.equal(await lifted(page), 'A5', 'a slow tap lifts');
  await slow('A3', 380);
  assert.equal(await lifted(page), 'A5 A3', 'a second slow tap adds to it');
  await slow('A5', 600);
  assert.equal(await lifted(page), 'A3', 'a slow tap on a lifted page puts it back');
  assert.equal(await order(page), 'A2 A5 A1 A3 A4 A6 A7 A8 A9 B1 B2 B3', 'slow taps move nothing');
  await slow('A3', 200);
  step('phone: slow taps lift and put back, and never move anything');
  assert.deepEqual(problems, []);
  await context.close();
}

async function far({ context, page, problems }) {
  const cdp = await context.newCDPSession(page);
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await choose(page, 'Choose files', ['Long report.pdf']);
  await page.locator('canvas.drawn').first().waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
  const [x, y] = await middle(cell(page, 'A5'));
  const view = await page.locator('.view').boundingBox();
  await finger('touchStart', x, y);
  await page.waitForTimeout(350);
  const start = Date.now();
  const top = () => page.locator('.view').evaluate((v) => v.scrollTop);
  for (let i = 0; (await top()) < 4000 && Date.now() - start < 15_000; i++) await finger('touchMove', x + (i % 2), view.y + view.height - 6);
  assert.ok((await top()) >= 4000, `kept scrolling (${await top()})`);
  assert.equal(await page.locator('.ghost').count(), 1, 'still holding the page');
  await finger('touchMove', x, view.y + view.height / 2);
  await finger('touchEnd');
  await page.waitForTimeout(100);
  const [, now] = (await said(page)).match(/Long report.pdf, page 5, now (\d+) of 400/) ?? [];
  assert.ok(Number(now) > 50, `landed far down (${await said(page)})`);
  step(`phone: carried page 5 to place ${now}, scrolling all the way`);
  assert.deepEqual(problems, []);
  await context.close();
}

const stored = (page) => page.evaluate(() => new Promise((yes, no) => {
  const open = indexedDB.open('lantern-pdf', 1);
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const keys = open.result.transaction('files').objectStore('files').getAllKeys();
    keys.onsuccess = () => (open.result.close(), yes(keys.result.length));
  };
}));
const alert = (page) => page.locator('.problems').textContent();

/** Everything that once lost work: clearing mid-way, two windows, a full disk, a moved file, an edit during a save. */
async function rough({ context, page, problems }) {
  const photo = readFileSync(`${samples}/Site photo.jpg`);
  const many = (n, name) => Array.from({ length: n }, (_, i) => ({ name: `${name} ${i}.jpg`, mimeType: 'image/jpeg', buffer: photo }));
  const give = async (button, files) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: button, exact: true }).click()]);
    await chooser.setFiles(files);
  };
  await choose(page, 'Choose files', ['Invoice 0419.pdf']);
  await settled(page, 'A1');
  await page.getByRole('button', { name: 'Clear all pages' }).click();
  await give('Add files', many(60, 'photo'));
  await page.locator('.opening').waitFor();
  await page.getByRole('button', { name: 'Clear all pages' }).click();
  await page.getByRole('button', { name: 'Choose files' }).waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('[data-page]').count(), 0, 'a cleared table stays clear');
  assert.equal(await stored(page), 0, 'nothing stays stored after clearing');
  step('clearing while 60 files open leaves nothing behind');

  await give('Choose files', [...many(60, 'one'), { name: 'notes.docx', mimeType: 'application/msword', buffer: photo }]);
  await page.locator('.opening').waitFor();
  await give(/^(Choose|Add) files$/, many(2, 'two'));
  await page.waitForFunction(() => document.querySelectorAll('.sources li').length === 62);
  assert.equal(new Set((await page.locator('.sources .tag').allTextContents()).map((t) => t.trim())).size, 62, 'every source has its own letter');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await page.getByRole('button', { name: 'Forget them' }).click();
  await page.waitForTimeout(200);
  assert.equal(await stored(page), 0, 'undone files can be forgotten');
  step('files added at the same time get different letters, and undone files can be forgotten');

  const moving = `${out}/Moving.pdf`;
  copyFileSync(`${samples}/Site plans.pdf`, moving);
  await give('Choose files', moving);
  await arranged(page);
  await settled(page, 'A1 A2 A3');
  writeFileSync(moving, 'replaced by something else');
  const second = await context.newPage();
  await second.goto('/');
  await second.locator('.problems').waitFor();
  assert.match(await alert(second), /already open in another window/);
  const [chooser] = await Promise.all([second.waitForEvent('filechooser'), second.getByRole('button', { name: 'Choose files' }).click()]);
  await chooser.setFiles(`${samples}/Invoice 0419.pdf`);
  await arranged(second);
  await settled(second, 'A1');
  assert.match(await second.locator('footer').textContent(), /not kept/);
  await second.close();
  await page.reload();
  await settled(page, 'A1 A2 A3');
  step('a second window says so, and leaves the first table alone');

  // A slow disk: the page is removed while the file is still being written.
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => ({ name: 'Slow.pdf', createWritable: async () => ({ write: () => new Promise((r) => (window.finish = r)), close: async () => {} }) });
  });
  await page.getByRole('button', { name: 'Export PDF' }).click();
  await page.waitForFunction(() => window.finish || [...document.querySelectorAll('footer button')].some((b) => b.textContent === 'Save' && (b.click(), true)));
  await page.waitForFunction(() => window.finish);
  await cell(page, 'A1').click();
  await page.keyboard.press('Delete');
  await page.evaluate(() => window.finish());
  await page.locator('.problems').waitFor();
  assert.match(await alert(page), /Saved Slow.pdf. It does not have your latest change/);
  assert.equal(await page.getByRole('button', { name: 'Export PDF' }).count(), 1, 'the new version still has to be exported');
  step('the original was overwritten and the export still worked; an edit during a save is not lost');

  // A full disk: files no longer fit.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'files') this.transaction.abort();
      return put.apply(this, args);
    };
  });
  await choose(page, 'Add files', ['Invoice 0419.pdf']);
  await settled(page, 'A2 A3 B1');
  assert.match(await alert(page), /could not keep your pages/);
  assert.match(await page.locator('footer').textContent(), /not kept/);
  await page.reload();
  await settled(page, 'A2 A3');
  step('with no room left it warns, keeps working, and the last table that fitted comes back');
  assert.deepEqual(problems, []);
  await context.close();
}

/** What the app says about keeping and saving has to be true, also when a disk is slow, full, or the engine never came. */
async function kept({ context, page, problems }) {
  context.setDefaultTimeout(6000);
  const wrong = [];
  const same = (now, want, about) => { if (now !== want) wrong.push(`${about}: ${now} instead of ${want}`); };
  const has = (now, want, about) => { if (!want.test(now)) wrong.push(`${about}: ${now}`); };
  const give = async (tab, names, opens = true) => {
    const first = await tab.locator('.home').count();
    const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), tab.getByRole('button', { name: /^(Choose|Add) files$/ }).click()]);
    await chooser.setFiles(names.map((n) => `${samples}/${n}`));
    if (opens && first && names.length === 1) await arranged(tab);
  };
  const alerts = async (tab = page) => (await tab.locator('.problems p').allTextContents()).join(' ') || 'nothing';
  const undone = async (tab) => (await tab.locator('.undone span').textContent()).trim();
  const start = page.getByRole('button', { name: 'Choose files' });
  const clear = async () => {
    await page.getByRole('button', { name: 'Clear all pages' }).click();
    await page.getByRole('button', { name: 'Keep it' }).waitFor();
    await page.getByRole('button', { name: 'Clear all pages' }).click();
  };

  // A window that is not kept, and files that were undone there.
  const second = await context.newPage();
  await second.goto('/');
  await second.locator('.problems').waitFor();
  await give(second, ['Invoice 0419.pdf']);
  await settled(second, 'A1');
  await second.keyboard.press('ControlOrMeta+z');
  has(await undone(second), /^The files you undid are still here until you close this window\.$/, 'undone in a second window');
  await second.close();
  await give(page, ['Invoice 0419.pdf']);
  await settled(page, 'A1');
  await page.keyboard.press('ControlOrMeta+z');
  has(await undone(page), /^The files you undid are still kept on this device\.$/, 'undone in the first window');
  await page.getByRole('button', { name: 'Forget them' }).click();
  step('the start screen only calls undone files kept where they are');

  // A full disk that has room again.
  await give(page, ['Site plans.pdf']);
  await settled(page, 'A1 A2 A3');
  await page.evaluate(() => {
    window.put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'files') this.transaction.abort();
      return window.put.apply(this, args);
    };
  });
  await give(page, ['Invoice 0419.pdf']);
  await settled(page, 'A1 A2 A3 B1');
  has(await alerts(), /could not keep your pages/, 'no room');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  same(await undone(page), 'The files you undid are still here, but this device could not keep everything.', 'undone where one file did not fit');
  await page.getByRole('button', { name: 'Bring them back' }).click();
  await settled(page, 'A1 A2 A3 B1');
  await page.evaluate(() => (IDBObjectStore.prototype.put = window.put));
  await page.keyboard.press('ControlOrMeta+z');
  await cell(page, 'A1').click();
  await page.keyboard.press('r');
  await page.waitForTimeout(300);
  same(await alerts(), 'nothing', 'the warning after the table is kept again');
  same(/not kept/.test(await page.locator('footer').textContent()), false, 'the ticket says not kept');
  await page.keyboard.press('Escape');

  // A save that fails, then works.
  await page.evaluate(() => {
    let tries = 0;
    window.showSaveFilePicker = async () => ({ name: 'Plans.pdf', createWritable: async () => ({ write: async () => { if (!tries++) throw new Error('No space left on this disk.'); }, close: async () => {} }) });
  });
  const save = async () => {
    await page.getByRole('button', { name: 'Export PDF' }).click();
    await page.waitForFunction(() => document.querySelector('.problems') || window.finish || [...document.querySelectorAll('footer button')].some((b) => b.textContent === 'Save' && (b.click(), true)));
  };
  await save();
  await page.locator('.problems').waitFor();
  same(await alerts(), 'Could not save. No space left on this disk.', 'a failed save');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.result').filter({ hasText: 'Saved Plans.pdf' }).waitFor();
  same(await alerts(), 'nothing', 'the warning after the second try worked');
  step('a warning goes once the table is kept again or the file is saved');

  // Clearing while a file is being written.
  const slowly = () => page.evaluate(() => {
    window.finish = null;
    window.showSaveFilePicker = async () => ({ name: 'Slow.pdf', createWritable: async () => ({ write: () => new Promise((yes, no) => (window.finish = (bad) => (bad ? no(new Error('The disk is gone.')) : yes()))), close: async () => {} }) });
  });
  await slowly();
  await cell(page, 'A2').click();
  await page.keyboard.press('r');
  await page.keyboard.press('Escape');
  await save();
  await page.waitForFunction(() => window.finish);
  await clear();
  await start.waitFor();
  await page.evaluate(() => window.finish());
  await page.waitForTimeout(200);
  same(await alerts(), 'nothing', 'the table was cleared during a save that worked');
  same(await said(page), 'Saved Slow.pdf.', 'spoken after it');
  await give(page, ['Site plans.pdf']);
  await settled(page, 'A1 A2 A3');
  await slowly();
  await save();
  await page.waitForFunction(() => window.finish);
  await clear();
  await start.waitFor();
  await page.evaluate(() => window.finish(true));
  await page.waitForTimeout(200);
  same(await alerts(), 'Could not save. The disk is gone.', 'the table was cleared during a save that failed');
  step('clearing during a save says how that save went, and nothing else');

  // A large file takes its time to be stored, and the person goes on.
  const slowStore = () => page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      const again = () => (this.get('nothing').onsuccess = again);
      if (this.name === 'files') again();
      return request;
    };
  });
  await give(page, ['Site plans.pdf']);
  await settled(page, 'A1 A2 A3');
  await page.waitForTimeout(300);
  await slowStore();
  await give(page, ['Invoice 0419.pdf']);
  await page.locator('.opening').waitFor();
  await cell(page, 'A2').click();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator('[data-page]').first().waitFor();
  await page.waitForTimeout(300);
  same(await order(page), 'A1 A3', 'a page removed while a file was still being stored');
  await slowStore();
  await give(page, ['Invoice 0419.pdf']);
  await page.locator('.opening').waitFor();
  await clear();
  await start.waitFor();
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator('.home, [data-page]').first().waitFor();
  await page.waitForTimeout(600);
  same(await order(page), '', 'a table cleared while a file was still being stored');
  same(await stored(page), 0, 'files left after that');
  step('closing while a large file is still being stored loses no change, and brings no cleared table back');
  assert.deepEqual(problems.splice(0), []);

  // The connection dropped during the first visit, so a part of the engine never came.
  if (await page.locator('[data-page]').count()) await clear();
  await give(page, ['Site plans.pdf']);
  await settled(page, 'A1 A2 A3');
  await page.waitForTimeout(300);
  /** Takes a file out of the app's own cache, or puts it back. The network is off, so nothing else can bring it. */
  const missing = (part, back) => page.evaluate(async ([part, back]) => {
    const [name] = (await caches.keys()).filter((k) => k.startsWith('lantern-pdf-'));
    const [from, to] = await Promise.all((back ? ['aside', name] : [name, 'aside']).map((k) => caches.open(k)));
    const keys = (await from.keys()).filter((r) => r.url.includes(part));
    for (const key of keys) await to.put(key, await from.match(key)), await from.delete(key);
    return keys.length;
  }, [part, back]);
  for (const part of ['pages.worker', 'pdfium']) {
    same(await missing(part, false), 1, `files taken away for ${part}`);
    await page.reload();
    await page.locator('.problems').waitFor({ timeout: 4000 }).catch(() => {});
    const lost = 'Your last pages could not be brought back. The PDF engine did not start. Close Lantern PDF and open it again.';
    same(await alerts(), lost, `a table without ${part}`);
    const there = await start.waitFor({ timeout: 3000 }).then(() => true, () => false);
    same(there, true, `something on the screen without ${part}`);
    if (there) await give(page, ['Invoice 0419.pdf'], false);
    await page.waitForTimeout(600);
    // Nobody can have read the first message yet, so it is still there.
    same((await alerts()).replace(lost, '').trim(), 'Invoice 0419.pdf: The PDF engine did not start. Close Lantern PDF and open it again.', `a file without ${part}`);
    same((await alerts()).startsWith(lost), true, `what was said before, without ${part}`);
    same(await page.locator('.opening').count(), 0, `files still opening without ${part}`);
    await missing(part, true);
    await page.reload();
    await page.locator('[data-page]').first().waitFor({ timeout: 4000 }).catch(() => {});
    same(await order(page), 'A1 A2 A3', `the table once ${part} is back`);
  }
  step('without its engine the app says so at once, and the kept table is safe');
  assert.deepEqual(wrong, []);
  await context.close();
}

/** Keys, focus and presses must only ever touch what the person can see. */
async function careful({ context, page, problems }) {
  await choose(page, 'Choose files', ['Long report.pdf']);
  await page.locator('canvas.drawn').first().waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
  const view = page.locator('.view');
  const top = () => view.evaluate((v) => Math.round(v.scrollTop));
  const total = () => page.locator('footer p').textContent();
  const scrollTo = async (y) => { await view.evaluate((v, y) => (v.scrollTop = y), y); await page.waitForTimeout(150); };
  await cell(page, 'A1').click({ clickCount: 1 });
  await cell(page, 'A1').click();
  await scrollTo(8000);
  await page.getByRole('button', { name: 'Larger pages' }).click();
  for (const key of ['Delete', 'r', 'c', 'm']) await page.keyboard.press(key);
  assert.match(await total(), /400 pages/, 'keys pressed on a button change nothing');
  await page.getByRole('button', { name: 'Smaller pages' }).click();
  await scrollTo(8000);

  const gap = page.locator('.gap:not([aria-hidden=true])').filter({ visible: true });
  const n = await gap.evaluateAll((all) => all.findIndex((g) => { const b = g.getBoundingClientRect(); return b.top > 200 && b.bottom < 700 && b.left > 300; }));
  const place = Number((await gap.nth(n).getAttribute('aria-label')).match(/before page (\d+)/)[1]);
  const before = await top();
  await gap.nth(n).click();
  // Until the menu is open Playwright cannot press in it, and moves the page to look for it.
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: 'Cut here' }).click();
  await page.waitForTimeout(300);
  assert.equal(await top(), before, 'cutting stays where you are');
  const names = await page.locator('.gap:not([aria-hidden=true])').evaluateAll((all) => all.map((g) => g.getAttribute('aria-label')));
  assert.equal(new Set(names).size, names.length, 'every gap has its own name');
  assert.ok(names.some((t) => /at the start of file 2/.test(t)) && names.some((t) => /at the end of file 1/.test(t)));
  await page.getByRole('button', { name: 'Join files' }).click();
  await page.waitForTimeout(300);
  assert.equal(await top(), before, 'joining stays where you are');

  await besideName(page);
  await scrollTo(200);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(150);
  assert.match(await total(), /400 pages/, 'a page out of sight is shown first, not removed');
  assert.match(await said(page), new RegExp(`Page ${place} is in view now`));
  await page.keyboard.press('Delete');
  assert.match(await total(), /399 pages/);
  await page.keyboard.press('ControlOrMeta+z');
  step('keys and cuts only touch what is on screen, and the view stays put');

  await scrollTo(0);
  await cell(page, 'A2').click();
  await page.keyboard.press('Delete');
  await cell(page, 'A5').click({ modifiers: ['Shift'] });
  assert.match(await said(page), /^3 pages lifted/, 'shift-click after a removal');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  assert.match(await said(page), /^2 pages lifted/, 'shift and an arrow');
  await page.keyboard.press('Escape');

  await scrollTo(60);
  const box = await view.boundingBox();
  const [px] = await middle(cell(page, 'A4'));
  await page.mouse.move(px, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(px, box.y - 20);
  await page.mouse.up();
  await page.mouse.move(px + 40, box.y + 200, { steps: 5 });
  assert.equal(await page.locator('.ghost').count(), 0, 'nothing sticks to the pointer');
  await cell(page, 'A5').focus();
  await page.keyboard.press(' ');
  assert.match(await said(page), /^1 page lifted/, 'Space works straight after a drag');
  step('shift ranges start from the right page, and nothing sticks to the pointer');

  for (const width of [320, 390, 600, 761, 768, 820, 900, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(80);
    const spill = await page.evaluate(() => {
      const main = document.querySelector('.middle').getBoundingClientRect();
      const out = [...document.querySelectorAll('.hand button, .hand p, header button, h1')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > main.right + 1 || b.left < -1 || e.scrollWidth > e.clientWidth + 1); });
      return [...out.map((e) => e.textContent), ...(document.documentElement.scrollWidth > innerWidth ? ['the page itself'] : [])];
    });
    assert.deepEqual(spill, [], `everything fits at ${width}`);
    await page.screenshot({ path: `${out}/width-${width}.png` });
  }
  step('the lifted bar and header fit at eight widths from 320 to 1280');
  assert.deepEqual(problems, []);
  await context.close();
}

/** A drag that comes to nothing, or keys pressed during one, must leave everything as it was. */
async function calm({ context, page, problems }) {
  await choose(page, 'Choose files', ['Lease agreement.pdf']);
  const plain = 'A1 A2 A3 A4 A5 A6 A7 A8 A9';
  await settled(page, plain);
  const grab = async (name, dx, dy = 0) => {
    const [x, y] = await middle(cell(page, name));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
  };

  await cell(page, 'A2').click();
  await grab('A2', 60);
  await keys(page, 'Delete');
  assert.equal(await order(page), plain, 'keys do nothing during a drag');
  await keys(page, 'ControlOrMeta+z', ' ', 'm', 'Escape');
  await page.mouse.up();
  assert.equal(await order(page), plain);
  assert.equal(await lifted(page), 'A2', 'Escape brings back what was lifted');
  assert.equal(await page.locator('.marker').count(), 0, 'and is not left choosing a gap');
  await page.getByRole('button', { name: 'Place before page 1', exact: true }).click();
  await settled(page, 'A2 A1 A3 A4 A5 A6 A7 A8 A9');
  await keys(page, 'ControlOrMeta+z');
  await settled(page, plain);
  step('drag: keys wait until it is over, and Escape puts everything back');

  await cell(page, 'A2').click();
  await cell(page, 'A4').click();
  await grab('A6', 7);
  await page.mouse.up();
  assert.equal(await lifted(page), 'A2 A4', 'a shaky click keeps what was lifted');
  await grab('A4', 60);
  await page.mouse.move(...(await middle(cell(page, 'A4'))).slice(0, 2), { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await lifted(page), 'A2 A4');
  await keys(page, 'Escape');
  step('drag: one that ends where it began changes nothing');

  await cell(page, 'A1').click();
  await cell(page, 'A1').click();
  const [, y, last] = await middle(cell(page, 'A9'));
  const [x7, y7] = await middle(cell(page, 'A7'));
  await grab('A7', last.x + last.width - 4 - x7, y - y7);
  await page.mouse.up();
  await settled(page, 'A1 A2 A3 A4 A5 A6 A8 A9 A7');
  await keys(page, 'Shift+ArrowLeft');
  assert.equal(await lifted(page), 'A9 A7', 'after a drag');
  await keys(page, 'Escape', 'ControlOrMeta+z');
  await settled(page, plain);
  await cell(page, 'A1').click();
  await cell(page, 'A1').click();
  await page.getByRole('button', { name: 'Gap before page 6' }).click();
  await page.getByRole('button', { name: 'Cut here' }).click();
  await keys(page, 'Shift+ArrowRight');
  assert.equal(await lifted(page), 'A6 A7', 'after a cut');
  await keys(page, 'Escape', 'ControlOrMeta+z');
  await settled(page, plain);
  await cell(page, 'A2').click();
  await cell(page, 'A5').click();
  await keys(page, 'm', 'End', 'Enter');
  await settled(page, 'A1 A3 A4 A6 A7 A8 A9 A2 A5');
  await keys(page, 'Shift+ArrowLeft');
  assert.equal(await lifted(page), 'A9 A2', 'after placing two');
  step('shift ranges start where the last action was');
  assert.deepEqual(problems, []);
  await context.close();
}

/** For people who do not use a mouse or do not see the screen: the keyboard is never lost, and every action speaks. */
async function heard({ context, page, problems }) {
  const press = async (name) => {
    await page.getByRole('button', { name, exact: true }).first().focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    return active(page);
  };
  await page.getByRole('button', { name: 'Choose files' }).focus();
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Site plans.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3');
  assert.match(await active(page), /^Page 1 of 12/, 'after opening files');
  await cell(page, 'A2').focus();
  await keys(page, ' ');
  assert.match(await press('Put back'), /^Page 2 of 12/);
  await keys(page, ' ');
  assert.match(await press('Remove'), /^Page 2 of 11.*page 3$/);
  assert.equal(await press('Gap before page 5: cut or add files'), 'Cut here');
  await keys(page, 'Escape');
  assert.match(await active(page), /^Page 2 of 11/, 'after leaving the gap menu');
  assert.equal(await press('Clear all pages'), 'Keep it');
  assert.equal(await press('Keep it'), 'Clear all pages');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Add files', exact: true }).click()]);
  await chooser.setFiles({ name: 'notes.docx', mimeType: 'application/msword', buffer: Buffer.from('x') });
  await page.locator('.problems').waitFor();
  assert.match(await press('Dismiss'), /^Page 2 of 11/);
  await page.evaluate(() => { window.went = []; addEventListener('focusin', (e) => window.went.push(e.target.textContent.trim())); });
  await press('Export PDF');
  await page.locator('.result').filter({ hasText: /Saved|Sent/ }).waitFor();
  assert.deepEqual((await page.evaluate(() => window.went)).map((t) => t.split(' ')[0]), ['Export', 'Stop', 'Save']);
  step('keyboard: focus moves on when its button goes away');

  await page.evaluate(() => { window.news = []; const said = document.querySelector('.spoken[aria-live]'); new MutationObserver(() => window.news.push(said.textContent)).observe(said, { childList: true, characterData: true, subtree: true }); });
  const news = async (...all) => {
    await page.evaluate(() => (window.news = []));
    for (const key of all) { await page.keyboard.press(key); await page.waitForTimeout(50); }
    return page.evaluate(() => window.news);
  };
  await cell(page, 'A3').focus();
  assert.equal((await news('r', 'r', 'r')).length, 3, 'three turns');
  assert.equal((await news('Delete', 'Delete', 'Delete')).length, 3, 'three removals');
  assert.equal((await news('ControlOrMeta+z', 'ControlOrMeta+z', 'ControlOrMeta+z')).length, 3, 'three undos');
  assert.match((await news('m', 'Escape')).at(-1), /^Placing stopped. 1 page still lifted/);
  assert.match((await news('Escape', 'Home', 'c')).at(-1), /nothing before the first page/);
  step('screen reader: every action is spoken, also when it repeats');

  await press('Clear all pages');
  assert.equal(await press('Clear all pages'), 'Choose files');
  await choose(page, 'Choose files', ['Invoice 0419.pdf']);
  await settled(page, 'A1');
  await keys(page, 'Delete');
  await page.getByRole('button', { name: 'Export PDF' }).focus();
  assert.match((await news('Enter')).at(-1) ?? '', /^No pages left/, 'an empty export says why');
  assert.match(await page.locator('footer').textContent(), /No pages left/);
  await keys(page, 'ControlOrMeta+z');
  await settled(page, 'A1');
  await choose(page, 'Add files', ['Site plans.pdf']);
  await settled(page, 'A1 B1 B2 B3');
  await cell(page, 'B2').focus();
  await keys(page, 'Delete', 'ControlOrMeta+z', 'ControlOrMeta+z', 'ControlOrMeta+z');
  await page.getByRole('button', { name: 'Bring them back' }).click();
  await settled(page, 'A1 B1 B2 B3');
  assert.match(await active(page), /^Page 1 of 4/);
  step('an empty export says why, and undone files all come back');
  assert.deepEqual(problems, []);
  await context.close();
}

/** What you look at stays on the screen, and what is not on the screen stays as it is. */
async function steady({ context, page, problems }) {
  await choose(page, 'Choose files', ['Long report.pdf']);
  await page.locator('canvas.drawn').first().waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
  const view = page.locator('.view');
  const scrollTo = async (y) => { await view.evaluate((v, y) => (v.scrollTop = y), y); await page.waitForTimeout(150); };
  await cell(page, 'A2').focus();
  await scrollTo(8000);
  await keys(page, ' ');
  await page.waitForTimeout(100);
  assert.match(await said(page), /^Page 2 is in view now/, 'Space shows a page first');
  assert.equal(await page.locator('.lifted').count(), 0);
  assert.ok((await inView(page)).includes(2));

  await scrollTo(8000);
  const middlePage = (await inView(page))[8];
  await cell(page, `A${middlePage}`).click();
  for (const size of ['Larger', 'Larger', 'Smaller', 'Smaller', 'Smaller']) {
    await page.getByRole('button', { name: `${size} pages` }).click();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    assert.ok((await inView(page)).includes(middlePage), `${size}: page ${middlePage} stays in view (${await inView(page)})`);
  }
  await page.getByRole('button', { name: 'Larger pages' }).click();
  await keys(page, 'Escape');
  await cell(page, `A${middlePage}`).focus();
  await page.locator('.gap[aria-expanded]').nth(20).click();
  await page.locator('.menu').waitFor();
  await page.getByRole('button', { name: 'Larger pages' }).click();
  assert.equal(await page.locator('.menu').count(), 0, 'the gap menu does not stay behind');
  await page.getByRole('button', { name: 'Smaller pages' }).click();
  step('zooming keeps the lifted page in view, and Space never lifts a page out of sight');

  await scrollTo(0);
  const [x, y] = await middle(cell(page, 'A2'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y + 200, { steps: 5 });
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(400);
  const marker = await page.locator('.marker').boundingBox();
  assert.ok(Math.abs(marker.x - x - 200) < 120 && marker.y > 0 && marker.y < 900, `the marker follows the pointer (${JSON.stringify(marker)})`);
  await page.mouse.up();
  await page.waitForTimeout(250);
  const [, now] = (await said(page)).match(/page 2, now (\d+) of 400/) ?? [];
  assert.ok((await inView(page)).includes(Number(now)), `it lands in sight (${await said(page)})`);
  step(`mouse: scrolled with a page in hand, and it landed in sight at place ${now}`);

  await page.waitForTimeout(500);
  await page.reload();
  await cell(page, 'A1').waitFor();
  await scrollTo(8000);
  await page.getByRole('button', { name: 'Add files', exact: true }).focus();
  await keys(page, 'Tab');
  const [, stop] = (await active(page)).match(/^Page (\d+) of 400/) ?? [];
  assert.ok((await inView(page)).includes(Number(stop)), `Tab reaches a page in view (${await active(page)})`);
  await keys(page, 'ArrowRight');
  assert.match(await active(page), new RegExp(`^Page ${Number(stop) + 1} of`));
  step('after a reload Tab leads to the first page in view');
  assert.deepEqual(problems, []);
  await context.close();
}

/** Room for a finger, enough contrast, and nothing that only shows as a colour the system may replace. */
async function plain({ context, page, problems }) {
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Site plans.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3');
  await cell(page, 'A5').focus();
  await keys(page, 'r');
  await page.waitForTimeout(250);
  const tight = () => page.evaluate(() => {
    const over = (x, y) => document.elementFromPoint(x, y);
    const floor = (document.querySelector('.hand') ?? document.querySelector('aside')).getBoundingClientRect().top;
    const out = [];
    for (const gap of document.querySelectorAll('.gap')) {
      const b = gap.getBoundingClientRect();
      const y = b.top + b.height / 2;
      if (y < 60 || y > floor) continue;
      let wide = 0;
      for (let x = 0; x < innerWidth; x++) if (over(x + 0.5, y) === gap) wide++;
      if (wide < 43) out.push(`${gap.getAttribute('aria-label')}: ${wide} px`);
    }
    for (const page of document.querySelectorAll('[data-page]')) {
      const b = page.getBoundingClientRect();
      const y = b.top + b.height / 2;
      if (y > 60 && y < floor && !page.contains(over(b.left + b.width / 2, y))) out.push(`the middle of ${page.getAttribute('aria-label')}`);
    }
    return out;
  });
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(250);
    assert.deepEqual(await tight(), [], `a finger fits everywhere at ${width}`);
    await cell(page, 'A2').tap();
    assert.equal(await lifted(page), 'A2');
    assert.deepEqual(await tight(), [], `a finger fits everywhere at ${width}, with a page lifted`);
    await page.getByRole('button', { name: 'Put back' }).tap();
  }
  step('phone and tablet: every gap is 44 px wide, and the middle of a page is still the page');

  await page.setViewportSize({ width: 375, height: 667 });
  for (let i = 0; i < 4; i++) await choose(page, 'Add files', ['Invoice 0419.pdf']);
  await cell(page, 'A1').tap();
  await page.getByRole('button', { name: 'Duplicate' }).tap();
  await page.getByRole('button', { name: 'Job ticket' }).tap();
  const box = (locator) => locator.boundingBox();
  const header = await box(page.locator('header'));
  assert.ok((await box(page.locator('.hand'))).y >= header.y + header.height, 'the lifted bar stays below the header');
  const lines = await page.locator('.lines button').evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((b) => [b.top, b.bottom]));
  assert.ok(lines.length === 2 && lines[1][0] >= lines[0][1], 'lines in the ticket do not overlap');
  await page.getByRole('button', { name: 'Clear all pages' }).tap();
  assert.ok((await box(page.getByRole('button', { name: 'Keep it' }))).width >= 44);
  await page.getByRole('button', { name: 'Close ticket' }).tap();
  await page.getByRole('button', { name: 'Put back' }).tap();
  await cell(page, 'A1').first().tap();
  await page.getByRole('button', { name: 'Job ticket' }).tap();
  assert.equal(await page.getByRole('button', { name: 'Black out' }).count(), 1);
  assert.ok((await box(page.locator('.hand'))).y >= header.y + header.height, 'also with both rows of buttons');
  await page.getByRole('button', { name: 'Close ticket' }).tap();
  await page.setViewportSize({ width: 320, height: 568 });
  assert.ok((await box(page.locator('.hand'))).height <= 140, 'two rows are enough on the narrowest phone');
  await page.getByRole('button', { name: 'Put back' }).tap();
  await page.setViewportSize({ width: 375, height: 667 });
  step('small phone: the open ticket leaves the header and the lifted bar alone');

  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator('.view').evaluate((v) => (v.scrollTop = 500));
  await page.waitForTimeout(300);
  const [first] = await inView(page);
  await page.setViewportSize({ width: 844, height: 600 });
  await page.waitForTimeout(300);
  assert.ok((await inView(page)).includes(first), `turning the phone keeps page ${first} (${await inView(page)})`);
  step('phone: turning it keeps your place');

  await page.setViewportSize({ width: 1280, height: 900 });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    const low = await page.evaluate(() => {
      const of = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const [x, y] = [light(of(a)), light(of(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      return ['--ink', '--ink-soft', ...Array.from({ length: 8 }, (_, i) => `--source-${i}`)].flatMap((ink) => ['--table', '--ticket', '--hover'].filter((under) => ratio(ink, under) < 4.5).map((under) => `${ink} on ${under}: ${ratio(ink, under).toFixed(2)}`));
    });
    assert.deepEqual(low, [], `letters can be read in ${colorScheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'active' });
  await page.locator('.view').evaluate((v) => (v.scrollTop = 0));
  await cell(page, 'A2').focus();
  await page.mouse.move(640, 5);
  await page.waitForTimeout(300);
  const shot = async (b) => (await page.screenshot({ clip: b })).toString('base64');
  const label = await box(cell(page, 'A3').locator('.label'));
  const before = await shot(label);
  await keys(page, 'ArrowRight');
  assert.notEqual(await shot(label), before, 'the focused page shows in high contrast');
  await keys(page, 'm', 'ArrowRight');
  await page.waitForTimeout(300);
  const mark = await box(page.locator('.marker'));
  const chosen = await shot(mark);
  await keys(page, 'ArrowRight');
  assert.notEqual(await shot(mark), chosen, 'the chosen gap shows in high contrast');
  step('letters pass 4.5 to 1 in light and dark, and high contrast shows the focus and the chosen gap');
  assert.deepEqual(problems, []);
  await context.close();
}

async function big({ context, page, problems }) {
  const start = Date.now();
  await choose(page, 'Choose files', ['Long report.pdf']);
  await page.locator('canvas.drawn').first().waitFor();
  const opened = Date.now() - start;
  const { worst, most } = await page.evaluate(async () => {
    const view = document.querySelector('.view');
    let last = performance.now(), worst = 0, most = 0;
    for (let i = 0; i < 90; i++) {
      view.scrollTop += 260;
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
      most = Math.max(most, document.querySelectorAll('.cell').length);
    }
    return { worst: Math.round(worst), most };
  });
  assert.ok(most < 80, `only nearby pages exist (${most})`);
  assert.ok(worst < 120, `scrolling never stalls (${worst} ms)`);
  step(`400 pages: first picture after ${opened} ms, longest pause while scrolling ${worst} ms, at most ${most} pages in memory view`);
  assert.deepEqual(problems, []);
  await context.close();
}

/** Black-outs: drawn by mouse and by keys, taken off, undone, kept over a reload, then exported as pictures. */
async function loupe({ context, page, problems }) {
  page.setDefaultTimeout(6000);
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Site plans.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3');
  await cell(page, 'A2').dblclick();
  const sheet = page.locator('.sheet').last();
  const close = page.locator('.loupe');
  await close.locator('canvas.drawn').waitFor();
  assert.match(await close.locator('h2').textContent(), /A\s+2\s+Lease agreement\.pdf/);
  const draw = async (x1, y1, x2, y2) => {
    const b = await close.locator('.sheet').boundingBox();
    await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * x2, b.y + b.height * y2, { steps: 6 });
    await page.mouse.up();
  };
  const boxes = () => close.locator('.box').count();
  await draw(0.05, 0.03, 0.9, 0.2);
  assert.equal(await boxes(), 0, 'without the pencil a drag draws nothing');
  await close.getByRole('button', { name: 'Black out', exact: true }).click();
  await draw(0.05, 0.03, 0.9, 0.2);
  assert.equal(await boxes(), 1);
  assert.match(await said(page), /Blacked out\. 1 box on this page/);
  await draw(0.5, 0.5, 0.501, 0.501);
  await page.keyboard.press('Escape');
  assert.equal(await boxes(), 1, 'a slip of the hand is not a box');
  const b = await close.locator('.sheet').boundingBox();
  await page.mouse.click(b.x + b.width * 0.2, b.y + b.height * 0.5);
  await page.mouse.click(b.x + b.width * 0.6, b.y + b.height * 0.55);
  assert.equal(await boxes(), 2, 'two taps mark two corners');
  await page.getByRole('button', { name: 'Take this box off' }).click();
  assert.equal(await boxes(), 1);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await boxes(), 2, 'undo brings the box back');
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal(await boxes(), 1);
  step('loupe: drag, two taps, take off and undo');

  await keys(page, 'n');
  assert.match(await close.locator('h2').textContent(), /A\s+3/);
  await keys(page, 'b', 'ArrowUp', 'ArrowLeft', 'Shift+ArrowRight', 'Shift+ArrowDown');
  assert.match(await said(page), /% from the left, \d+% from the top/);
  await keys(page, 'Enter');
  assert.equal(await boxes(), 1, 'keys alone place a box');
  await close.locator('.box').focus();
  await keys(page, 'Delete');
  assert.equal(await boxes(), 0, 'keys alone take it off');
  await keys(page, 'b', 'ControlOrMeta+s');
  assert.match(await alert(page), /half drawn/, 'a half-drawn box holds the export back');
  assert.equal(await page.locator('.result, progress').count(), 0);
  await keys(page, 'n');
  assert.match(await alert(page), /last box on A 3 was not finished/, 'leaving a half-drawn box is said out loud');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await keys(page, 'p');
  await keys(page, 'b', 'Escape');
  assert.equal(await boxes(), 0, 'Escape drops the draft');
  assert.equal(await close.count(), 1, 'and stays in the loupe');
  await keys(page, '+', '+');
  const big = await close.locator('.sheet').boundingBox();
  assert.ok(big.width > b.width * 1.9, 'zoomed in');
  await close.locator('.view-close').evaluate((v) => v.scrollTo(30, 200));
  assert.equal(await close.getByRole('button', { name: 'Black out', exact: true }).getAttribute('aria-pressed'), 'true', 'B picked up the pencil');
  const v = await close.locator('.view-close').boundingBox();
  await page.mouse.move(v.x + 200, v.y + 200);
  await page.mouse.down();
  await page.mouse.move(v.x + 320, v.y + 240, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await close.locator('.view-close').evaluate((e) => [e.scrollLeft, e.scrollTop]), [30, 200], 'a new box leaves the view where it was');
  await page.keyboard.press('Delete');
  await keys(page, '0', 'Escape');
  assert.equal(await close.count(), 0);
  assert.match(await active(page), /Lease agreement\.pdf, page 3/, 'the keyboard is back on the page last looked at');
  step('loupe: every part works by keyboard, and the keyboard returns to the table');

  // A turned page: the box must land where it was drawn.
  await keys(page, 'r', 'l');
  await close.locator('canvas.drawn').waitFor();
  await close.getByRole('button', { name: 'Black out', exact: true }).click();
  await draw(0.8, 0.05, 0.97, 0.9);
  const drawn = await close.locator('.box').boundingBox();
  const s = await close.locator('.sheet').boundingBox();
  assert.ok(Math.abs(drawn.x - (s.x + s.width * 0.8)) < 3 && Math.abs(drawn.y - (s.y + s.height * 0.05)) < 3, 'on a turned page the box is where it was drawn');
  await page.screenshot({ path: `${out}/loupe-turned.png` });
  await close.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3');
  assert.match(await cell(page, 'A2').getAttribute('aria-label'), /1 black-out\b/);
  await cell(page, 'A2').click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  assert.match(await page.locator('aside').textContent(), /3 pages blacked out/, 'a copy keeps its boxes');
  assert.doesNotMatch(await page.locator('aside').textContent(), /not every copy/);
  await page.keyboard.press('ControlOrMeta+z');
  await cell(page, 'A5').dblclick();
  await close.locator('canvas.drawn').waitFor();
  await draw(0.1, 0.1, 0.3, 0.1);
  await page.screenshot({ path: `${out}/loupe.png` });
  await keys(page, 'Escape', 'Escape');
  const files = await exported(page, 'loupe');
  assert.match(await page.locator('.result').textContent(), /2 black-outs checked/);
  const [seen] = JSON.parse(execFileSync('swift', ['scripts/pages.swift', ...files], { encoding: 'utf8' }));
  assert.deepEqual(seen.map((p) => p.text), ['Residential lease', '', '', ...[4, 5, 6, 7, 8, 9].map((n) => `${n}. Section ${n}`), 'Floor 1', 'Floor 2', 'Floor 3']);
  assert.deepEqual(seen.map((p) => p.turn), [0, 0, 90, 0, 0, 0, 0, 0, 0, 0, 0, 90], 'and the turned one is still turned');
  step('loupe: boxes survive a reload, and Apple PDFKit finds no text on the blacked-out pages');
  assert.deepEqual(problems, []);
  await context.close();
}

/** Boxes: the one that was meant, on the page that is shown, and never lost without a word. */
async function boxes({ context, page, problems }) {
  page.setDefaultTimeout(4000);
  const failed = [];
  const part = async (what, run) => { try { await run(); } catch (e) { failed.push(`${what}: ${e.message.split('\n').slice(0, 4).join(' ')}`); } };
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Long report.pdf']);
  await cell(page, 'A9').waitFor();
  const close = page.locator('.loupe');
  const count = () => close.locator('.box').count();
  const title = async () => (await close.locator('h2').textContent()).replace(/\s+/g, ' ').trim();
  const pencil = close.getByRole('button', { name: 'Black out', exact: true });
  const at = async (x, y) => { const b = await close.locator('.sheet').boundingBox(); return [b.x + b.width * x, b.y + y]; };
  const line = async (y) => {
    await page.mouse.move(...(await at(0.2, y)));
    await page.mouse.down();
    await page.mouse.move(...(await at(0.6, y + 12)), { steps: 4 });
    await page.mouse.up();
  };
  await cell(page, 'A2').dblclick();
  await close.locator('canvas.drawn').waitFor();

  await part('undo shows the page it changes', async () => {
    await pencil.click();
    await line(100);
    await keys(page, 'n');
    assert.match(await title(), /^A 3/);
    await keys(page, 'ControlOrMeta+z');
    assert.match(await title(), /^A 2/);
    assert.equal(await count(), 0);
    assert.match(await said(page), /Undone\. A 2: None left/);
    await keys(page, 'n', 'ControlOrMeta+Shift+z');
    assert.match(await title(), /^A 2/);
    assert.equal(await count(), 1);
  });
  await part('Delete after undo takes nothing off, and redo still works', async () => {
    await line(118);
    assert.equal(await count(), 2);
    await keys(page, 'ControlOrMeta+z', 'Delete');
    assert.equal(await count(), 1);
    await keys(page, 'ControlOrMeta+Shift+z');
    assert.equal(await count(), 2);
  });
  await part('a press picks the box it is on, not its neighbour', async () => {
    await line(136);
    assert.equal(await count(), 3);
    await pencil.click();
    for (const [n, y] of [[1, 106], [2, 124], [3, 142]]) {
      await page.mouse.click(...(await at(0.4, y)));
      assert.match(await close.locator('.hint').textContent(), new RegExp(`Box ${n} of 3`));
    }
    await page.mouse.click(...(await at(0.4, 300)));
    assert.equal(await close.locator('.chosen').count(), 0);
  });
  await part('a half-drawn box never goes without a word', async () => {
    await pencil.focus();
    await page.keyboard.press('Space');
    assert.equal(await close.locator('.draft').count(), 1);
    await page.keyboard.press('Space');
    assert.equal(await count(), 4, 'Space on the button that started a box places it');
    await keys(page, 'b', 'ArrowDown');
    await page.mouse.click(...(await at(0.8, 420)));
    assert.match(await alert(page), /last box on A 2 was not finished/);
    await page.keyboard.press('Escape');
    await line(500);
    assert.equal(await page.locator('.problems').count(), 0, 'a finished box ends the warning');
  });
  await part('one tapped corner also holds the export back', async () => {
    await page.mouse.click(...(await at(0.3, 560)));
    await page.getByRole('button', { name: /^Export/ }).click();
    assert.match(await alert(page), /half drawn/);
    assert.equal(await page.locator('.result, progress').count(), 0);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    assert.match(await active(page), /Lease agreement\.pdf, page 2/, 'the keyboard goes to the loupe');
    await page.keyboard.press('Escape');
  });
  await part('the wheel keeps a box under the pointer', async () => {
    await close.getByRole('button', { name: 'Zoom in' }).click();
    await close.getByRole('button', { name: 'Zoom in' }).click();
    await close.locator('.view-close').evaluate((v) => v.scrollTo(0, 0));
    const v = await close.locator('.view-close').boundingBox();
    await page.mouse.move(v.x + 300, v.y + 100);
    await page.mouse.down();
    await page.mouse.move(v.x + 500, v.y + 300, { steps: 4 });
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => document.querySelector('.view-close').scrollTop >= 199);
    await page.waitForTimeout(50);
    const d = await close.locator('.draft').boundingBox();
    assert.ok(Math.abs(d.y + d.height - (v.y + 300)) < 4, `ends at ${Math.round(d.y + d.height)}, pointer at ${Math.round(v.y + 300)}`);
    await page.mouse.up();
    await keys(page, 'ControlOrMeta+z', '0');
  });
  await part('the words on the red button can be read', async () => {
    const [ink, red] = await pencil.evaluate((b) => { const c = getComputedStyle(b); return [c.color, c.backgroundColor]; });
    const light = (c) => { const [r, g, b] = c.match(/\d+/g).map((n) => (n /= 255) <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [a, b] = [light(ink), light(red)].sort((x, y) => y - x);
    assert.ok(red !== ink && (a + 0.05) / (b + 0.05) >= 4.5, `${ink} on ${red}`);
  });
  await part('the pencil goes down when the loupe closes another way', async () => {
    assert.equal(await pencil.getAttribute('aria-pressed'), 'true');
    await page.locator('aside button').filter({ hasText: 'Lease agreement' }).click();
    assert.equal(await close.count(), 0);
    await page.keyboard.press('Escape');
    await cell(page, 'A3').dblclick();
    assert.equal(await pencil.getAttribute('aria-pressed'), 'false');
    await page.keyboard.press('Escape');
  });
  await part('a double click low on the table looks closer', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // Only pages near the screen are drawn, so count by what each says of itself.
    const total = () => page.locator('[data-page]').first().getAttribute('aria-label').then((label) => label.match(/of (\d+)/)[1]);
    const all = await total();
    for (const top of [60, 100, 140, 180]) {
      await page.locator('.view').evaluate((v, y) => v.scrollTo(0, y), top);
      await page.waitForTimeout(250);
      // Where the bar for lifted pages comes up.
      const spot = await page.evaluate(() => {
        const v = document.querySelector('.view').getBoundingClientRect();
        for (let x = v.x + v.width / 2 - 200; x < v.x + v.width / 2 + 250; x += 40) if (document.elementFromPoint(x, v.bottom - 45)?.closest('[data-page]')) return [x, v.bottom - 45];
        return null;
      });
      if (!spot) continue;
      await page.mouse.dblclick(...spot);
      await close.waitFor();
      assert.equal(await total(), all, 'no page was removed');
      await page.keyboard.press('Escape');
    }
  });
  await part('a low window still shows a page large enough to work on', async () => {
    await page.setViewportSize({ width: 640, height: 450 });
    await page.locator('.view').evaluate((v) => v.scrollTo(0, 0));
    await cell(page, 'A2').dblclick();
    await close.locator('canvas.drawn').waitFor();
    const [sheet, view] = [await close.locator('.sheet').boundingBox(), await close.locator('.view-close').boundingBox()];
    assert.ok(sheet.width > view.width * 0.8, `the page is ${Math.round(sheet.width)} wide in ${Math.round(view.width)}`);
    assert.ok(sheet.x >= view.x && sheet.x + sheet.width <= view.x + view.width, 'and all of its width shows');
    for (let i = 0; i < 9; i++) await page.keyboard.press('+');
    assert.ok((await close.locator('.sheet').boundingBox()).width > 612 * (96 / 72) * 3.5, 'and comes as close as in a large one');
    await page.screenshot({ path: `${out}/loupe-low.png` });
  });
  assert.deepEqual(failed, []);
  step('loupe: undo, picking, half-drawn boxes, the wheel, low windows and double clicks do what was meant');
  assert.deepEqual(problems, []);
  await context.close();
}

/** A real browser packs a photo its own way, and the export check has to live with that. */
async function photo({ context, page, problems }) {
  page.setDefaultTimeout(6000);
  await choose(page, 'Choose files', ['Flower bed.jpg']);
  await cell(page, 'A1').dblclick();
  const close = page.locator('.loupe');
  await close.locator('canvas.drawn').waitFor();
  await close.getByRole('button', { name: 'Black out', exact: true }).click();
  const b = await close.locator('.sheet').boundingBox();
  for (const [x, y, w, h] of [[0.1, 0.1, 0.5, 0.02], [0.13, 0.153, 0.4, 0.025], [0.1, 0.3, 0.6, 0.3], [0.8, 0.2, 0.05, 0.5]]) {
    await page.mouse.move(b.x + b.width * x, b.y + b.height * y);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * (x + w), b.y + b.height * (y + h), { steps: 3 });
    await page.mouse.up();
  }
  assert.equal(await close.locator('.box').count(), 4);
  await exported(page, 'photo');
  assert.match(await page.locator('.result').textContent(), /4 black-outs checked/);
  step('a photo full of strong colours can be blacked out and saved');
  assert.deepEqual(problems, []);
  await context.close();
}

async function boxesTouch({ context, page, problems }) {
  page.setDefaultTimeout(4000);
  const failed = [];
  const part = async (what, run) => { try { await run(); } catch (e) { failed.push(`${what}: ${e.message.split('\n').slice(0, 4).join(' ')}`); } };
  await choose(page, 'Choose files', ['Lease agreement.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9');
  await cell(page, 'A2').tap();
  await page.evaluate(() => { window.widths = new Set(); const look = () => { if (!window.widths) return; const s = document.querySelector('.loupe .sheet'); if (s) window.widths.add(Math.round(s.getBoundingClientRect().width)); requestAnimationFrame(look); }; look(); });
  await page.locator('.hand').getByRole('button', { name: 'Black out' }).tap();
  const close = page.locator('.loupe');
  await close.locator('canvas.drawn').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => { const { size } = window.widths; window.widths = null; return size; }), 1, 'the page has its size from the first moment');
  const at = async (x, y) => { const b = await close.locator('.sheet').boundingBox(); return [b.x + b.width * x, b.y + y]; };
  await part('two taps for each of three close lines', async () => {
    for (const y of [150, 168, 186]) {
      await page.touchscreen.tap(...(await at(0.2, y)));
      await page.touchscreen.tap(...(await at(0.7, y + 12)));
    }
    const tops = await close.locator('.box').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top - document.querySelector('.loupe .sheet').getBoundingClientRect().top)));
    assert.deepEqual(tops.map((t, i) => Math.abs(t - [150, 168, 186][i]) <= 2), [true, true, true], `boxes at ${tops}`);
  });
  await part('two fingers may zoom between the first corner and the second', async () => {
    const cdp = await context.newCDPSession(page);
    const fingers = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await page.touchscreen.tap(...(await at(0.3, 400)));
    await fingers('touchStart', [150, 420]);
    await fingers('touchStart', [150, 420], [250, 420]);
    for (let i = 1; i <= 5; i++) await fingers('touchMove', [150 - i * 4, 420], [250 + i * 4, 420]);
    await fingers('touchEnd');
    const b = await close.locator('.sheet').boundingBox();
    await page.touchscreen.tap(b.x + b.width * 0.6, 470);
    assert.equal(await close.locator('.box').count(), 4);
    const made = await close.locator('.box').last().boundingBox();
    assert.ok(Math.abs(made.x - (b.x + b.width * 0.3)) < 3 && Math.abs(made.x + made.width - (b.x + b.width * 0.6)) < 3, 'from the first corner to the second');
    await page.getByRole('button', { name: 'Take this box off' }).tap();
    await page.keyboard.press('0');
  });
  await part('a finger picks a box and lets go of it', async () => {
    await close.getByRole('button', { name: 'Black out', exact: true }).tap();
    await page.touchscreen.tap(...(await at(0.4, 174)));
    await page.waitForTimeout(350);
    assert.match(await close.locator('.hint').textContent(), /Box 2 of 3/);
    await page.touchscreen.tap(...(await at(0.4, 300)));
    await page.waitForTimeout(350);
    assert.equal(await close.locator('.chosen').count(), 0);
  });
  await part('the job ticket opens and closes over the loupe', async () => {
    for (const size of [{ width: 390, height: 844 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(size);
      await page.getByRole('button', { name: /Job ticket/ }).tap();
      const room = () => close.locator('.view-close').evaluate((v) => v.clientHeight);
      for (let i = 0; i < 20 && (await room()) < 60; i++) await page.waitForTimeout(50);
      assert.ok((await room()) >= 60, `the page has ${await room()} px at ${size.width}`);
      await page.getByRole('button', { name: /Close ticket/ }).tap();
      await close.locator('.tools').waitFor();
    }
  });
  await part('sideways there is room for the page', async () => {
    await page.setViewportSize({ width: 667, height: 375 });
    await page.waitForTimeout(100);
    await close.getByRole('button', { name: 'Done' }).tap();
    await cell(page, 'A2').tap();
    assert.ok((await page.locator('.hand').boundingBox()).height <= 120, 'the bar for lifted pages leaves room for the table');
    await page.getByRole('button', { name: 'Look closer' }).tap();
    await close.locator('canvas.drawn').waitFor();
    const [sheet, view] = [await close.locator('.sheet').boundingBox(), await close.locator('.view-close').boundingBox()];
    assert.ok(sheet.width > view.width * 0.75, `the page is ${Math.round(sheet.width)} wide in ${Math.round(view.width)}`);
    assert.ok(sheet.x >= view.x && sheet.x + sheet.width <= view.x + view.width, 'and all of its width shows');
    await page.screenshot({ path: `${out}/loupe-sideways.png` });
  });
  assert.deepEqual(failed, []);
  step('phone: close lines, letting go of a box, the ticket over the loupe, and sideways');
  assert.deepEqual(problems, []);
  await context.close();
}

/** A largest size: presets, a size of one's own, a size that cannot be reached, and several files. */
async function sizes({ context, page, problems }) {
  page.setDefaultTimeout(8000);
  const wrong = [];
  const part = async (what, run) => { try { await run(); } catch (e) { wrong.push(`${what}: ${e.message.split('\n').slice(0, 6).join(' ')}`); } };
  const pick = (name) => page.getByRole('radio', { name, exact: true });
  const field = page.getByRole('textbox', { name: 'Largest size' });
  const unit = page.getByRole('combobox', { name: 'Unit' });
  const sentence = () => page.getByText(/no metadata\.$/).textContent();
  const result = () => page.locator('.result').innerText();
  const weight = (path) => readFileSync(path).length;
  await choose(page, 'Choose files', ['Flower bed.jpg']);
  await settled(page, 'A1');
  const [plain] = await exported(page, 'any');
  await part('a preset', async () => {
    assert.ok(weight(plain) > 400_000, 'the photo is large to begin with');
    await pick('200 KB').check({ force: true });
    assert.match(await sentence(), /under 200 KB/);
    const [file] = await exported(page, 'preset');
    assert.ok(weight(file) <= 200_000 && weight(file) > 80_000, `${weight(file)} bytes`);
    assert.match(await result(), /Under 200 KB\. 1 picture packed harder/);
  });
  await part('undo, redo and a reload', async () => {
    await page.locator('body').click({ position: { x: 700, y: 700 } });
    await keys(page, 'ControlOrMeta+z');
    assert.equal(await pick('Any').isChecked(), true);
    assert.doesNotMatch(await sentence(), /under/);
    await keys(page, 'ControlOrMeta+Shift+z');
    assert.equal(await pick('200 KB').isChecked(), true);
    await page.waitForTimeout(400);
    await page.reload();
    await settled(page, 'A1');
    assert.equal(await pick('200 KB').isChecked(), true);
  });
  await part('the arrow keys pick a preset', async () => {
    await pick('200 KB').focus();
    await keys(page, 'ArrowRight');
    assert.equal(await pick('2 MB').isChecked(), true);
    assert.match(await sentence(), /under 2 MB/);
    await keys(page, 'ArrowRight');
    assert.equal(await pick('Custom').isChecked(), true);
    assert.equal(await field.inputValue(), '500');
  });
  await part('a size of one\'s own, exported straight from the field', async () => {
    await field.fill('120');
    const [file] = await exported(page, 'own');
    assert.ok(weight(file) <= 120_000 && weight(file) > 50_000, `${weight(file)} bytes`);
    assert.equal(await active(page), 'Largest size');
  });
  await part('nonsense changes nothing, says so and holds the export back', async () => {
    await field.fill('small');
    await keys(page, 'Enter');
    assert.match(await page.locator('#size-unclear').textContent(), /still 120 KB/);
    await keys(page, 'ControlOrMeta+s');
    assert.match(await alert(page), /largest size is not clear/);
    assert.equal(await page.locator('.result, progress').count(), 0);
    await field.fill('1,5 MB');
    await keys(page, 'Enter');
    assert.equal(await page.locator('#size-unclear').count(), 0);
    assert.equal(await page.locator('.problems').count(), 0, 'nothing still asks for a clear size');
    assert.match(await sentence(), /under 1\.5 MB/);
    assert.deepEqual([await field.inputValue(), await unit.inputValue()], ['1.5', 'MB']);
  });
  await part('the unit menu always shows the limit in force', async () => {
    await field.fill('1500');
    await keys(page, 'Tab');
    await unit.selectOption('KB');
    assert.match(await sentence(), /under 1\.5 MB/);
    assert.deepEqual([await field.inputValue(), await unit.inputValue()], ['1.5', 'MB']);
    await field.fill('0.3');
    await unit.selectOption('KB');
    await unit.selectOption('MB');
    assert.match(await sentence(), /under 300 KB/);
    assert.deepEqual([await field.inputValue(), await unit.inputValue()], ['300', 'KB']);
    await unit.focus();
    await keys(page, 'ControlOrMeta+z');
    assert.match(await sentence(), /under 1\.5 MB/);
    assert.equal(await active(page), 'Unit');
    await keys(page, 'ControlOrMeta+Shift+z');
    assert.match(await sentence(), /under 300 KB/);
  });
  await part('a number and then its unit, by keyboard', async () => {
    // 5 KB would be too small, but the unit is still to come.
    await field.fill('5');
    await unit.selectOption('KB', { noWaitAfter: true });
    assert.equal(await page.locator('#size-unclear').count(), 1);
    await field.fill('5');
    await keys(page, 'Tab');
    assert.deepEqual([await active(page), await page.locator('#size-unclear').count()], ['Unit', 1]);
    await unit.selectOption('MB');
    assert.equal(await page.locator('#size-unclear').count(), 0);
    assert.match(await sentence(), /under 5 MB/);
    await cell(page, 'A1').focus();
    await field.fill('6');
    await keys(page, 'Tab');
    assert.equal(await active(page), 'Unit');
    // The other way round, the unit waits for its number.
    await unit.selectOption('KB');
    assert.deepEqual([await unit.inputValue(), await page.locator('#size-unclear').count()], ['KB', 1]);
    await field.fill('800');
    await keys(page, 'Tab');
    assert.equal(await active(page), 'Unit');
    assert.match(await sentence(), /under 800 KB/);
    assert.deepEqual([await field.inputValue(), await unit.inputValue(), await page.locator('#size-unclear').count()], ['800', 'KB', 0]);
    // Going on to the rest of the ticket works too, and does not end up on the page that had the keyboard last.
    await cell(page, 'A1').focus();
    await field.fill('900');
    await keys(page, 'Tab', 'Tab');
    assert.equal(await page.evaluate(() => document.activeElement.type), 'checkbox');
    assert.match(await sentence(), /under 900 KB/);
  });
  await part('a preset takes back what cannot be read', async () => {
    await field.fill('?');
    await pick('2 MB').check({ force: true });
    assert.equal(await page.locator('#size-unclear').count(), 0);
    assert.match(await sentence(), /under 2 MB/);
    await pick('Custom').check({ force: true });
  });
  await part('a size out of reach is never saved without asking', async () => {
    await field.fill('10 KB');
    let saved = 0;
    page.on('download', () => saved++);
    // Held down until the export is over. The same key saves a finished file, and here it must not.
    const anyway = page.getByRole('button', { name: 'Save anyway' });
    for (let i = 0; i < 300 && !(await anyway.count()); i++) await page.keyboard.down('ControlOrMeta').then(() => page.keyboard.down('s'));
    for (let i = 0; i < 5; i++) await page.keyboard.down('s');
    await page.keyboard.up('s');
    await page.keyboard.up('ControlOrMeta');
    await anyway.waitFor();
    assert.match(await result(), /Could not get under 10 KB\.[^]*Allow a larger size/);
    await page.waitForTimeout(300);
    assert.equal(saved, 0);
    await page.screenshot({ path: `${out}/size-missed.png` });
    await Promise.all([page.waitForEvent('download'), anyway.click()]);
    // With another size being typed, that file is out of date and cannot be pressed by mistake.
    await field.fill('30');
    assert.equal(await anyway.count(), 0);
    await page.getByRole('button', { name: 'Export PDF' }).waitFor();
  });
  await part('every file of a cut table gets its own limit', async () => {
    await choose(page, 'Add files', ['Lease agreement.pdf', 'Site photo.jpg']);
    await settled(page, 'A1 B1 B2 B3 B4 B5 B6 B7 B8 B9 C1');
    await cell(page, 'B1').focus();
    await keys(page, 'c');
    await cell(page, 'C1').focus();
    await keys(page, 'c');
    await field.fill('110 KB');
    await keys(page, 'Enter');
    assert.match(await sentence(), /3 PDFs, 11 pages, each under 110 KB/);
    const files = await exported(page, 'cut');
    assert.equal(files.length, 3);
    for (const file of files) assert.ok(weight(file) <= 110_000, `${file} has ${weight(file)} bytes`);
    assert.ok(files.some((file) => /Tj|TJ/.test(unpacked(file).toString('latin1'))), 'text stays text');
  });
  await part('a file that fails either check is never saved', async () => {
    let saved = 0;
    page.on('download', () => saved++);
    // Notes what the page asks its workers, and can give a check the file of another output.
    await page.evaluate(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (call, ...rest) {
        if (call.name === 'verify') {
          window.built.push(call.args[0]);
          if (window.mixUp === 'verify' && window.built.length === 2) call.args[0] = window.built[0];
        }
        if (call.name === 'compare' && window.mixUp === 'compare') call.args[1] = window.built[2];
        if (call.name) window.asked.push(call.name);
        return post.call(this, call, ...rest);
      };
    });
    let size = 109;
    const tried = async (mixUp) => {
      await page.evaluate((to) => ((window.mixUp = to), (window.built = []), (window.asked = [])), mixUp);
      saved = 0;
      // A table that is already exported is not exported once more.
      await field.fill(`${size--} KB`);
      await keys(page, 'ControlOrMeta+s');
      await page.locator('.result, .problems p').first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(1500);
      return [saved, await page.locator('.result').count(), (await page.locator('.problems p').allTextContents()).join(' '), await page.evaluate(() => window.asked.filter((name) => /verify|shrink|compare/.test(name)).join(' '))];
    };
    assert.deepEqual(await tried(null), [1, 1, '', 'verify verify verify shrink compare'], 'each file is checked, and a smaller one once more');
    const [first, ...none] = await tried('verify');
    assert.deepEqual([first, none[0], none[2]], [0, 0, 'verify verify']);
    assert.match(none[1], /failed its check, so it was not saved\./);
    const [second, ...neither] = await tried('compare');
    assert.deepEqual([second, neither[0], neither[2]], [0, 0, 'verify verify verify shrink compare']);
    assert.match(neither[1], /^The smaller version of .* failed its check, so nothing was saved\. Page 1 has a picture that does not look like the original\./);
    await page.evaluate(() => (window.mixUp = null));
  });
  await part('a change stops the second of two exports as well', async () => {
    let saved = 0;
    page.on('download', () => saved++);
    await field.fill('100 KB');
    await keys(page, 'ControlOrMeta+s');
    await page.locator('progress').waitFor();
    // The new size stops the first one with the same key that starts the second, so it comes to its end while that one runs.
    await field.evaluate((e) => (e.value = '90 KB'));
    await keys(page, 'ControlOrMeta+s');
    await page.locator('progress').waitFor();
    await page.waitForTimeout(150);
    assert.equal(await page.locator('progress').count(), 1, 'the second one is still running');
    await cell(page, 'A1').focus();
    await keys(page, 'r');
    assert.equal(await page.locator('progress').count(), 0);
    assert.match(await sentence(), /under 90 KB/);
    await page.waitForTimeout(3000);
    assert.deepEqual([saved, await page.locator('.result').count()], [0, 0]);
  });
  assert.deepEqual(wrong, []);
  step('a largest size: presets, one of your own, out of reach, and several files');
  assert.deepEqual(problems, []);
  await context.close();
}

async function sizesTouch({ context, page, problems }) {
  page.setDefaultTimeout(15_000);
  await choose(page, 'Choose files', ['Flower bed.jpg']);
  await settled(page, 'A1');
  await page.locator('[data-page]').tap();
  await page.locator('.hand').getByRole('button', { name: 'Black out' }).tap();
  const close = page.locator('.loupe');
  await close.locator('canvas.drawn').waitFor();
  const b = await close.locator('.sheet').boundingBox();
  await page.touchscreen.tap(b.x + b.width * 0.2, b.y + b.height * 0.3);
  await page.touchscreen.tap(b.x + b.width * 0.8, b.y + b.height * 0.4);
  await close.getByRole('button', { name: 'Done' }).tap();
  await page.getByRole('button', { name: 'Job ticket' }).tap();
  const choices = page.locator('.choices label');
  for (const box of await choices.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().toJSON()))) assert.ok(box.height >= 44 && box.width >= 44, `a target of ${box.width} by ${box.height}`);
  await choices.filter({ hasText: '200 KB' }).tap();
  assert.equal(await page.getByRole('radio', { name: '200 KB', exact: true }).isChecked(), true);
  const [file] = await exported(page, 'phone-size', () => page.getByRole('button', { name: 'Export PDF' }).tap());
  assert.ok(readFileSync(file).length <= 200_000);
  assert.match(await page.locator('.result').innerText(), /Under 200 KB[^]*1 black-out checked/);
  await choices.filter({ hasText: 'Custom' }).tap();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.querySelector('aside').scrollWidth > document.querySelector('aside').clientWidth), false, `nothing sticks out at ${width}`);
  }
  await page.screenshot({ path: `${out}/size-phone.png` });
  step('phone: a blacked-out photo made to fit 200 KB by touch');
  assert.deepEqual(problems, []);
  await context.close();
}

/** Keys and unsteady hands never change a page nobody meant. Every part is tried, so one fault does not hide the next. */
async function sure({ context, page, problems }) {
  const wrong = [];
  const same = (now, want, about) => { if (now !== want) wrong.push(`${about}: ${now} instead of ${want}`); };
  const gap = (name) => page.getByRole('button', { name: `Gap ${name}: cut or add files`, exact: true });
  const fresh = async (...names) => {
    if (await page.getByRole('button', { name: 'Clear all pages' }).count()) {
      await page.getByRole('button', { name: 'Clear all pages' }).click();
      const really = page.getByRole('button', { name: 'Clear all pages' });
      if (await really.count()) await really.click();
    }
    await choose(page, 'Choose files', names);
    await page.locator('canvas.drawn').first().waitFor();
    await page.locator('.home').waitFor({ state: 'detached' });
    await page.waitForTimeout(250);
  };
  const top = () => page.locator('.view').evaluate((v) => v.scrollTop);
  const all = 'A1 A2 A3 A4 A5 A6 A7 A8 A9';

  await fresh('Lease agreement.pdf');
  await cell(page, 'A3').focus();
  await gap('before page 6').click();
  await choose(page, 'Add files here', ['Site photo.jpg']);
  await page.waitForFunction(() => document.querySelectorAll('.sources li').length === 2);
  await page.waitForTimeout(250);
  const on = await page.evaluate(() => document.activeElement.querySelector('.label')?.textContent.replace(/\s/g, '') ?? document.activeElement.textContent.replace(/\s/g, ''));
  await keys(page, 'Delete');
  await page.waitForTimeout(250);
  same((await order(page)).includes(on), false, `Delete removes the page with the keyboard (${on})`);

  await fresh('Lease agreement.pdf');
  const [x, y, seventh] = await middle(cell(page, 'A7'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 7, y, { steps: 2 });
  await page.mouse.up();
  await keys(page, 'Shift+ArrowRight');
  same(await lifted(page), 'A7 A8', 'a range after an unsteady click');
  await keys(page, 'Escape');
  await cell(page, 'A2').click();
  await cell(page, 'A8').click();
  const [x8, y8] = await middle(cell(page, 'A8'));
  await page.mouse.move(x8, y8);
  await page.mouse.down();
  await page.mouse.move(x8 + 7, y8, { steps: 2 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  same(await order(page), all, 'an unsteady click on a lifted page');
  await keys(page, 'Escape');

  await cell(page, 'A2').click();
  await page.getByRole('button', { name: 'Place before page 6', exact: true }).click();
  await page.waitForTimeout(250);
  await keys(page, ' ', ' ');
  await page.waitForTimeout(250);
  same(await order(page), 'A1 A3 A4 A5 A2 A6 A7 A8 A9', 'Space twice after placing');
  await keys(page, 'ControlOrMeta+z');
  await page.waitForTimeout(250);
  await gap('before page 5').dblclick();
  await page.waitForTimeout(250);
  same(await order(page), all, 'a double click on a gap');
  await keys(page, 'Escape');

  await cell(page, 'A5').focus();
  await keys(page, 'c');
  await page.getByRole('button', { name: 'Join files' }).focus();
  await keys(page, 'Delete', 'r');
  await page.waitForTimeout(250);
  same(await order(page), 'A1 A2 A3 A4 / A5 A6 A7 A8 A9', 'Delete on Join files');
  same(await page.getByText('turned').count(), 0, 'pages turned from Join files');
  await keys(page, 'ControlOrMeta+a');
  await cell(page, 'A2').focus();
  await keys(page, 'm', 'Home', 'Enter');
  same(/cut: 1 file now/.test(await said(page)), true, 'says that a move took out a cut');

  await fresh('Lease agreement.pdf');
  await cell(page, 'A2').focus();
  await page.keyboard.down('Delete');
  for (let i = 0; i < 5; i++) await page.keyboard.down('Delete');
  await page.keyboard.up('Delete');
  await page.waitForTimeout(250);
  same(await order(page), 'A1 A3 A4 A5 A6 A7 A8 A9', 'holding Delete');

  await fresh('Long report.pdf');
  await page.locator('.view').click({ position: { x: 5, y: 5 } });
  await page.locator('.view').evaluate((v) => (v.scrollTop = 8000));
  await page.waitForTimeout(100);
  const before = (await inView(page))[0];
  await keys(page, 'Meta');
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.waitForTimeout(300);
  same((await top()) > 3000, true, `a new window size keeps page ${before} in sight (scrolled to ${await top()})`);
  await page.locator('.view').evaluate((v) => (v.scrollTop = 8000));
  await page.waitForTimeout(200);
  await keys(page, 'Meta');
  await choose(page, 'Add files', ['Site photo.jpg']);
  await page.waitForFunction(() => document.querySelectorAll('.sources li').length === 2);
  await page.waitForTimeout(250);
  same((await top()) > 3000, true, `a new file at the end leaves the view alone (scrolled to ${await top()})`);
  await page.getByRole('button', { name: /^Export/ }).dblclick();
  await page.waitForTimeout(50);
  same(await page.locator('progress, .result').count(), 1, 'a double click on Export still exports');
  await cell(page, 'A1').count();
  await keys(page, 'ControlOrMeta+z');
  same(/export was stopped/.test((await page.locator('.problems').count()) ? await alert(page) : ''), true, 'says that a change stopped the export');
  await page.locator('.problems button').click();

  await fresh('Lease agreement.pdf');
  await cell(page, 'A2').focus();
  await keys(page, 'm', 'End');
  await page.getByRole('button', { name: 'Duplicate', exact: true }).focus();
  await keys(page, 'Enter');
  await cell(page, 'A5').focus();
  await keys(page, 'Enter');
  await page.waitForTimeout(250);
  same(await order(page), `${all} A2`, 'a gap at the end stays at the end after copying');
  await fresh('Lease agreement.pdf');
  // An empty spot of the bar.
  await besideName(page);
  await page.evaluate(() => document.activeElement.blur());
  await keys(page, 'Backspace');
  await page.waitForTimeout(250);
  same(await order(page), all, 'Backspace while no page has the keyboard');
  same(/has the keyboard now/.test(await said(page)), true, 'says which page has the keyboard');
  await keys(page, 'Backspace');
  await page.waitForTimeout(250);
  same(await order(page), 'A2 A3 A4 A5 A6 A7 A8 A9', 'the second press counts');
  assert.deepEqual(wrong, []);
  assert.deepEqual(problems, []);
  step('keys and unsteady hands only change the page that is meant, and the view stays');
  await context.close();
}

/** A scan of a double page, cut in two by cropping: each half holds all of it. */
async function halves({ context, page, problems }) {
  await choose(page, 'Choose files', ['Double page.pdf']);
  await settled(page, 'A1 A2');
  await cell(page, 'A2').focus();
  await keys(page, 'c', 'ArrowLeft', 'l');
  await page.locator('.loupe canvas.drawn').waitFor();
  await keys(page, 'b', 'Enter', 'Escape', 'Escape', 'Escape');
  await settled(page, 'A1 / A2');
  const files = await exported(page, 'halves');
  assert.equal(files.length, 2);
  assert.ok(unpacked(`${samples}/Double page.pdf`).includes('HUSHWORD'));
  for (const file of files) assert.ok(!unpacked(file).includes('HUSHWORD'), `${file} holds the blacked-out words`);
  assert.match(await page.locator('.result').textContent(), /1 black-out checked.*Page A 2 was saved as a picture too/s);
  step('loupe: the other half of a scan cannot carry blacked-out words into a second file');
  assert.deepEqual(problems, []);
  await context.close();
}

async function loupeTouch({ context, page, problems }) {
  page.setDefaultTimeout(6000);
  const cdp = await context.newCDPSession(page);
  const fingers = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await choose(page, 'Choose files', ['Lease agreement.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9');
  await cell(page, 'A2').tap();
  await page.screenshot({ path: `${out}/loupe-phone-hand.png` });
  const bar = await page.locator('.hand').boundingBox();
  for (const button of await page.locator('.hand button').all()) {
    const box = await button.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.height >= 44, `${await button.textContent()} fits the phone`);
  }
  assert.ok(bar.height < 180);
  await page.getByRole('button', { name: 'Look closer' }).tap();
  const close = page.locator('.loupe');
  await close.locator('canvas.drawn').waitFor();
  const a = await close.locator('.sheet').boundingBox();
  const [cx, cy] = [a.x + a.width / 2, a.y + a.height / 2];
  await fingers('touchStart', [cx - 40, cy], [cx + 40, cy]);
  for (let i = 1; i <= 8; i++) await fingers('touchMove', [cx - 40 - i * 8, cy], [cx + 40 + i * 8, cy]);
  await fingers('touchEnd');
  const z = await close.locator('.sheet').boundingBox();
  assert.ok(z.width > a.width * 1.8, `two fingers zoom (${Math.round(a.width)} to ${Math.round(z.width)})`);
  assert.ok(Math.abs(z.x + z.width / 2 - cx) < 12, 'and the middle stays put');
  await fingers('touchStart', [200, 500]);
  for (let i = 1; i <= 10; i++) await fingers('touchMove', [200, 500 - i * 15]);
  await fingers('touchEnd');
  await page.waitForTimeout(300);
  assert.ok((await close.locator('.sheet').boundingBox()).y < z.y - 50, 'one finger scrolls without the pencil');
  assert.equal(await close.locator('.box').count(), 0);
  await close.getByRole('button', { name: 'Black out', exact: true }).tap();
  await fingers('touchStart', [100, 300]);
  for (let i = 1; i <= 10; i++) await fingers('touchMove', [100 + i * 15, 300 + i * 6]);
  await page.screenshot({ path: `${out}/loupe-phone-draw.png` });
  await fingers('touchEnd');
  assert.equal(await close.locator('.box').count(), 1, 'one finger draws with the pencil');
  const box = await close.locator('.box').boundingBox();
  assert.ok(Math.abs(box.width - 150) < 4 && Math.abs(box.height - 60) < 4 && Math.abs(box.x - 100) < 4, 'where the finger went');
  await fingers('touchStart', [100, 450]);
  await fingers('touchMove', [140, 470]);
  await fingers('touchStart', [140, 470], [260, 470]);
  await fingers('touchMove', [150, 470], [250, 470]);
  await fingers('touchEnd');
  assert.equal(await close.locator('.box').count(), 1, 'a second finger turns drawing into zooming');
  for (const button of await close.locator('button:not(.box)').all()) {
    const r = await button.boundingBox();
    assert.ok(r.width >= 44 && r.height >= 44 && r.x >= 0 && r.x + r.width <= 390, `${await button.textContent()} can be hit with a finger`);
  }
  await page.screenshot({ path: `${out}/loupe-phone.png` });
  step('phone: two fingers zoom, one scrolls or draws, and every button fits');
  assert.deepEqual(problems, []);
  await context.close();
}

/** The colour of one dot of the screen. */
async function shade(page, x, y) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' });
  const parts = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  return [...inflateSync(Buffer.concat(parts))].slice(1, 4);
}
/** The home screen is on its way out, and is held there. */
async function held(page) {
  await page.waitForFunction(() => document.querySelector('.home[inert]')?.getAnimations().some((m) => (m.pause(), true)));
  assert.ok(await page.locator('[data-page]').count(), 'the table is already there');
}
const letGo = (page) => page.evaluate(() => document.querySelector('.home').getAnimations().forEach((m) => m.finish()));

async function home({ context, page, problems }) {
  page.setDefaultTimeout(6000);
  const can = page.getByRole('list', { name: 'What it does' });
  assert.equal(await can.getByRole('listitem').count(), 12);
  const look = await page.getByRole('heading', { name: 'What it does' }).boundingBox();
  assert.ok(look.y > 600 && look.y + look.height <= 900, 'the headline has the first screen, and what follows looks in');
  // The toolkit for programmers is named in the menu, in a part of its own at the end and in the footer. Without an address it is not named at all.
  const dev = await page.locator('.home a', { hasText: /develop/i }).evaluateAll((all) => all.map((a) => [a.href, a.closest('header, footer, .build')?.localName]));
  if (dev.length) assert.deepEqual(dev, [[dev[0][0], 'header'], [dev[0][0], 'section'], [dev[0][0], 'footer']]);
  assert.doesNotMatch(await page.locator('.home .words, .home .can').allTextContents().then((all) => all.join(' ')), /develop|toolkit/i);
  step('home: one headline, twelve abilities, and developers in the menu, a part of their own and the footer');

  // A file that cannot be opened is answered in place, and the headline stays readable.
  const [wrong] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).click()]);
  await wrong.setFiles([{ name: 'notes.docx', mimeType: 'application/msword', buffer: Buffer.from('hello') }]);
  await page.locator('.home .problems').waitFor();
  assert.match(await alert(page), /notes\.docx/);
  const [headline, message] = [await page.getByRole('heading', { level: 2 }).boundingBox(), await page.locator('.problems').boundingBox()];
  assert.ok(message.y >= headline.y + headline.height, 'the message lies under the headline');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  assert.equal(await page.locator('.problems').count(), 0);
  assert.equal(await active(page), 'Choose files');

  // While it is lifted off, nothing may happen on the table that nobody can see yet.
  const fresh = 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1';
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Invoice 0419.pdf']);
  await held(page);
  assert.equal(await active(page), 'Page 1 of 10. Lease agreement.pdf, page 1', 'the keyboard is there at once');
  await keys(page, 'Delete', 'r', 'Enter', ' ');
  const spot = await page.locator('footer .main').boundingBox();
  await page.mouse.click(spot.x + 20, spot.y + 20);
  await page.mouse.click(250, 200);
  assert.equal(await order(page), fresh);
  assert.equal(await page.locator('.lifted, .result, progress').count(), 0);
  await letGo(page);
  await page.locator('.home').waitFor({ state: 'detached' });
  step('home: leaving it, keys and clicks do not reach the table underneath');

  // The first-use tip goes as soon as anything was done, and does not come back.
  assert.equal(await page.locator('.tip').count(), 1);
  await cell(page, 'A5').focus();
  await keys(page, 'c');
  assert.equal(await page.locator('.tip').count(), 0);
  await page.waitForTimeout(400);
  await page.reload();
  await settled(page, 'A1 A2 A3 A4 / A5 A6 A7 A8 A9 B1');
  assert.equal(await page.locator('.tip').count(), 0);
  step('the first-use tip goes after the first change and stays away');

  // A small window, or a normal one at twice the size.
  for (const [width, height] of [[640, 360], [667, 331], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    await page.locator('.view').evaluate((v) => v.scrollTo(0, 0));
    await cell(page, 'A1').focus();
    for (const key of ['End', 'ArrowUp', 'Home', 'ArrowDown', 'ArrowRight']) {
      await keys(page, key);
      await page.waitForTimeout(60);
      const [seen, view] = [await page.locator('[data-page]:focus .label').boundingBox(), await page.locator('.view').boundingBox()];
      assert.ok(seen.y >= view.y - 1 && seen.y + seen.height <= view.y + view.height + 1, `the name of the page with the keyboard is seen at ${width} x ${height} after ${key}`);
    }
    await keys(page, ' ');
    assert.ok((await page.locator('.hand').boundingBox()).height <= 72, `the bar for lifted pages is low at ${width} x ${height}`);
    await keys(page, 'Escape', 'l');
    await page.locator('.loupe canvas.drawn').waitFor();
    for (const name of ['Previous', 'Next', 'Zoom in', 'Black out']) assert.ok(await page.locator('.loupe').getByRole('button', { name, exact: true }).isVisible(), `${name} at ${width} x ${height}`);
    await page.screenshot({ path: `${out}/low-${width}.png` });
    await keys(page, 'Escape');
  }
  // Every button of the bar is whole, not cut off at an end nobody can see.
  for (const [width, height] of [[844, 390], [853, 413], [761, 480], [390, 400], [640, 360]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    await page.locator('.view').evaluate((v) => v.scrollTo(0, 0));
    await cell(page, 'A1').focus();
    await keys(page, ' ');
    const row = await page.locator('.hand div').boundingBox();
    for (const button of await page.locator('.hand button').all()) {
      // What makes a new PDF stands beside the row, or above it.
      const strip = await button.evaluate((b) => b.matches('.new')) ? await page.locator('.hand').boundingBox() : row;
      const b = await button.boundingBox();
      assert.ok(b.width >= 44 && b.height >= 44 && b.x >= strip.x - 1 && b.x + b.width <= strip.x + strip.width + 1, `${await button.textContent()} is whole at ${width} x ${height}`);
    }
    if (width < 761) {
      await page.getByRole('button', { name: 'Job ticket' }).click();
      await page.waitForTimeout(200);
      const covered = await page.evaluate(() => [...document.querySelectorAll('header button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }).map((b) => b.textContent));
      assert.deepEqual(covered, [], `nothing covers the header under an open ticket at ${width} x ${height}`);
      assert.ok((await page.locator('aside .body').boundingBox()).height > 150, 'the open ticket has room');
      await page.getByRole('button', { name: 'Close ticket' }).click();
    }
    await cell(page, 'A1').focus();
    await keys(page, 'Escape');
  }
  await page.getByRole('button', { name: 'Export 2 PDFs' }).click();
  await page.locator('.result').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/low-done.png` });
  const [save, result, ticket] = await Promise.all(['footer .main', '.result', 'aside'].map((s) => page.locator(s).boundingBox()));
  assert.ok(save.y >= 0 && save.y + save.height <= 360, 'the button that saves is on the screen');
  assert.ok(result.x + result.width <= save.x && ticket.height <= 120, 'the result stands beside it, and the pages stay in view');
  await page.getByRole('button', { name: 'Job ticket' }).click();
  await page.waitForTimeout(200);
  const [room, button] = [await page.locator('aside .body').boundingBox(), await page.locator('footer .main').boundingBox()];
  assert.ok(room.height > 90 && button.y + button.height <= 360, `with a result the open ticket still shows its choices (${room.height}) and its button`);
  step('a low window or twice the zoom keeps the tools, the page and its name in view');
  assert.deepEqual(problems, []);
  await context.close();
}

async function homeTouch({ context, page, problems }) {
  page.setDefaultTimeout(6000);
  for (const [width, height] of [[390, 844], [375, 667], [360, 780], [320, 568], [760, 360]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    await page.locator('.home').evaluate((h) => h.scrollTo(0, 0));
    for (const name of ['Choose files', 'Scan paper']) {
      const b = await page.getByRole('button', { name }).boundingBox();
      assert.ok(b.y >= 0 && b.y + b.height <= height && b.x >= 0 && b.x + b.width <= width, `${name} is on the first screen at ${width} x ${height}`);
    }
    // The lantern is there on every phone held upright, large enough to see, and no empty room above it.
    if (height > 480) {
      const [scene, head, words] = await Promise.all(['.scene svg', '.home header', '.home h2'].map((one) => page.locator(one).first().boundingBox()));
      assert.ok(scene.height >= 110 && scene.y - (head.y + head.height) < 40 && words.y - (scene.y + scene.height) < 40, `the lantern fills the room above the words at ${width} x ${height}`);
    }
    const middles = await page.locator('.home header svg, .home nav a:visible').evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; }));
    assert.ok(middles.length > 1 && Math.max(...middles) - Math.min(...middles) < 4, `the menu is in one row with the name at ${width}`);
    assert.ok(await page.locator('.home a:visible').filter({ hasText: 'evelopers' }).count(), `developers find their way at ${width}`);
    for (const link of await page.locator('.home a:visible').all()) {
      await link.scrollIntoViewIfNeeded();
      const b = await link.boundingBox();
      assert.ok(b.height >= 40 && b.x >= 0 && b.x + b.width <= width, `${await link.textContent()} is whole at ${width}`);
    }
    assert.equal(await page.locator('.home').evaluate((h) => h.scrollWidth), width, `nothing is wider than ${width}`);
    await page.locator('.home').evaluate((h) => h.scrollTo(0, 0));
  }
  // Phones come in every width, so the menu is looked at in all of them.
  const broken = [];
  for (let width = 320; width <= 620; width += 2) {
    await page.setViewportSize({ width, height: 780 });
    const [apart, over] = await page.locator('.home').evaluate((home) => {
      const all = [...home.querySelectorAll('header .word, nav a')].map((e) => e.getBoundingClientRect()).filter((b) => b.width);
      const middles = all.map((b) => (b.top + b.bottom) / 2);
      return [Math.max(...middles) - Math.min(...middles), Math.max(...all.map((b) => b.right)) - innerWidth];
    });
    if (apart > 4 || over > 0) broken.push(width);
  }
  assert.deepEqual(broken, [], 'widths at which the menu leaves its row beside the name');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${out}/home-phone.png` });
  await page.setViewportSize({ width: 320, height: 568 });
  const [wrong] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose files' }).tap()]);
  await wrong.setFiles([{ name: 'Scan_2026_12_25_Rental_agreement_signed_both_parties.pdf', mimeType: 'application/pdf', buffer: Buffer.from('hello') }]);
  await page.locator('.home .problems').waitFor();
  assert.equal(await page.locator('.home').evaluate((h) => h.scrollWidth), 320, 'a long file name does not make the screen wider');
  step('home on a phone: both buttons are on the first screen, and nothing is cut off');
  assert.deepEqual(problems, []);
  await context.close();
}

/** Files that come while something else is going on: before the last table is back, right after a bad one, from outside. */
async function arrive({ context, page, problems }) {
  page.setDefaultTimeout(8000);
  const give = async (files) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('ControlOrMeta+o')]);
    await chooser.setFiles(files);
  };
  const all = 'A1 A2 A3 A4 A5 A6 A7 A8 A9';
  const broken = (name) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('hello') });
  await choose(page, 'Choose files', ['Lease agreement.pdf']);
  await settled(page, all);
  await page.waitForTimeout(500);

  // A slow disk, and "Open with" as the browser hands it over to an installed app.
  await page.addInitScript(() => {
    const at = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function () {
      const real = at.call(this), late = { set onsuccess(f) { real.onsuccess = () => setTimeout(() => ((late.result = real.result), f({ target: late })), 1200); }, set onerror(f) {} };
      return late;
    };
    Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (use) => (window.launch = (name, bytes) => use({ files: [{ getFile: async () => new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name) }] })) } });
  });
  await page.reload({ waitUntil: 'commit' });
  await page.waitForFunction(() => document.querySelector('.app'));
  await give(`${samples}/Invoice 0419.pdf`);
  assert.equal(await order(page), '', 'the last table is not back yet');
  await settled(page, `${all} B1`);
  await page.waitForTimeout(400);
  await page.reload();
  await settled(page, `${all} B1`);
  step('a file chosen before the last table is back joins it, and both are kept');

  await give(broken('first.pdf'));
  await page.locator('.problems').waitFor();
  await give(`${samples}/Site photo.jpg`);
  await settled(page, `${all} B1 C1`);
  assert.match(await alert(page), /first\.pdf/, 'a new file straight after a bad one leaves its message');
  await page.waitForTimeout(5200);
  await give(`${samples}/Site photo.jpg`);
  await settled(page, `${all} B1 C1 D1`);
  assert.equal(await page.locator('.problems').count(), 0, 'later the message has been read');
  step('what went wrong with one file is still there when the next one comes');

  // Only pages near the view exist in the document, so files are counted in the ticket.
  const listed = (n) => page.waitForFunction((n) => document.querySelectorAll('.sources li').length === n, n);
  const outside = (name) => page.evaluate(([n, b]) => window.launch(n, b), [name, name === 'bad.pdf' ? 'aGVsbG8=' : readFileSync(`${samples}/${name}`).toString('base64')]);
  await page.setViewportSize({ width: 1000, height: 600 });
  await page.locator('.view').evaluate((v) => (v.scrollTop = 0));
  await outside('Site photo.jpg');
  await listed(5);
  await page.waitForTimeout(300);
  assert.ok((await inView(page)).includes(13), 'the page that was opened is in view');
  assert.match(await active(page), /^Page 13 of 13/);
  await outside('bad.pdf');
  await page.locator('.problems').waitFor();
  await page.waitForTimeout(5200);
  await outside('Site photo.jpg');
  await listed(6);
  assert.match(await alert(page), /bad\.pdf/, 'a file from outside never takes a message away');

  await cell(page, 'E1').focus();
  await keys(page, 'l');
  await page.locator('.loupe canvas.drawn').waitFor();
  await keys(page, 'b', 'ArrowRight', 'ArrowDown');
  await outside('Site photo.jpg');
  await listed(7);
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.loupe').count(), 1, 'a half-drawn box is not taken away');
  await outside('Invoice 0419.pdf');
  await page.locator('.reader').getByRole('button', { name: 'Close', exact: true }).click();
  assert.ok(await page.locator('.loupe :is(.draft, .corner)').count(), 'and it is still there after another file was read');
  await keys(page, 'Escape', 'Escape', 'Escape');
  await page.locator('.loupe').waitFor({ state: 'detached' });
  await cell(page, 'E1').focus();
  await keys(page, 'l');
  await page.locator('.loupe canvas.drawn').waitFor();
  await outside('Site photo.jpg');
  await page.locator('.loupe').waitFor({ state: 'detached' });
  await page.waitForTimeout(150);
  assert.match(await active(page), /^Page 16 of 16/, 'the page that was opened has the keyboard');
  assert.ok((await inView(page)).includes(16));
  step('a file opened from outside is shown, but never at the cost of a half-drawn box');
  assert.deepEqual(problems, []);
  await context.close();
}

/** What a new file cannot carry over is said before the export, where nobody can miss it. */
async function heed({ context, page, problems }) {
  page.setDefaultTimeout(6000);
  const lines = () => page.locator('.heed li').allTextContents().then((all) => all.map((t) => t.trim()));
  const SIGNED = 'Signed contract.pdf: its digital signature will not survive. Where it has to count, send the original file.';
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Signed contract.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2');
  assert.deepEqual(await lines(), [SIGNED]);
  assert.match(await said(page), /^Added 11 pages from 2 files\. Signed contract\.pdf: its digital signature will not survive\./, 'it is also spoken');
  assert.equal(await page.locator('aside section h2').first().textContent(), 'Before you export', 'it stands first in the ticket');
  await page.screenshot({ path: `${out}/heed.png` });

  // Only what the export touches counts, and undo brings the warning back.
  await cell(page, 'B1').click();
  await cell(page, 'B2').click();
  await keys(page, 'Delete');
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9');
  assert.deepEqual(await lines(), []);
  await keys(page, 'ControlOrMeta+z');
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2');
  assert.deepEqual(await lines(), [SIGNED]);
  step('what will be lost is said first in the ticket, and aloud');

  // A table kept by the version before this one did not know about the signature.
  await page.waitForTimeout(500);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('lantern-pdf', 1);
    request.onsuccess = () => {
      const store = request.result.transaction('recipe', 'readwrite').objectStore('recipe');
      store.get('now').onsuccess = ({ target }) => {
        for (const op of target.result.ops) for (const s of op.sources ?? []) s.facts = { formFields: s.name.startsWith('Signed'), bookmarks: false, signatures: false, attachments: false };
        store.put(target.result, 'now').onsuccess = () => (request.result.close(), resolve());
      };
      store.transaction.onerror = reject;
    };
  }));
  await page.reload();
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2');
  assert.deepEqual(await lines(), [SIGNED], 'an older table is looked at again');
  step('a table from an older version gets the same warnings');

  const more = async (...names) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), keys(page, 'ControlOrMeta+o')]);
    await chooser.setFiles(names.map((name) => (typeof name === 'string' ? { name, mimeType: 'application/pdf', buffer: readFileSync(`${samples}/${name}`) } : name)));
  };
  const book = readFileSync(`${samples}/Handbook.pdf`);
  const long = 'Handbook_for_new_colleagues_2026_final_version_with_all_the_annexes_and_translations.pdf';
  await more('Application form.pdf', { name: long, mimeType: 'application/pdf', buffer: book });
  await page.waitForFunction(() => document.querySelectorAll('.heed li').length === 3);
  assert.deepEqual((await lines()).slice(1), ['Application form.pdf: its form fields become part of the page, so they can no longer be filled in.', `${long}: its bookmarks are left behind.`]);
  const room = await page.locator('aside .body').evaluate((b) => b.scrollWidth - b.clientWidth);
  assert.equal(room, 0, 'a long name stays inside the ticket');
  await more('Handbook.pdf', { name: 'Atlas.pdf', mimeType: 'application/pdf', buffer: book });
  await page.waitForFunction(() => /^3 files/.test(document.querySelector('.heed li:last-child').textContent.trim()));
  assert.equal(await page.locator('.heed li').count(), 3);
  await page.setViewportSize({ width: 1000, height: 520 });
  await page.locator('.view').evaluate((v) => (v.scrollTop = 0));
  await page.waitForTimeout(150);
  const line = page.getByRole('button', { name: /^3 files: their bookmarks/ });
  await line.click();
  assert.match(await said(page), /^6 pages lifted/);
  await page.waitForTimeout(300);
  const seen = () => page.evaluate(() => {
    const top = document.querySelector('.view').getBoundingClientRect().top, bottom = document.querySelector('.hand')?.getBoundingClientRect().top ?? innerHeight;
    return [...document.querySelectorAll('.lifted[data-page], .lifted [data-page]')].filter((e) => { const b = e.getBoundingClientRect(); const middle = b.y + b.height / 2; return middle > top && middle < bottom; }).length;
  });
  assert.ok((await seen()) > 0, 'pressing the line shows which files are meant');
  assert.match(await active(page), /^3 files/, 'and leaves the keyboard on it');
  const at = await page.locator('.view').evaluate((v) => v.scrollTop);
  await keys(page, 'Escape');
  await line.click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.view').evaluate((v) => v.scrollTop), at, 'what is in view already does not jump');
  await keys(page, 'Escape');
  step('the same about several files is said once, and pressing it lifts their pages');
  assert.deepEqual(problems, []);
  await context.close();
}

async function heedTouch({ context, page, problems }) {
  page.setDefaultTimeout(6000);
  const pull = page.locator('.pull');
  await choose(page, 'Choose files', ['Lease agreement.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9');
  assert.equal((await pull.textContent()).trim(), 'Job ticket', 'nothing to warn about');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /^Add/ }).first().tap()]);
  await chooser.setFiles(['Signed contract.pdf', 'Application form.pdf'].map((n) => `${samples}/${n}`));
  await page.waitForFunction(() => /2 warnings/.test(document.querySelector('.pull').textContent));
  await page.screenshot({ path: `${out}/heed-phone.png` });
  for (const [width, height] of [[390, 844], [320, 568], [667, 375], [568, 320]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const [p, m] = [await pull.boundingBox(), await page.locator('footer .main').boundingBox()];
    assert.ok(p.x >= 0 && p.x + p.width <= width && p.height >= 44 && p.height < 60, `the closed ticket says it in one line at ${width}`);
    assert.ok(m.x + m.width <= width && m.y + m.height <= height, `and Export is on the screen at ${width}`);
    await page.screenshot({ path: `${out}/heed-${width}.png` });
    await pull.tap();
    const first = await page.locator('.heed li').first().boundingBox();
    const [body, foot] = [await page.locator('aside .body').boundingBox(), await page.locator('footer').boundingBox()];
    assert.ok(first.y >= body.y && first.y + first.height <= foot.y, `opening it shows the first warning at ${width}`);
    await page.screenshot({ path: `${out}/heed-${width}-open.png` });
    await pull.tap();
  }
  step('phone: the closed ticket says that there are warnings, and opening it shows them');

  // A small phone with the browser's bars, and a desktop at four times the zoom: what came out has to stay readable.
  const readable = async (what) => {
    for (const [width, height] of [[390, 844], [375, 460], [320, 460], [320, 340], [320, 256], [568, 320]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${out}/heed-${what}-${width}-${height}.png` });
      const [r, m, p] = await Promise.all(['.result', 'footer .main', '.pull'].map((s) => page.locator(s).boundingBox()));
      assert.ok(r.width >= 90 && r.height >= 40, `${what} at ${width} by ${height}: the result has room (${Math.round(r.width)} by ${Math.round(r.height)})`);
      assert.ok(m.x + m.width <= width && m.y + m.height <= height && m.height >= 44, `${what} at ${width} by ${height}: the button is on the screen`);
      assert.ok(p.width >= 44 && p.height >= 44 && p.x >= 0 && p.y >= 0, `${what} at ${width} by ${height}: the ticket can be opened`);
      assert.match(await pull.evaluate((b) => b.textContent.trim()), /^Job ticket, 2 warnings$/, 'and its name stays whole for a screen reader');
    }
    await page.setViewportSize({ width: 390, height: 844 });
  };
  await page.getByRole('button', { name: 'Export PDF' }).tap();
  await page.locator('.result').waitFor({ timeout: 15_000 });
  await readable('done');
  const [again] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Add files', exact: true }).tap()]);
  await again.setFiles(`${samples}/Flower bed.jpg`);
  await page.locator('.result').waitFor({ state: 'detached' });
  await pull.tap();
  await page.getByRole('radio', { name: 'Custom', exact: true }).check({ force: true });
  await page.getByRole('textbox').first().fill('10');
  await keys(page, 'Enter');
  await pull.tap();
  await page.getByRole('button', { name: 'Export PDF' }).tap();
  await page.locator('.result.missed').waitFor({ timeout: 12_000 });
  await readable('missed');
  step('phone: with warnings the result of an export stays readable, however small the window');
  assert.deepEqual(problems, []);
  await context.close();
}

let failed = false;
try {
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 };
  const wide = { viewport: { width: 1280, height: 900 } };
  const only = process.argv.slice(2);
  const walks = [[home, wide], [homeTouch, phone], [again, wide], [againTouch, phone], [arrive, wide], [heed, wide], [heedTouch, phone], [desk, { viewport: { width: 1280, height: 1000 } }], [touch, phone], [rough, wide], [kept, wide], [careful, wide], [far, phone], [calm, wide], [heard, wide], [steady, wide], [plain, phone], [loupe, wide], [loupeTouch, phone], [boxes, wide], [boxesTouch, phone], [photo, wide], [sizes, wide], [sizesTouch, phone], [halves, wide], [sure, wide], [reads, wide], [readsRough, wide], [readsBusy, wide], [readsTouch, phone], [locked, wide], [readerTools, wide], [readerToolsTouch, phone], [edits, wide], [editsFonts, wide], [editsOut, wide], [editsTouch, phone], [water, wide], [waterTouch, phone], [scan, wide], [scanRough, wide], [scanTouch, phone], [crops, wide], [cropsTouch, phone], [picks, wide], [picksTouch, phone], [numbers, wide], [numbersTouch, phone], [big, wide]];
  const tools = { out, choose, step, said, active, settled, order, cell, exported, alert };
  // These need the web, so they go before the server does.
  if (!only.length || only.includes('outside'))
    await outside(browsers[0], `http://localhost:${port}/`, tools).catch((e) => { failed = true; done.push(`FAIL outside: ${e.stack.split('\n').slice(0, 12).join('\n     ')}`); });
  if (!only.length || only.includes('editsFree'))
    await editsFree(await open(wide), tools).catch((e) => { failed = true; done.push(`FAIL editsFree: ${e.stack.split('\n').slice(0, 12).join('\n     ')}`); });
  if (existsSync('dist/developers') && (!only.length || only.includes('developers')))
    await developers(await open(wide), tools).catch((e) => { failed = true; done.push(`FAIL developers: ${e.stack.split('\n').slice(0, 12).join('\n     ')}`); });
  const chosen = await Promise.all(walks.filter(([walk]) => !only.length || only.includes(walk.name)).map(async ([walk, options]) => ({ walk, tab: await open(options) })));
  stop();
  for (const { tab } of chosen) {
    await tab.context.setOffline(true);
    await tab.page.reload();
  }
  let made;
  const one = async ({ walk, tab }) => {
    // A headless browser closes a picker at once while nobody listens, and a listener that comes with the press can be late.
    tab.page.on('filechooser', () => {});
    try {
      const files = await walk(tab, tools);
      if (walk === desk) made = files;
    } catch (e) { failed = true; done.push(`FAIL ${walk.name}: ${e.stack.split('\n').slice(0, 12).join('\n     ')}`); if (process.env.WALK_SHOT) await tab.page.screenshot({ path: `${out}/${walk.name}.png` }); }
  };
  // Some at a time. With all at once the computer is so busy that they wait too long.
  const go = async (some) => { const waiting = [...some]; await Promise.all(Array.from({ length: 5 }, async () => { for (let next = waiting.shift(); next; next = waiting.shift()) await one(next); })); };
  // Cropping is as heavy as scanning. Beside each other they wait for the computer until they give up.
  const later = [crops, cropsTouch, picks, picksTouch, numbers, numbersTouch];
  await go(chosen.filter(({ walk }) => walk !== big && !later.includes(walk)));
  await go(chosen.filter(({ walk }) => later.includes(walk)));
  // Alone, because it measures time.
  await go(chosen.filter(({ walk }) => walk === big));
  if (made) {
    const seen = JSON.parse(execFileSync('swift', ['scripts/pages.swift', ...made], { encoding: 'utf8' }));
    const flat = seen.map((pages) => pages.map((p) => `${p.text}${p.turn ? ` @${p.turn}` : ''}`));
    try {
      assert.deepEqual(flat, [
        ['Residential lease', ...[6, 5, 2, 3, 4, 7, 8, 9].map((n) => `${n}. Section ${n}`)],
        ['Invoice 0419 @90', 'Floor 2', 'Floor 3 @90', ''],
      ]);
      step('Apple PDFKit reads both exported files: right pages, right order, right turns');
    } catch (e) { failed = true; done.push(`FAIL export content\n${e.message}`); }
  }
  if (strangers.length) { failed = true; done.push(`FAIL asked for ${strangers.join(', ')}`); } else step('no request to anywhere else');
} finally {
  await Promise.all(browsers.map((b) => b.close()));
  stop();
}
console.log(done.join('\n'));
process.exit(failed ? 1 : 0);
