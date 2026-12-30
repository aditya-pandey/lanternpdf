// What stands around the pages: bars that go away, other files, the slider, chosen words, marks, sharing, downloads and paper. Run by `walk.mjs`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';

const samples = 'fixtures/out/samples';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const pick = async (page, name) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('ControlOrMeta+o')]);
  await chooser.setFiles(`${samples}/${name}`);
  await reading(page, name);
};
const reading = async (page, name) => {
  await page.locator('.reader h2', { hasText: name }).waitFor();
  await page.locator('.leaf.drawn').first().waitFor();
  await page.waitForTimeout(400);
};
const fromMenu = async (page, name) => {
  await button(page, 'More').click();
  await page.locator('.menu').getByRole('button', { name, exact: true }).click();
};
/** The bar and the pill, as far as they can be seen. */
const bars = (page) => page.evaluate(() => [document.querySelector('.reader > header').getBoundingClientRect().bottom > 1, getComputedStyle(document.querySelector('.goes')).opacity === '1']);
const line = (page, n, nth) => page.locator(`[data-leaf="${n}"] [data-at]`).nth(nth);
const kept = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('lantern-pdf-marks/')).flatMap((k) => JSON.parse(localStorage.getItem(k))));
/** The device's own windows cannot be pressed from here, so this notes what they are given. */
const stubs = () => {
  window.sent = [];
  navigator.canShare = () => true;
  navigator.share = async ({ files, text }) => void window.sent.push(files ? [files[0].name, files[0].type, files[0].size] : text);
  window.print = () => (window.printed = [...document.querySelectorAll('.sheets img')].map((i) => [i.naturalWidth, i.naturalHeight, i.complete]));
  window.showSaveFilePicker = undefined;
};
async function highlights(download) {
  const pdf = await PDFDocument.load(readFileSync(await download.path()), { updateMetadata: false });
  return pdf.getPages().flatMap((page, n) => (page.node.Annots()?.asArray() ?? []).map((ref) => pdf.context.lookup(ref)).filter((a) => a.get(PDFName.of('Subtype')) === PDFName.of('Highlight')).map((a) => [n + 1, a.lookup(PDFName.of('Contents')).decodeText()]));
}

export async function readerTools({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  await context.addInitScript(stubs);
  await page.reload();
  await button(page, 'Choose files').waitFor();
  await pick(page, 'Lease agreement.pdf');
  assert.deepEqual(await bars(page), [true, true]);
  await page.mouse.move(700, 400);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120), await page.waitForTimeout(40);
  await page.waitForTimeout(400);
  assert.deepEqual(await bars(page), [false, false], 'reading on, the page has the window for itself');
  assert.equal(await page.evaluate(() => document.elementFromPoint(640, 6).closest('header')), null);
  await page.mouse.move(700, 5);
  await page.waitForTimeout(400);
  assert.deepEqual(await bars(page), [true, true], 'the upper edge brings them back');
  for (let i = 0; i < 3; i++) await page.mouse.move(700, 400), await page.mouse.wheel(0, 120), await page.waitForTimeout(40);
  await page.waitForTimeout(300);
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(400);
  assert.deepEqual(await bars(page), [true, true], 'and so does scrolling up');
  step('the bars go away while somebody reads on, and come back');

  await pick(page, 'Harbour guide.pdf');
  await page.locator('.reader h2 button').click();
  assert.deepEqual(await page.locator('.menu .name').allTextContents(), ['Lease agreement.pdf'], 'the one that is open is not offered');
  await page.locator('.menu .name').click();
  await reading(page, 'Lease agreement.pdf');
  assert.ok((await page.locator('.scroll').evaluate((s) => s.scrollTop)) > 100, 'at the place where it was left');
  await page.locator('.reader h2 button').click();
  await page.locator('.menu .name', { hasText: 'Harbour' }).click();
  await reading(page, 'Harbour guide.pdf');
  step('from one file to another by its name, and each is where it was left');

  const handle = await page.locator('.handle').boundingBox();
  await page.mouse.move(handle.x + 34, handle.y + 24);
  await page.mouse.down();
  await page.mouse.move(handle.x + 34, handle.y + 330, { steps: 8 });
  await page.locator('.peek canvas').waitFor();
  const at = Number((await page.locator('.peek').textContent()).trim());
  assert.ok(at >= 4 && at <= 7, `the small picture says page ${at}`);
  await page.mouse.move(handle.x + 34, 2000, { steps: 4 });
  assert.equal((await page.locator('.peek').textContent()).trim(), '9');
  await page.mouse.move(handle.x + 34, 0, { steps: 4 });
  await page.mouse.up();
  await page.locator('.peek').waitFor({ state: 'detached' });
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.scroll').evaluate((s) => s.scrollTop), 0);
  step('the slider runs through the file and shows each page');

  const choose = async (nth, from, to) => {
    const box = await line(page, 0, nth).boundingBox();
    await page.mouse.move(box.x + box.width * from, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * to, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.locator('.chosen-menu').waitFor();
  };
  await choose(3, 0, 1.02);
  const words = await line(page, 0, 3).textContent();
  await button(page, 'Share these words').click();
  assert.deepEqual(await page.evaluate(() => window.sent), [words]);
  await button(page, 'Find these words').click();
  await page.waitForFunction(() => document.querySelector('.find .result')?.textContent === '1 of 1');
  await page.keyboard.press('Escape');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await choose(4, 0, 1.02);
  await page.locator('.chosen-menu').getByRole('button', { name: 'Copy' }).click();
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await line(page, 0, 4).textContent());
  assert.equal(await page.locator('.chosen-menu').count(), 0);
  step('chosen words can be copied, looked for and shared right beside them');

  await choose(2, 0, 1.02);
  await page.locator('.chosen-menu').getByRole('button', { name: 'Highlight' }).click();
  await button(page, 'Green').click();
  await button(page, 'Close the mark').click();
  assert.deepEqual((await kept(page)).map((m) => [m.index, m.colour, m.note]), [[0, 'green', '']]);
  await choose(5, 0, 1.02);
  await button(page, 'Add a note').click();
  await page.keyboard.type('Ask about the ferry');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.chosen-menu').count(), 0);
  assert.deepEqual((await kept(page)).map((m) => [m.colour, m.note]), [['green', ''], ['green', 'Ask about the ferry']], 'the last colour is used again');
  assert.equal(await page.locator('.marked i').count(), 2);
  assert.ok(!/harbour/i.test(await page.evaluate(() => JSON.stringify({ ...localStorage }))), 'no name of a file is kept');
  await page.locator('nav').getByRole('button', { name: 'Marks' }).click();
  assert.deepEqual(await page.locator('nav .note span').allTextContents(), [await line(page, 0, 2).textContent(), 'Ask about the ferry']);
  step('words can be marked in four colours, with a note, and the marks are listed');

  const [download] = await Promise.all([page.waitForEvent('download'), fromMenu(page, 'Download')]);
  assert.equal(download.suggestedFilename(), 'Harbour guide marked.pdf');
  assert.deepEqual(await highlights(download), [[1, ''], [1, 'Ask about the ferry']]);
  await page.evaluate(() => (window.sent = []));
  await button(page, 'Share').click();
  await page.waitForFunction(() => window.sent.length);
  const [[name, type, size]] = await page.evaluate(() => window.sent);
  assert.deepEqual([name, type], ['Harbour guide.pdf', 'application/pdf']);
  assert.ok(size > 1000);
  step('a download and a shared file carry the marks');

  await page.keyboard.press('ControlOrMeta+p');
  await page.waitForFunction(() => window.printed);
  const sheets = await page.evaluate(() => window.printed);
  assert.equal(sheets.length, 9);
  assert.ok(sheets.every(([w, h, done]) => done && w > 1200 && h > w), JSON.stringify(sheets[0]));
  // The browser's own paper: as many sheets as pages, and nothing of the app on them.
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  assert.equal(await page.locator('.sheets').count(), 0, 'nothing of it stays');
  await page.evaluate(() => (window.print = () => {}));
  await page.keyboard.press('ControlOrMeta+p');
  await page.waitForFunction(() => document.querySelectorAll('.sheets img').length === 9);
  await page.waitForTimeout(200);
  assert.equal((await PDFDocument.load(await page.pdf({ preferCSSPageSize: true }))).getPageCount(), 9);
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  step('printing gives one sheet for each page and nothing else');

  // Stopped and pressed again at once: one print, and nothing of the first one.
  await page.evaluate(() => (window.print = () => (window.prints = (window.prints ?? 0) + 1)));
  await page.keyboard.press('ControlOrMeta+p');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+p');
  await page.waitForFunction(() => window.prints);
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => [window.prints, document.querySelectorAll('.sheets').length, document.querySelectorAll('.sheets img').length]), [1, 1, 9]);
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));

  const ring = () => page.locator('.scroll').evaluate((s) => getComputedStyle(s).outlineStyle);
  assert.equal(await ring(), 'none', 'no line around the pages');
  // The keyboard finds the page number also while it is out of the way.
  await page.mouse.move(700, 400);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120), await page.waitForTimeout(40);
  await page.waitForTimeout(300);
  assert.deepEqual(await bars(page), [false, false]);
  for (let i = 0; i < 20 && !(await page.evaluate(() => !!document.activeElement.closest('.goes'))); i++) await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  assert.deepEqual(await bars(page), [true, true]);
  for (let i = 0; i < 20 && !(await page.evaluate(() => document.activeElement.matches('.scroll'))); i++) await page.keyboard.press('Shift+Tab');
  assert.equal(await ring(), 'solid', 'but for those who come with Tab');
  await page.keyboard.press('Home');
  await page.waitForTimeout(300);

  // Another window changes the marks of this file.
  const other = await context.newPage();
  await other.goto(page.url());
  await other.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('lantern-pdf-marks/'));
    const all = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify([...all, { ...all[0], id: 'other', from: 900, to: 903, note: 'theirs' }]));
  });
  await other.close();
  await page.waitForFunction(() => document.querySelectorAll('.marked i').length === 3);
  await page.locator('nav').getByRole('button', { name: 'Marks' }).click();
  await page.locator('nav .note', { hasText: 'theirs' }).click();
  await button(page, 'Remove the mark').click();
  assert.deepEqual((await kept(page)).map((m) => m.note), ['', 'Ask about the ferry']);
  step('two windows do not take away the marks of each other');

  // The marks are there when the same file is opened again, and go along to the table.
  await button(page, 'Home').click();
  await button(page, 'Choose files').waitFor();
  await page.waitForTimeout(500);
  await page.locator('.recent .file', { hasText: 'Harbour' }).click();
  await page.waitForFunction(() => document.querySelector('.reader') && !document.querySelector('.home'), null, { timeout: 1500 });
  await reading(page, 'Harbour guide.pdf');
  assert.equal(await page.locator('.marked i').count(), 2, 'they come back with the file');
  const mark = await page.locator('.marked i').nth(1).boundingBox();
  await page.mouse.click(mark.x + 30, mark.y + mark.height / 2);
  assert.equal(await page.getByRole('textbox', { name: 'Note' }).inputValue(), 'Ask about the ferry');
  await button(page, 'Remove the mark').click();
  assert.equal(await page.locator('.marked i').count(), 1);
  step('marks come back with their file, and can be changed and removed');

  await fromMenu(page, 'Full screen');
  await page.waitForFunction(() => document.fullscreenElement);
  await page.locator('.reader h2 button').click();
  await page.locator('.menu .name', { hasText: 'Lease' }).click();
  await reading(page, 'Lease agreement.pdf');
  assert.ok(await page.evaluate(() => !!document.fullscreenElement), 'and goes on with the next file');
  await button(page, 'Home').click();
  await page.waitForFunction(() => !document.fullscreenElement);
  step('full screen ends with the file');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function readerToolsTouch({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  await context.addInitScript(stubs);
  await page.reload();
  await button(page, 'Choose files').waitFor();
  const cdp = await context.newCDPSession(page);
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await pick(page, 'Harbour guide.pdf');
  // An empty part of the page, where no word is.
  await page.touchscreen.tap(300, 450);
  await page.waitForTimeout(450);
  assert.deepEqual(await bars(page), [false, false]);
  await page.touchscreen.tap(300, 450);
  await page.waitForTimeout(450);
  assert.deepEqual(await bars(page), [true, true]);
  const width = () => page.locator('.leaf').first().evaluate((l) => l.getBoundingClientRect().width);
  const before = await width();
  const twice = async () => { await page.touchscreen.tap(300, 450); await page.touchscreen.tap(300, 450); await page.waitForTimeout(600); };
  await twice();
  assert.ok((await width()) > before * 2, 'two taps come closer');
  await twice();
  assert.ok(Math.abs((await width()) - before) < 3, 'and go back');
  assert.deepEqual(await bars(page), [true, true], 'the bars stay as they were');
  step('one tap calls the bars or sends them away, two come closer');

  // Every width of phone, with everything in the bar and in the menu.
  await button(page, 'More').tap();
  // A button that was just pressed is on its way back to its full size.
  await page.waitForTimeout(200);
  for (const w of [320, 360, 390, 430]) {
    await page.setViewportSize({ width: w, height: 740 });
    await page.waitForTimeout(150);
    for (const one of await page.locator('.reader > header button, .menu button, .goes button').all()) {
      const box = await one.boundingBox();
      const what = await one.evaluate((e) => e.ariaLabel || e.textContent);
      assert.ok(box.x >= 0 && box.x + box.width <= w + 0.5 && box.width >= 40 && box.height >= 43.5, `${what} at ${w}: ${JSON.stringify(box)}`);
    }
  }
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  step('the bar and the menu fit on every phone');

  await page.evaluate(() => {
    document.querySelector('.scroll').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    const [a, b] = [...document.querySelectorAll('[data-leaf="0"] [data-at]')].slice(3, 5).map((s) => s.firstChild);
    getSelection().setBaseAndExtent(a, 0, b, 6);
  });
  await page.locator('.chosen-menu').waitFor();
  for (const w of [320, 390]) {
    await page.setViewportSize({ width: w, height: 844 });
    await page.waitForTimeout(250);
    const box = await page.locator('.chosen-menu').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= w, `the menu of the words fits at ${w}: ${JSON.stringify(box)}`);
  }
  await page.locator('.chosen-menu').getByRole('button', { name: 'Highlight' }).tap();
  await page.locator('.marked i').first().waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), '', 'the words are let go');
  await page.touchscreen.tap(300, 700);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.chosen-menu').count(), 0);
  const mark = await page.locator('.marked i').first().boundingBox();
  await page.touchscreen.tap(mark.x + 40, mark.y + mark.height / 2);
  await button(page, 'Remove the mark').tap();
  assert.equal(await page.locator('.marked i').count(), 0);
  // A note low on the page: the keyboard of the phone takes half the window, and the field stays.
  await page.evaluate(() => {
    const line = [...document.querySelectorAll('[data-leaf="0"] [data-at]')].at(-1).firstChild;
    getSelection().setBaseAndExtent(line, 0, line, 7);
  });
  await page.locator('.chosen-menu').waitFor();
  await button(page, 'Add a note').tap();
  await page.keyboard.type('low ');
  await page.setViewportSize({ width: 390, height: 300 });
  await page.waitForTimeout(400);
  await page.keyboard.type('down');
  const field = await page.getByRole('textbox', { name: 'Note' }).boundingBox();
  assert.ok(field.y >= 0 && field.y + field.height <= 300, JSON.stringify(field));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  assert.equal(await page.getByRole('textbox', { name: 'Note' }).inputValue(), 'low down');
  await button(page, 'Remove the mark').tap();
  // One tap closes a menu and nothing more.
  await button(page, 'More').tap();
  await page.touchscreen.tap(60, 760);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.menu').count(), 0);
  assert.deepEqual(await bars(page), [true, true]);
  step('words are marked and let go by touch, and a note stays when the keyboard comes');

  await touch('touchStart', [200, 600]);
  for (let y = 560; y > 100; y -= 40) await touch('touchMove', [200, y]);
  await touch('touchEnd');
  await page.waitForTimeout(500);
  assert.deepEqual(await bars(page), [false, false]);
  assert.deepEqual(problems, []);
  await context.close();
}
