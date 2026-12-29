// Changing the text of a PDF: writing, choosing, taking away, back and forth, downloading, and finding it all again. Run by `walk.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { degrees, PDFDocument, PDFName, rgb, StandardFonts } from '@cantoo/pdf-lib';

const samples = 'fixtures/out/samples';
const shots = process.env.WALK_SHOT ? 'fixtures/out/walk' : null;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/edit-${name}.png` }); };
const reading = async (page, name) => {
  await page.locator('.reader h2', { hasText: name }).waitFor();
  await page.locator('.leaf.drawn').first().waitFor();
  await page.waitForTimeout(300);
};
const pick = async (page, path) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser').catch(async (e) => { throw new Error(`${path}: ${await page.evaluate(() => JSON.stringify({ fields: document.querySelectorAll('input[type=file]').length, focus: document.hasFocus(), on: document.activeElement.className, dialog: document.querySelector('[role=dialog], dialog')?.textContent, reader: document.querySelector('.reader h2')?.textContent }))} ${e.message}`); }), page.keyboard.press('ControlOrMeta+o')]);
  await chooser.setFiles(path);
  await reading(page, path.split('/').at(-1));
};
const lines = (page, n = 0) => page.locator(`[data-sheet="${n}"] .line`).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label').replace('Change: ', '')));
const line = (page, words, n = 0) => page.locator(`[data-sheet="${n}"] .line${words && `[aria-label*="${words}"]`}`).first();
/** Waits until the page stands still again. */
const calm = (page) => page.waitForTimeout(250);
const note = (page) => page.locator('.note').textContent().then((t) => t.trim());
/** Dots of the picture of a page, to compare. */
const dots = (page, n = 0) => page.locator(`[data-leaf="${n}"] canvas`).first().evaluate((c) => { const { width, height } = c; return [width, height, ...c.getContext('2d').getImageData(0, 0, width, height).data]; });
function apart(a, b) {
  assert.deepEqual(a.slice(0, 2), b.slice(0, 2));
  let [top, bottom] = [Infinity, -1];
  for (let i = 2; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 12) { const y = Math.floor((i - 2) / 4 / a[0]); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  return { top: top / a[1], bottom: bottom / a[1] };
}
const keptEdits = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('lantern-pdf-edits/')).map((k) => JSON.parse(localStorage.getItem(k)).done.map((s) => s.change.text)).flat());

export async function edits({ context, page, problems }, { step, out }) {
  page.setDefaultTimeout(8000);
  await button(page, 'Choose files').waitFor();
  await pick(page, `${samples}/Lease agreement.pdf`);
  const before = await dots(page);
  await button(page, 'Edit text').click();
  await line(page, '').waitFor();
  const all = await lines(page);
  assert.ok(all.length > 3, all.join('|'));
  await shot(page, 'start');
  const words = all.find((l) => l.length > 12);
  const box = await line(page, words).boundingBox();
  await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);
  await page.keyboard.press('End');
  await page.keyboard.type(' and more', { delay: 25 });
  await calm(page);
  assert.ok((await lines(page)).includes(`${words} and more`), (await lines(page)).join('|'));
  await shot(page, 'typed');
  const now = apart(before, await dots(page));
  const sheet = await page.locator('[data-sheet="0"]').boundingBox();
  const at = (box.y + box.height / 2 - sheet.y) / sheet.height;
  assert.ok(now.top <= at && now.bottom >= at && now.bottom - now.top < (2 * box.height) / sheet.height, `only the line changed: ${JSON.stringify(now)} around ${at}`);
  step('a line follows what is typed, and nothing else on the page moves');

  await page.mouse.dblclick(box.x + 8, box.y + box.height / 2);
  await calm(page);
  assert.equal(await page.locator('.held').count(), 1);
  await shot(page, 'word');
  await page.keyboard.press('Backspace');
  await calm(page);
  const less = `${words.replace(/^\S+\s/, '')} and more`;
  assert.ok((await lines(page)).includes(less), (await lines(page)).join('|'));
  await page.keyboard.press('ControlOrMeta+z');
  await calm(page);
  assert.ok((await lines(page)).includes(`${words} and more`));
  step('a word is chosen with two clicks, taken away, and comes back');

  await button(page, 'Delete this line').click();
  await calm(page);
  assert.ok(!(await lines(page)).some((l) => l.includes(words)));
  await button(page, 'Undo').click();
  await calm(page);
  assert.ok((await lines(page)).includes(words));
  assert.deepEqual(apart(before, await dots(page)).bottom < 0, true, 'after undo the page is as it was, dot for dot');
  await button(page, 'Redo').click();
  await calm(page);
  assert.ok(!(await lines(page)).some((l) => l.includes(words)));
  step('a line goes away, and undo and redo work, dot for dot');

  // With the keyboard alone.
  await page.keyboard.press('ControlOrMeta+z');
  await calm(page);
  await line(page, words).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('!');
  await page.keyboard.press('ArrowDown');
  await calm(page);
  assert.notEqual(await page.locator('.field').inputValue(), `${words}!`, 'the next line is open');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await calm(page);
  assert.equal(await page.locator('.bar .done').count(), 0);
  assert.equal((await page.locator('.reader em').textContent()).trim(), 'Edited, not downloaded');
  await shot(page, 'done');
  step('all of it with the keyboard');

  await page.reload();
  await button(page, 'Choose files').waitFor();
  await pick(page, `${samples}/Lease agreement.pdf`);
  await page.locator('.reader em').waitFor();
  assert.deepEqual(await keptEdits(page), [`${words}!`]);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.bar.save').click()]);
  assert.equal(download.suggestedFilename(), 'Lease agreement edited.pdf');
  const path = `${out}/edited.pdf`;
  await download.saveAs(path);
  await calm(page);
  assert.equal((await page.locator('.reader em').textContent()).trim(), 'Edited');
  assert.equal((await PDFDocument.load(readFileSync(path))).getPageCount(), (await PDFDocument.load(readFileSync(`${samples}/Lease agreement.pdf`))).getPageCount());
  await pick(page, path);
  await button(page, 'Edit text').click();
  await line(page, '').waitFor();
  assert.ok((await lines(page)).includes(`${words}!`), 'the finished file has the new words');
  step('the changes are there the next day, and the finished file has them');

  await pick(page, `${samples}/Lease agreement.pdf`);
  await page.locator('.reader em').waitFor();
  await button(page, 'More').click();
  await button(page, 'Back to the original').click();
  await page.locator('.reader em').waitFor({ state: 'detached' });
  await calm(page);
  assert.ok(apart(before, await dots(page)).bottom < 0, 'the page is the old one');
  step('and there is a way back to the original');

  // Chosen words lead there too.
  const span = await page.locator('[data-leaf="0"] [data-at]').nth(1).boundingBox();
  await page.mouse.dblclick(span.x + 10, span.y + span.height / 2);
  await button(page, 'Change this text').click();
  await page.locator('.line.open').waitFor();
  await page.keyboard.press('Escape');
  step('chosen words can be changed right there');
  assert.deepEqual(problems, []);
  if (shots && existsSync('fixtures/edits')) {
    for (const name of ['invoice-arial-tint', 'flyer-futura-spaced', 'rotated-arial', 'columns-times-justified']) {
      await pick(page, `fixtures/edits/${name}.pdf`);
      await button(page, 'Edit text').click();
      await line(page, '').waitFor();
      const some = page.locator('[data-sheet="0"] .line:not(.stuck)');
      const b = await some.nth(Math.min(3, (await some.count()) - 1)).boundingBox();
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await page.keyboard.type('new ', { delay: 20 });
      await calm(page);
      await shot(page, name);
      writeFileSync(`${shots}/edit-${name}.txt`, `${await page.locator('.field').inputValue()}\n${(await page.locator('.note').count()) ? await note(page) : ''}`);
      await page.keyboard.press('Escape');
    }
  }
  await context.close();
}

/** Every way out of the reader takes the changed pages along, and so does another window. */
export async function editsOut({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  // The device's own windows cannot be pressed from here, so this notes what they are given.
  await page.evaluate(() => {
    window.sent = [];
    navigator.canShare = () => true;
    navigator.share = async ({ files }) => void window.sent.push([files[0].name, [...new Uint8Array(await files[0].arrayBuffer())]]);
    window.print = () => (window.printed = [...document.querySelectorAll('.sheets img')].map((i) => { const c = new OffscreenCanvas(i.naturalWidth, i.naturalHeight).getContext('2d'); c.drawImage(i, 0, 0); return [...c.getImageData(0, 0, i.naturalWidth, i.naturalHeight).data].reduce((dark, v, at) => dark + (at % 4 === 0 && v < 128 ? 1 : 0), 0); }));
  });
  const print = async () => {
    await page.evaluate(() => (window.printed = null));
    await page.keyboard.press('ControlOrMeta+p');
    await page.waitForFunction(() => window.printed);
    const ink = await page.evaluate(() => window.printed);
    await page.evaluate(() => dispatchEvent(new Event('afterprint')));
    return ink;
  };
  await button(page, 'Choose files').waitFor();
  await pick(page, `${samples}/Lease agreement.pdf`);
  const plain = await print();
  await button(page, 'Edit text').click();
  await line(page, '').waitFor();
  const words = (await lines(page)).find((l) => l.length > 12);
  const box = await line(page, words).boundingBox();
  await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);
  await page.keyboard.press('End');
  await page.keyboard.type(' and more', { delay: 20 });
  // At once, with the last letter hardly typed.
  await button(page, 'Share').click();
  await page.waitForFunction(() => window.sent.length);
  const [[name, bytes]] = await page.evaluate(() => window.sent);
  assert.equal(name, 'Lease agreement edited.pdf');
  writeFileSync('fixtures/out/walk/shared.pdf', Buffer.from(bytes));
  const { linesOf } = await import('../text/engine.js');
  assert.ok(linesOf(new Uint8Array(bytes), 0).some((l) => l.text === `${words} and more`), 'the last letter is in the shared file');
  step('a shared file has every letter, also when it is shared at once');

  await button(page, 'Done').click();
  const ink = await print();
  assert.equal(ink.length, plain.length);
  assert.ok(ink[0] > plain[0], `more ink on the changed page: ${ink} and ${plain}`);
  assert.deepEqual(ink.slice(1), plain.slice(1));
  step('paper shows the new words');

  const other = await context.newPage();
  other.setDefaultTimeout(8000);
  await other.goto('/');
  await button(other, 'Choose files').waitFor();
  await pick(other, `${samples}/Lease agreement.pdf`);
  await other.locator('.reader em').waitFor();
  await button(other, 'Edit text').click();
  await line(other, `${words} and more`).waitFor();
  await button(other, 'Undo').click();
  await line(other, words).waitFor();
  await page.locator('.reader em').waitFor({ state: 'detached' });
  await button(other, 'Redo').click();
  await page.locator('.reader em').waitFor();
  await other.close();
  step('another window with the same file follows');

  await page.locator('.reader .arrange').click();
  await page.locator('.reader').waitFor({ state: 'detached' });
  await button(page, 'Export').or(page.getByRole('button', { name: /^(Export|Make)/ })).first().click();
  const save = page.getByRole('button', { name: /^(Save|Download)/ }).first();
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
  assert.ok(linesOf(new Uint8Array(readFileSync(await download.path())), 0).some((l) => l.text === `${words} and more`), 'the exported file has them');
  step('pages taken to the table keep the new words, and so does what is made there');
  assert.deepEqual(problems, []);
  await context.close();
}

/** The very font of this computer, once the person allows it. Needs the samples, which are not in the public project. */
export async function editsFonts({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  if (!existsSync('fixtures/edits')) return;
  await button(page, 'Choose files').waitFor();
  await pick(page, 'fixtures/edits/letter-georgia.pdf');
  await button(page, 'Edit text').click();
  const has = await line(page, 'Ms Turner').boundingBox();
  await page.mouse.click(has.x + has.width - 1, has.y + has.height / 2);
  await page.keyboard.press('End');
  await page.keyboard.type(' JQX', { delay: 20 });
  await calm(page);
  assert.match(await note(page), /looks like Georgia/);
  const before = await dots(page);
  // The browser asks the person. Here the answer is given beforehand.
  await context.grantPermissions(['local-fonts']);
  await button(page, 'Use the fonts on this computer').click();
  await page.locator('.note').waitFor({ state: 'detached' });
  await calm(page);
  assert.ok(apart(before, await dots(page)).bottom > 0, 'the letters are other ones now');
  await shot(page, 'real-font');
  step('letters that a file lacks come from the very font of this computer');
  // There is no server here, so the free font cannot come. Nothing else may go wrong.
  assert.deepEqual(problems.filter((p) => !/^Failed to load resource/.test(p)), []);
  await context.close();
}

export async function editsTouch({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  await button(page, 'Choose files').waitFor();
  await pick(page, `${samples}/Lease agreement.pdf`);
  await button(page, 'More').tap();
  await page.locator('.menu').getByRole('button', { name: 'Edit text', exact: true }).tap();
  await line(page, '').waitFor();
  await page.waitForTimeout(400);
  await shot(page, 'phone');
  const words = (await lines(page)).find((l) => l.length > 12);
  const box = await line(page, words).boundingBox();
  await page.touchscreen.tap(box.x + box.width - 2, box.y + box.height / 2);
  await page.locator('.line.open').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.className.includes('field')), true, 'the keyboard of the phone is up');
  await page.keyboard.press('End');
  await page.keyboard.type(' now', { delay: 30 });
  await calm(page);
  assert.ok((await lines(page)).includes(`${words} now`));
  // The keyboard takes half the window.
  await page.setViewportSize({ width: 390, height: 440 });
  await page.waitForTimeout(500);
  await shot(page, 'phone-keyboard');
  const cursor = await page.locator('.cursor').boundingBox();
  const bar = await page.locator('.bar').boundingBox();
  assert.ok(cursor.y > 56 && cursor.y + cursor.height <= bar.y, `the cursor is in sight: ${cursor.y} above ${bar.y}`);
  for (const b of await page.locator('.bar button').all()) { const r = await b.boundingBox(); assert.ok(r.width >= 43.9 && r.height >= 43.9 && r.x >= 0 && r.x + r.width <= 390, JSON.stringify(r)); }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.bar .done').tap();
  await calm(page);
  await shot(page, 'phone-done');
  const names = (await page.locator('.reader > header').boundingBox()).width;
  assert.ok(names <= 390);
  step('phone: a line is changed by touch, in sight above the keyboard');
  assert.deepEqual(problems, []);
  await context.close();
}

/** A letter in Cambria that brings no letters of its own, as some programs write it. */
async function named() {
  const path = 'fixtures/out/Offer in Cambria.pdf';
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = pdf.context.register(pdf.context.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: 'Cambria', Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 126, Widths: Array.from({ length: 95 }, () => 520) }));
  page.node.set(PDFName.of('Resources'), pdf.context.obj({ Font: { F: font } }));
  page.node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.stream('BT /F 16 Tf 60 740 Td (Offer for the boat) Tj 0 -40 Td (Price 4500) Tj 0 -40 Td (Paid by the end of May) Tj ET')));
  writeFileSync(path, await pdf.save());
  return path;
}
/** Free fonts come from the web when a letter is needed, one by one, and then stay on the device. Goes before the server does. */
export async function editsFree({ context, page, problems }, { step, out }) {
  page.setDefaultTimeout(8000);
  const path = await named();
  const came = [];
  context.on('response', (r) => /\.ttf$/.test(r.url()) && !r.fromServiceWorker() && came.push(r.url().match(/([A-Z]\w+-[A-Z]\w+)-/)[1]));
  const stored = () => page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat().filter((u) => u.endsWith('.ttf')).map((u) => u.match(/([A-Z]\w+-[A-Z]\w+)-/)[1]).sort());
  const type = async (words) => {
    await button(page, 'Choose files').first().waitFor();
    await pick(page, path);
    await button(page, 'Edit text').click();
    const box = await line(page, 'Price').boundingBox();
    await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);
    await page.keyboard.press('End');
    await page.keyboard.type(words, { delay: 40 });
  };
  await page.reload();
  assert.deepEqual(await stored(), [], 'nobody loads a font beforehand');
  await type(' \u0159');
  await page.locator('.note', { hasText: 'Some letters come from Caladea, which looks like Cambria.' }).waitFor();
  assert.deepEqual([...new Set(came)], ['Caladea-Regular'], 'only the one that is needed');
  await page.keyboard.type(' \u20b9 9', { delay: 40 });
  await page.locator('.note', { hasText: 'Some letters come from' }).filter({ hasText: 'the closest font here to Cambria.' }).waitFor();
  await calm(page);
  assert.equal(new Set(came).size, 2, `${came}`);
  assert.ok((await lines(page)).includes('Price 4500 \u0159 \u20b9 9'));
  await shot(page, 'free-fonts');
  await page.keyboard.press('Escape');
  const [file] = await Promise.all([page.waitForEvent('download'), (async () => { await button(page, 'More').click(); await page.locator('.menu').getByRole('button', { name: /^Download/ }).click(); })()]);
  await file.saveAs(`${out}/free-fonts.pdf`);
  const inside = (await PDFDocument.load(readFileSync(`${out}/free-fonts.pdf`))).context.enumerateIndirectObjects().map(([, o]) => String(o)).join('');
  for (const name of new Set(came)) assert.match(inside, new RegExp(`\\+${name.split('-')[0]}`), `${name} is in the file`);
  assert.equal((await stored()).length, 2, 'they stay on the device');
  step('letters that no font of the file has come from free fonts, one by one, and are in the finished file');

  const before = await dots(page);
  await context.setOffline(true);
  await page.reload();
  await button(page, 'Choose files').first().waitFor();
  await pick(page, path);
  await button(page, 'Edit text').click();
  await line(page, '\u20b9 9').waitFor();
  await calm(page);
  assert.equal(apart(before, await dots(page)).top, Infinity, 'without a connection it looks the same');
  const box = await line(page, 'Offer for').boundingBox();
  await page.mouse.click(box.x + box.width - 1, box.y + box.height / 2);
  await page.keyboard.press('End');
  await page.keyboard.type(' \u0159', { delay: 40 });
  await calm(page);
  assert.ok((await lines(page)).includes('Offer for the boat \u0159'));
  step('and they are there the next day without a connection');
  assert.deepEqual(problems, []);
  await context.close();
}

/** A paper with a watermark over each page, as online tools make them. */
async function stamped() {
  const path = 'fixtures/out/Lease with watermark.pdf';
  const pdf = await PDFDocument.load(readFileSync(`${samples}/Lease agreement.pdf`));
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (const page of pdf.getPages()) page.drawText('SAMPLE COPY', { x: page.getWidth() * 0.18, y: page.getHeight() * 0.25, size: 62, font, rotate: degrees(50), opacity: 0.25, color: rgb(0.8, 0.1, 0.1) });
  writeFileSync(path, await pdf.save());
  return { path, count: pdf.getPageCount() };
}
const open = async (page, tap = false) => {
  await button(page, 'More')[tap ? 'tap' : 'click']();
  await page.locator('.menu').getByRole('button', { name: 'Remove watermark', exact: true })[tap ? 'tap' : 'click']();
  await page.locator('section[aria-label="Watermarks"] li').first().waitFor();
};

export async function water({ context, page, problems }, { step, out }) {
  page.setDefaultTimeout(8000);
  const { path, count } = await stamped();
  await button(page, 'Choose files').waitFor();
  await pick(page, `${samples}/Lease agreement.pdf`);
  const clean = await dots(page);
  await page.reload();
  await button(page, 'Choose files').first().waitFor();
  await pick(page, path);
  const before = await dots(page);
  assert.ok(apart(clean, before).bottom > 0, 'the watermark is there');
  await open(page);
  await page.waitForTimeout(300);
  await shot(page, 'water');
  const list = page.locator('section[aria-label="Watermarks"]');
  assert.match(await list.textContent(), new RegExp(`SAMPLE COPY.*On all ${count} pages.*For files you have the right to change`));
  assert.ok(await page.locator('[data-spots="0"] polygon').count() > 0, 'it lights up on the page');
  await button(page, 'Remove “SAMPLE COPY”').click();
  await page.locator('.note', { hasText: `Removed from ${count} pages.` }).waitFor();
  await page.waitForTimeout(600);
  assert.equal(apart(clean, await dots(page)).bottom, -1 / clean[1], 'the page is as it was before the watermark');
  assert.match(await list.textContent(), /No other watermark found/);
  await shot(page, 'water-off');
  step('a watermark is found, shown, and comes off every page without a trace');

  await button(page, 'Undo').click();
  await button(page, 'Remove “SAMPLE COPY”').waitFor();
  await page.waitForTimeout(600);
  assert.equal(apart(before, await dots(page)).bottom, -1 / clean[1], 'undo brings it back');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await page.waitForTimeout(800);
  assert.equal(apart(clean, await dots(page)).bottom, -1 / clean[1], 'and redo takes it off');
  // Something that is on one page alone, by a press on it.
  const sheet = page.locator('[data-spots="0"]');
  await button(page, 'Done').click();
  await button(page, 'Edit text').click();
  await line(page, '').waitFor();
  const words = (await lines(page)).find((l) => l.length > 12);
  const box = await line(page, words).boundingBox();
  await button(page, 'Done').click();
  await open(page).catch(() => {});
  await sheet.waitFor();
  assert.ok(!(await list.textContent()).includes('right to change'), 'said once');
  await page.mouse.click(box.x + 10, box.y + box.height / 2);
  await list.getByRole('button', { name: 'Not this one' }).waitFor();
  await shot(page, 'water-picked');
  assert.match(await list.textContent(), new RegExp(`${words.slice(0, 8)}`));
  await page.keyboard.press('Escape');
  assert.equal(await list.getByRole('button', { name: 'Not this one' }).count(), 0);
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  step('undo, redo, and picking something on the page itself');

  const [saved] = await Promise.all([page.waitForEvent('download'), button(page, 'Download edited PDF').click()]);
  assert.equal(saved.suggestedFilename(), 'Lease with watermark edited.pdf');
  const to = `${out ?? 'fixtures/out'}/water-off.pdf`;
  await saved.saveAs(to);
  assert.equal((await PDFDocument.load(readFileSync(to))).getPageCount(), count);
  await page.reload();
  await button(page, 'Choose files').first().waitFor();
  await pick(page, path);
  // The file is there at once, and the watermark goes a moment later.
  for (let i = 0; i < 30 && apart(clean, await dots(page)).bottom >= 0; i++) await page.waitForTimeout(200);
  assert.equal(apart(clean, await dots(page)).bottom, -1 / clean[1], 'still off after a reload');
  step('the finished file goes out, and the watermark stays off the next time');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function waterTouch({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  const { path, count } = await stamped();
  await button(page, 'Choose files').waitFor();
  await pick(page, path);
  await open(page, true);
  await page.waitForTimeout(400);
  await shot(page, 'water-phone');
  const list = page.locator('section[aria-label="Watermarks"]');
  const r = await list.boundingBox();
  assert.ok(r.x >= 0 && r.x + r.width <= 390, JSON.stringify(r));
  for (const b of await list.getByRole('button').all()) assert.ok((await b.boundingBox()).height >= 43.9);
  await button(page, 'Remove “SAMPLE COPY”').tap();
  await page.locator('.note', { hasText: `Removed from ${count} pages.` }).waitFor();
  await page.waitForTimeout(500);
  await shot(page, 'water-phone-off');
  await page.locator('.bar .done').tap();
  await button(page, 'Download edited PDF').waitFor();
  step('phone: a watermark comes off by touch');
  assert.deepEqual(problems, []);
  await context.close();
}
