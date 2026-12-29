// The part of the walk that reads. `walk.mjs` runs it and hands over its tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';

const samples = 'fixtures/out/samples';
/** Under the reader lies the table with a switch of its own. */
const toArrange = (page) => page.locator('.reader .arrange').click();
const fromMenu = async (page, name) => { await button(page, 'More').click(); await page.locator('.menu').getByRole('button', { name, exact: true }).click(); };
const toRead = (page) => page.locator('.app > header .switch').getByText('Read').click();
const pick = async (page, names) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('ControlOrMeta+o')]);
  await chooser.setFiles(names.map((n) => `${samples}/${n}`));
};
const button = (page, name) => page.getByRole('button', { name, exact: true });
/** The page that is being read, once the home screen has gone. */
const pill = (page, want) => page.waitForFunction((want) => !document.querySelector('.home') && document.querySelector('button.number')?.textContent.trim().replace('Page ', '') === want, want);
const rested = (page) => page.waitForTimeout(260);
const drawn = (page, n) => page.locator(`[data-leaf="${n}"].drawn`).waitFor();
const words = (page, n) => page.locator(`[data-leaf="${n}"] [data-at]`).first().waitFor();
const find = async (page, text, want) => {
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type(text);
  await page.waitForFunction((want) => document.querySelector('.find .result')?.textContent === want, want);
};
/** What Copy would put on the clipboard, asked for the way the browser asks. */
const copied = (page) => page.evaluate(() => {
  const data = new DataTransfer();
  const event = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return data.getData('text/plain');
});
/** Share of dark dots in a part of the screen. */
async function ink(page, { x, y, width, height }) {
  const { data } = jpeg.decode(await page.screenshot({ type: 'jpeg', quality: 100, clip: { x, y, width, height } }));
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 300) dark++;
  return dark / (data.length / 4);
}
const place = (page) => page.evaluate(() => document.querySelector('.scroll').scrollTop);

export async function reads({ page, problems, context }, { choose, step, said, active, settled, order }) {
  page.setDefaultTimeout(8000);
  await page.getByRole('button', { name: 'Choose files' }).waitFor();
  await pick(page, ['Harbour guide.pdf']);
  await pill(page, '1 of 9');
  await drawn(page, 0);
  assert.equal(await order(page), '', 'nothing is on the table');
  assert.equal(await page.locator('.home').count(), 0);
  assert.match(await active(page), /^Pages$/, 'the keyboard is on the pages');
  step('one PDF opens to be read, and nothing is put on the table');

  assert.deepEqual(await page.locator('nav .chapter').allTextContents(), ['Welcome 1', 'Boats – old & new 2', 'Ropes 3', 'The lighthouse 4', 'Leaving 5'].map((t) => t.replace(/ (\d)$/, '$1')));
  await page.getByRole('button', { name: /The lighthouse/ }).click();
  await pill(page, '4 of 9');
  await rested(page);
  const line = page.locator('[data-leaf="3"] [data-at]').filter({ hasText: 'The lighthouse stands here' });
  await line.waitFor();
  const [view, at] = [await page.locator('.scroll').boundingBox(), await line.boundingBox()];
  assert.ok(at.y > view.y && at.y < view.y + 184, `the chapter starts near the top, not ${at.y - view.y} below it`);
  step('a chapter leads to its place on the page');

  await find(page, 'LIGHTHOUSE', '2 of 2');
  assert.equal(await page.locator('[data-leaf="3"] .now').count(), 1, 'the nearest one after this page comes first');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.find .result').textContent === '1 of 2');
  await page.locator('[data-leaf="0"] .now').waitFor();
  await page.keyboard.press('Shift+Enter');
  await page.locator('[data-leaf="3"] .now').waitFor();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('zebra');
  await page.waitForFunction(() => document.querySelector('.find .result').textContent === 'Not found');
  // In high contrast a mark in the colour of ink would look like a black-out.
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('tides');
  await page.locator('.hits i').first().waitFor();
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ forcedColors: 'active', colorScheme });
    assert.equal(await page.locator('.hits i').first().evaluate((i) => getComputedStyle(i).backgroundColor), 'rgb(255, 201, 31)');
  }
  await page.emulateMedia({ forcedColors: 'none', colorScheme: 'light' });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.find').count(), 0);
  assert.match(await active(page), /^Pages$/);
  step('search finds words on every page, steps round, and says when there are none');

  await page.keyboard.press('Home');
  await pill(page, '1 of 9');
  await rested(page);
  await words(page, 0);
  const where = async (text) => { const b = await page.locator('[data-leaf="0"] [data-at]').filter({ hasText: text }).first().boundingBox(); return b; };
  const first = await where('Line 1 of page 1');
  for (const share of [0.68, 0.7, 0.72, 0.74]) {
    await page.mouse.dblclick(first.x + first.width * share, first.y + first.height / 2);
    assert.equal(await copied(page), 'tides', 'two clicks take a word');
    await page.waitForTimeout(450);
  }
  await page.mouse.click(first.x + first.width * 0.5, first.y + first.height / 2, { clickCount: 3 });
  assert.equal((await copied(page)).trim(), 'Line 1 of page 1 tells of boats, tides and rope.');
  const third = await where('Line 3 of page 1');
  await page.mouse.move(first.x + 1, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + third.width + 30, third.y + third.height / 2, { steps: 6 });
  await page.mouse.up();
  assert.equal(await copied(page), [1, 2, 3].map((n) => `Line ${n} of page 1 tells of boats, tides and rope.`).join('\n'));
  assert.match(await page.evaluate(() => getSelection().toString()), /Line 1 of page 1/, 'the browser knows it too, so its own menu can copy');
  const shades = await page.locator('.chosen i').count();
  assert.equal(shades, 3);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.chosen i').count(), 0);
  step('words are chosen by the letter, the word and the line, and copied as they read');

  // From one page to a far one, whose first page has long left the document.
  await page.mouse.click(first.x + 1, first.y + first.height / 2);
  await page.keyboard.press('End');
  await pill(page, '9 of 9');
  await rested(page);
  await words(page, 8);
  assert.equal(await page.locator('[data-leaf="0"]').count(), 0);
  // Out from under the bar.
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, -120);
  await rested(page);
  const last = await page.locator('[data-leaf="8"] [data-at]').filter({ hasText: 'Line 11 of page 9' }).boundingBox();
  await page.keyboard.down('Shift');
  await page.mouse.click(last.x + last.width - 1, last.y + last.height / 2);
  await page.keyboard.up('Shift');
  await page.waitForFunction(() => document.querySelectorAll('.chosen i').length > 1);
  await page.waitForTimeout(500);
  const long = await copied(page);
  assert.match(long, /^Line 1 of page 1/);
  assert.match(long, /Line 11 of page 9 tells of boats, tides and rope\.?$/);
  for (let n = 1; n < 9; n++) assert.ok(long.includes(`Line 12 of page ${n} `), `page ${n} is in it`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+a');
  await page.waitForTimeout(400);
  assert.match(await copied(page), /^Harbour guide[\s\S]*Line 12 of page 9 tells of boats, tides and rope\.\s*$/);
  await page.keyboard.press('Escape');
  step('a choice over many pages is copied whole, also where pages have left the screen');

  await page.keyboard.press('Home');
  await pill(page, '1 of 9');
  await rested(page);
  await page.getByRole('link', { name: 'Go to page 4' }).click();
  await pill(page, '4 of 9');
  await page.getByRole('button', { name: 'Back to page 1' }).click();
  await pill(page, '1 of 9');
  await page.waitForTimeout(300);
  const links = await page.locator('[data-leaf="0"] a').evaluateAll((all) => all.map((a) => [a.getAttribute('href'), a.target, a.rel]));
  assert.deepEqual(links, [['#page-4', '', 'noreferrer'], ['https://example.org/boats?a=1&b=2', '_blank', 'noreferrer'], ['mailto:harbour@example.org', '_blank', 'noreferrer'], ['http://www.example.org/tides', '_blank', 'noreferrer']]);
  step('links inside the file lead there and back, web links open outside, scripts and files do not');

  const sheet = async () => page.locator('.leaf').first().boundingBox();
  await fromMenu(page, 'Fit to width');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.ok((await sheet()).width > (await page.locator('.scroll').evaluate((s) => s.clientWidth)) - 60, 'Fit fills the width');
  const crisp = await page.locator('[data-leaf="0"] canvas').first().evaluate((c) => [c.width, Math.round(c.getBoundingClientRect().width * devicePixelRatio)]);
  assert.equal(crisp[0], crisp[1], 'one dot of the picture for each dot of the screen');
  const wheel = async (times, by) => {
    await page.keyboard.down('Control');
    for (let i = 0; i < times; i++) await page.mouse.wheel(0, by);
    await page.keyboard.up('Control');
    await page.waitForTimeout(500);
  };
  const before = await where('Line 7 of page 1');
  // Whole pixels, because that is what a wheel tells.
  const spot = [Math.round(before.x + before.width * 0.7), Math.round(before.y + before.height / 2)];
  const [across, down] = [(spot[0] - before.x) / before.width, (spot[1] - before.y) / before.height];
  await page.mouse.move(...spot);
  await wheel(12, -40);
  const now = await where('Line 7 of page 1');
  assert.ok(now.width > before.width * 2.5, 'it became larger');
  assert.ok(Math.abs(now.x + now.width * across - spot[0]) < 2 && Math.abs(now.y + now.height * down - spot[1]) < 2, `the point under the pointer stays: ${JSON.stringify([spot, now])}`);
  // Far beyond what one picture can hold, the part on the screen has one dot for each dot too.
  await wheel(14, -40);
  await page.locator('[data-leaf="0"] canvas.close:not([hidden])').waitFor();
  const close = await page.locator('[data-leaf="0"] canvas.close').evaluate((c) => [c.width, c.getBoundingClientRect().width * devicePixelRatio]);
  assert.ok(Math.abs(close[0] - close[1]) < 2, `the enlarged part is sharp: ${close}`);
  await wheel(40, 40);
  assert.ok((await sheet()).width < 500, 'and small again');
  await page.keyboard.press('0');
  await page.waitForTimeout(300);
  step('zoom keeps what is under the pointer in place, and pages stay sharp at every size');

  await button(page, 'Page 1 of 9. Go to another page').click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await pill(page, '7 of 9');
  await page.waitForTimeout(900);
  await button(page, 'Home').click();
  await page.getByRole('button', { name: 'Choose files' }).waitFor();
  await page.waitForTimeout(500);
  await pick(page, ['Harbour guide.pdf']);
  await pill(page, '7 of 9');
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  assert.ok(!/harbour|guide/i.test(stored), 'no name of a file is kept');
  step('a file opens again where reading stopped, and its name is not kept');

  await fromMenu(page, 'Dark pages');
  await page.waitForTimeout(400);
  await drawn(page, 6);
  const leaf = await page.locator('[data-leaf="6"]').boundingBox();
  assert.ok((await ink(page, { x: leaf.x + 10, y: leaf.y + 10, width: 60, height: 40 })) > 0.99, 'the paper is dark');
  await fromMenu(page, 'Dark pages');
  await page.waitForTimeout(300);
  assert.equal(await ink(page, { x: leaf.x + 10, y: leaf.y + 10, width: 60, height: 40 }), 0);
  step('dark pages come and go');

  await toArrange(page);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9');
  assert.match(await active(page), /page 7/, 'the page that was read is the one to work on');
  await page.keyboard.press('Delete');
  await settled(page, 'A1 A2 A3 A4 A5 A6 A8 A9');
  await toRead(page);
  await pill(page, '7 of 8');
  await page.locator('nav .chapter').first().waitFor();
  assert.deepEqual((await page.locator('nav .chapter').allTextContents()).at(-1), 'Leaving5');
  await toArrange(page);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A8 A9');
  assert.match(await active(page), /page 8/);
  step('Arrange puts the file on the table at the same page, and Read reads the table');

  await pick(page, ['Turned pages.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A8 A9 B1 B2 B3 B4 B5 B6');
  step('with pages on the table, one more PDF joins them');
  assert.deepEqual(problems, []);
  await context.close();
}

/** Turned and cropped pages, black boxes, scans, thousands of pages, and files that come one upon the other. */
export async function readsRough({ page, problems, context }, { step, said, settled }) {
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (use) => (window.launch = (files) => use({ files: files.map(([name, bytes]) => ({ getFile: async () => new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name) })) })) } }));
  await page.reload();
  const outside = (...names) => page.evaluate((all) => window.launch(all), names.map((n) => [n, readFileSync(`${samples}/${n}`).toString('base64')]));
  await page.getByRole('button', { name: 'Choose files' }).waitFor();
  await outside('Turned pages.pdf');
  await pill(page, '1 of 6');

  const onLetters = async (of) => {
    for (let i = 0; i < of; i++) {
      await page.locator('.now').waitFor();
      await rested(page);
      const box = await page.locator('.now').boundingBox();
      await page.evaluate(() => { const bare = new CSSStyleSheet(); bare.replaceSync('.hits, .now, .finder, .foot { visibility: hidden }'); document.adoptedStyleSheets = [bare]; });
      const inside = await ink(page, box);
      const grown = { x: box.x - 3, y: box.y - 3, width: box.width + 6, height: box.height + 6 };
      const around = (await ink(page, grown)) * grown.width * grown.height - inside * box.width * box.height;
      await page.evaluate(() => (document.adoptedStyleSheets = []));
      assert.ok(inside > 0.06, `letters are inside the found box, place ${i + 1}: ${inside}`);
      assert.ok(around < 24, `and not cut by it, place ${i + 1}: ${around} dots outside`);
      await page.keyboard.press('Enter');
    }
  };
  await find(page, 'harbour', '1 of 6');
  await onLetters(6);
  await page.keyboard.press('Escape');
  step('found words lie on their letters, on turned and cropped pages too');

  // The same pages, turned once more on the table, with a box over one of the words.
  await page.keyboard.press('Home');
  await toArrange(page);
  await settled(page, 'A1 A2 A3 A4 A5 A6');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('r');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await toRead(page);
  await pill(page, '1 of 6');
  await find(page, 'harbour', '1 of 6');
  await onLetters(6);
  await page.keyboard.press('Escape');
  step('and on pages that were turned on the table');

  await toArrange(page);
  await page.keyboard.press('Home');
  await page.keyboard.press('l');
  await page.locator('.loupe').waitFor();
  await page.keyboard.press('b');
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowUp');
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 60; i++) await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < 90; i++) await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await toRead(page);
  await page.locator('.reader').waitFor();
  await find(page, 'harbour', '1 of 5');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+a');
  await page.waitForTimeout(400);
  assert.equal((await copied(page)).match(/Quiet/g).length, 5, 'the covered page gives nothing away');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  if (!(await page.locator('nav').count())) await button(page, 'Contents').click();
  await page.locator('nav .page canvas[data-drawn]').first().waitFor();
  for (const forcedColors of ['none', 'active']) {
    await page.emulateMedia({ forcedColors });
    await page.waitForTimeout(150);
    const [small, large] = [await page.locator('nav .page').first().locator('.mark').boundingBox(), await page.locator('[data-leaf="0"] .mark').boundingBox()];
    const [sheet, whole] = [await page.locator('nav .page canvas').first().boundingBox(), await page.locator('[data-leaf="0"]').boundingBox()];
    for (const [a, b] of [['x', 'width'], ['y', 'height']]) assert.ok(Math.abs((small[a] - sheet[a]) / sheet[b] - (large[a] - whole[a]) / whole[b]) < 0.03, 'the box lies on the small picture where it lies on the page');
    for (const box of [small, large]) assert.ok((await ink(page, { x: box.x + 2, y: box.y + 2, width: box.width - 4, height: box.height - 4 })) > 0.99, 'and it is black, in high contrast too');
  }
  await page.emulateMedia({ forcedColors: 'none' });
  await toArrange(page);
  step('what lies under a black box cannot be found, copied or seen, not even on the small pictures');

  // Opened from outside while a table is there: it is read, and the table stays.
  await outside('Old letter.pdf');
  await page.locator('.reader').waitFor();
  await pill(page, '1 of 2');
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('anything');
  await page.waitForFunction(() => /picture/.test(document.querySelector('.find p')?.textContent ?? ''));
  assert.equal(await page.locator('.find .result').textContent(), '');
  await page.keyboard.press('Escape');
  const paper = await page.locator('[data-leaf="0"]').boundingBox();
  await page.mouse.move(paper.x + 200, paper.y + 200);
  await page.mouse.down();
  await page.mouse.move(paper.x + 300, paper.y + 260, { steps: 4 });
  await page.mouse.up();
  await page.locator('.tip').getByText('Its words cannot be chosen').waitFor();
  await page.keyboard.press('ControlOrMeta+a');
  await page.waitForTimeout(200);
  assert.equal(await copied(page), '');
  await page.locator('.tip').getByText('Their words cannot be copied').waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await settled(page, 'A1 A2 A3 A4 A5 A6');
  step('a scan says that it holds no words, and the table is there again after reading');

  // The newest file wins, whatever the one before it was doing.
  await outside('Thick book.pdf');
  await outside('Locked guide.pdf');
  await outside('Harbour guide.pdf');
  await pill(page, '1 of 9');
  await page.waitForTimeout(1200);
  await pill(page, '1 of 9');
  assert.equal(await page.locator('dialog').count(), 0);
  await outside('Locked guide.pdf');
  await page.locator('dialog').waitFor();
  await outside('Turned pages.pdf');
  await pill(page, '1 of 6');
  assert.equal(await page.locator('dialog').count(), 0, 'nobody is asked for the password of a file that is no longer wanted');
  await outside('Lease agreement.pdf', 'Invoice 0419.pdf');
  await settled(page, 'A1 A2 A3 A4 A5 A6 B1 B2 B3 B4 B5 B6 B7 B8 B9 C1');
  assert.equal(await page.locator('.reader').count(), 0);
  step('the newest file is the one that is read, and several go to the table');

  await outside('Thick book.pdf');
  await pill(page, '1 of 1200');
  await find(page, 'marzipan', '1 of 1');
  await page.locator('.find p').getByText('12 pages are pictures and cannot be searched.').waitFor();
  await pill(page, '1000 of 1200');
  await page.locator('.now').waitFor();
  assert.ok((await page.locator('.leaf').count()) < 9, 'only pages near the view exist');
  await page.keyboard.press('Escape');
  await page.locator('button.number').click();
  await page.keyboard.type('700');
  await page.keyboard.press('Enter');
  await pill(page, '700 of 1200');
  await drawn(page, 699);
  const huge = await page.locator('[data-leaf="699"]').boundingBox();
  assert.ok(huge.width <= 1280 && huge.height < 2200, 'an enormous page is shown as wide as the view');
  await page.keyboard.press('End');
  await pill(page, '1200 of 1200');
  await page.keyboard.press('Home');
  await pill(page, '1 of 1200');
  step('1,200 pages: found, jumped to and scrolled from end to end');
  assert.deepEqual(problems, []);
  await context.close();
}

/** What happens when things come at the same time, or not the way they usually do. */
export async function readsBusy({ page, problems, context }, { step, settled, active }) {
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (use) => (window.launch = (files) => use({ files: files.map(([name, bytes]) => ({ getFile: async () => new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name) })) })) } }));
  await page.reload();
  const given = (names) => names.map((n) => [n, n.includes('.txt') || n.startsWith('Bad') ? btoa('just some words') : readFileSync(`${samples}/${n}`).toString('base64')]);
  const outside = (...names) => page.evaluate((all) => window.launch(all), given(names));
  const line = (n, text) => page.locator(`[data-leaf="${n}"] [data-at]`).filter({ hasText: text }).first().boundingBox();
  await page.getByRole('button', { name: 'Choose files' }).waitFor();

  await outside('Harbour guide.pdf');
  await pill(page, '1 of 9');
  await rested(page);
  await words(page, 0);
  const second = await line(0, 'Line 2 of page 1');
  await page.mouse.move(second.x + 1, second.y + second.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 60; i++) await page.mouse.move(second.x + 1 + i, second.y + second.height / 2);
  await page.mouse.up();
  assert.match(await copied(page), /^Line 2/, 'a slow hand chooses words too');
  await page.mouse.move(second.x + 1, second.y + second.height / 2);
  await page.mouse.down();
  const view = await page.locator('.scroll').boundingBox();
  await page.mouse.move(second.x + 200, view.y + view.height + 30, { steps: 5 });
  await page.waitForFunction(() => /^[5-9] /.test(document.querySelector('button.number').textContent.trim()));
  await page.mouse.up();
  await page.waitForTimeout(300);
  const far = await copied(page);
  for (const n of [1, 2, 3, 4]) assert.ok(far.includes(`Line 12 of page ${n} `), `page ${n} is chosen`);
  await page.keyboard.press('Escape');
  step('a pointer held below the edge goes on choosing, page after page');

  await page.keyboard.press('Home');
  await pill(page, '1 of 9');
  await rested(page);
  const link = await page.getByRole('link', { name: 'Go to page 4' }).boundingBox();
  await page.mouse.move(link.x + 4, link.y + link.height / 2);
  await page.mouse.down();
  await page.mouse.move(link.x + link.width - 4, link.y + link.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await pill(page, '1 of 9');
  assert.ok((await copied(page)).trim().length > 5, 'the words of a link are chosen');
  await page.keyboard.press('Escape');
  await page.mouse.click(link.x + 20, link.y + link.height / 2);
  await pill(page, '4 of 9');
  step('dragging over a link chooses its words, pressing it follows it');

  // A computer with a mouse can have a touch screen or a pen as well.
  const tint = () => page.locator('[data-at]').first().evaluate((l) => getComputedStyle(l, '::selection').backgroundColor);
  assert.equal(await tint(), 'rgba(0, 0, 0, 0)');
  await page.evaluate(() => document.querySelector('.scroll').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen', bubbles: true })));
  await page.waitForTimeout(100);
  assert.notEqual(await tint(), 'rgba(0, 0, 0, 0)', 'what a pen chooses has the browser’s colour');
  step('words chosen with a pen can be seen');

  await outside('Notes.txt');
  await page.locator('.problems').getByText('Notes.txt').waitFor();
  assert.equal(await page.locator('.reader').count(), 1, 'a file that cannot be opened does not close the one being read');
  await outside('Bad.pdf', 'Notes.txt');
  await page.locator('.problems').getByText('Bad.pdf').waitFor();
  await pill(page, '4 of 9');
  await page.keyboard.press('ControlOrMeta+f');
  const [field, message] = [await page.locator('.find').boundingBox(), await page.locator('.problems').boundingBox()];
  assert.ok(field.y + field.height <= message.y || message.y + message.height <= field.y || message.x + message.width <= field.x, 'messages leave the search field free');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  step('a wrong file closes nothing, and says so beside the search');

  await outside('No pages.pdf');
  await page.locator('.problems').getByText('There are no pages in this PDF.').waitFor();
  await pill(page, '4 of 9');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  step('a PDF without pages is not opened');

  // A file from outside while Arrange is still busy.
  await page.evaluate((all) => {
    document.querySelector('.reader .arrange').click();
    window.launch(all);
  }, given(['Turned pages.pdf']));
  await pill(page, '1 of 6');
  await page.waitForTimeout(500);
  await pill(page, '1 of 6');
  await button(page, 'Close').click();
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9');
  step('a file that is opened during Arrange is not lost');

  // The table grows while it is read.
  await page.locator('[data-page]').nth(4).click();
  await page.evaluate(async (all) => {
    window.launch(all);
    while (!document.querySelector('.opening')) await new Promise((r) => setTimeout(r));
    [...document.querySelectorAll('.app > header .switch *')].find((b) => b.textContent.trim() === 'Read' && !b.children.length).click();
  }, given(['Lease agreement.pdf', 'Thick book.pdf']));
  await pill(page, '5 of 9');
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('Line 7 of page 5');
  await page.waitForFunction(() => /^\d+ of \d+$/.test(document.querySelector('.find .result').textContent));
  const at = await place(page);
  await page.waitForFunction(() => /of 1218$/.test(document.querySelector('button.number').textContent.trim()));
  await page.waitForTimeout(400);
  assert.equal(await place(page), at, 'the view stays where it was');
  await pill(page, '5 of 1218');
  assert.equal(await page.locator('.find input').inputValue(), 'Line 7 of page 5');
  await page.locator('[data-leaf="4"] .now').waitFor();
  await page.keyboard.press('Escape');
  step('files that finish opening do not disturb who is reading');

  // New pages come in before a page with a black box, and most of them are far larger.
  const hold = () => page.evaluate(() => {
    const slice = (window.slice ??= File.prototype.slice);
    window.held = true;
    File.prototype.slice = function (...a) {
      const part = slice.apply(this, a);
      return { arrayBuffer: async () => { while (window.held) await new Promise((r) => setTimeout(r, 5)); return part.arrayBuffer(); } };
    };
  });
  const letGo = () => page.evaluate(() => { window.held = false; File.prototype.slice = window.slice; });
  const clear = async () => {
    await toArrange(page);
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Clear all pages' }).click();
    await page.getByRole('button', { name: 'Clear all pages' }).click();
    await page.getByRole('button', { name: 'Choose files' }).waitFor();
    await page.waitForTimeout(550);
  };
  await clear();
  await outside('Invoice 0419.pdf', 'Old letter.pdf');
  await settled(page, 'A1 B1 B2');
  await page.keyboard.press('Home');
  await page.keyboard.press('l');
  await page.locator('.loupe').waitFor();
  await page.waitForTimeout(300);
  const menu = (where) => page.locator(where).first().evaluate((c) => !c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
  assert.equal(await menu('.loupe canvas'), true, 'the browser offers no copy of the picture without its boxes');
  await page.keyboard.press('b');
  for (let i = 0; i < 60; i++) await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < 30; i++) await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  /** The box is in the picture itself, so nothing that shows, copies or prints the picture alone gives the words away. */
  const inside = (where) => page.evaluate((where) => {
    const canvas = document.querySelector(where);
    const mark = canvas.parentElement.querySelector('.mark').style;
    const [x, y, width, height] = [mark.left, mark.top, mark.width, mark.height].map((v) => Number.parseFloat(v) / 100);
    const { data } = canvas.getContext('2d', { alpha: false }).getImageData(x * canvas.width, y * canvas.height, Math.max(1, width * canvas.width), Math.max(1, height * canvas.height));
    return data.every((v, i) => i % 4 === 3 || v === 0);
  }, where);
  assert.equal(await inside('[data-page] canvas'), true, 'on the table');
  await hold();
  await page.locator('.gap').first().click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.menu button').filter({ hasText: 'Add files' }).first().click()]);
  await chooser.setFiles(['Slides.pdf'].map((n) => `${samples}/${n}`));
  await page.waitForTimeout(100);
  await toRead(page);
  await pill(page, '1 of 3');
  if (!(await page.locator('nav').count())) await button(page, 'Contents').click();
  await page.locator('nav .page canvas[data-drawn]').first().waitFor();
  await drawn(page, 0);
  assert.equal(await inside('[data-leaf="0"] canvas'), true, 'in the reader');
  assert.equal(await inside('nav .page canvas'), true, 'and on the small pictures');
  const wide = await page.locator('[data-leaf="0"]').evaluate((l) => l.getBoundingClientRect().width);
  await letGo();
  await pill(page, '9 of 11');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-leaf="8"]').evaluate((l) => l.getBoundingClientRect().width), wide, 'the page being read keeps its size');
  assert.equal(await page.locator('nav .page').first().locator('.mark').count(), 0);
  await fromMenu(page, 'Fit to width');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await pill(page, '9 of 11');
  step('boxes are part of the picture everywhere, and other pages change neither place nor size');

  // Words first, then pictures: what was chosen before must not be what is copied.
  await clear();
  await outside('Invoice 0419.pdf', 'Old letter.pdf');
  await settled(page, 'A1 B1 B2');
  await page.keyboard.press('Home');
  await toRead(page);
  await pill(page, '1 of 3');
  await rested(page);
  await words(page, 0);
  const some = await page.locator('[data-leaf="0"] [data-at]').first().boundingBox();
  await page.mouse.click(some.x + some.width / 2, some.y + some.height / 2, { clickCount: 3 });
  assert.ok((await page.evaluate(() => getSelection().toString())).trim());
  await page.keyboard.press('End');
  await pill(page, '3 of 3');
  await rested(page);
  await page.waitForTimeout(300);
  const [low, middle] = [await page.locator('[data-leaf="2"]').boundingBox(), await page.locator('.scroll').boundingBox()];
  await page.mouse.move(low.x + 200, middle.y + middle.height - 60);
  await page.mouse.down();
  for (let i = 0; i < 60 && (await page.locator('button.number').textContent()).startsWith('3 '); i++) { await page.mouse.move(low.x + 210, middle.y - 10 + (i % 2)); await page.waitForTimeout(40); }
  await page.mouse.up();
  await page.waitForTimeout(150);
  assert.equal(await copied(page), '');
  await page.locator('.tip').getByText('Their words cannot be copied').waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), '', 'the browser holds nothing older either');
  step('copying from pictures copies nothing older instead');

  // Arrange, while other files are on their way.
  await clear();
  await outside('Harbour guide.pdf');
  await page.locator('.reader').waitFor();
  await page.keyboard.press('Home');
  await pill(page, '1 of 9');
  await button(page, 'Page 1 of 9. Go to another page').click();
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await pill(page, '5 of 9');
  await hold();
  await outside('Lease agreement.pdf', 'Invoice 0419.pdf');
  await page.locator('.reader .opening').waitFor();
  await toArrange(page);
  await page.waitForTimeout(100);
  await letGo();
  await page.locator('.reader').waitFor({ state: 'detached' });
  await page.waitForTimeout(500);
  assert.match(await active(page), /Harbour guide\.pdf, page 5/);
  step('Arrange leads to the page that was read, also when other files arrive first');

  await outside('Locked guide.pdf');
  await page.locator('dialog').waitFor();
  await page.evaluate(() => window.launch([['Bad.jpg', btoa('not a picture')]]));
  await page.waitForFunction(() => /Bad\.jpg/.test(document.querySelector('.app').textContent));
  await page.waitForTimeout(200);
  assert.equal(await page.locator('dialog').count(), 1, 'a broken photo does not send a locked file away');
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Dismiss' }).click();
  step('a file that cannot be opened sends nothing else away');

  // The close-up and the bar for lifted pages belong to the table.
  await page.keyboard.press('Home');
  await toRead(page);
  await page.locator('.reader').waitFor();
  const reachable = () => page.evaluate(() => {
    const { left, top, width, height } = document.querySelector('.reader .scroll').getBoundingClientRect();
    const points = [0.05, 0.3, 0.5, 0.7, 0.95].flatMap((x) => [0.05, 0.5, 0.9, 0.97].map((y) => document.elementFromPoint(left + width * x, top + height * y)));
    return points.filter((e) => !e?.closest('.reader')).map((e) => e?.className);
  });
  await toArrange(page);
  await page.waitForTimeout(400);
  await page.keyboard.press('l');
  await page.locator('.loupe').waitFor();
  await toRead(page);
  await page.locator('.reader').waitFor();
  await page.waitForTimeout(400);
  assert.deepEqual(await reachable(), [], 'nothing lies over the pages');
  await toArrange(page);
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  await page.locator('.hand').waitFor();
  await outside('Harbour guide.pdf');
  await pill(page, '5 of 9');
  assert.deepEqual(await reachable(), [], 'nor does the bar for lifted pages');
  step('the close-up and the bar of the table stay under the reader');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function locked({ page, problems, context }, { step, settled }) {
  page.setDefaultTimeout(8000);
  await page.getByRole('button', { name: 'Choose files' }).waitFor();
  await pick(page, ['Locked guide.pdf']);
  const field = page.getByLabel('Password');
  await field.waitFor();
  await page.keyboard.type('land breeze');
  await page.keyboard.press('Enter');
  await page.getByText('That password does not open it.').waitFor();
  await page.keyboard.type('sea breeze');
  await page.keyboard.press('Enter');
  await pill(page, '1 of 9');
  await find(page, 'lighthouse', '1 of 2');
  await page.keyboard.press('Escape');
  await toArrange(page);
  await page.getByText('A locked file can be read here, but not arranged.').waitFor();
  assert.equal(await page.locator('.reader').count(), 1);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  assert.ok(!/breeze/.test(await page.evaluate(() => JSON.stringify({ ...localStorage }) + document.body.innerHTML)), 'the password is nowhere');
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Choose files' }).waitFor();
  await page.waitForTimeout(500);
  await pick(page, ['Locked guide.pdf']);
  await field.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({ state: 'detached' });
  await pick(page, ['Locked guide.pdf', 'Lease agreement.pdf']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9');
  assert.match(await page.locator('.problems').textContent(), /Locked guide\.pdf: locked with a password\. Open it on its own to read it\./);
  step('a locked file opens with its password, says when it is wrong, and keeps none of it');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function readsTouch({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  const cdp = await context.newCDPSession(page);
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await page.getByRole('button', { name: 'Choose files' }).waitFor();
  await pick(page, ['Harbour guide.pdf']);
  await pill(page, '1 of 9');
  await drawn(page, 0);
  await words(page, 0);
  await touch('touchStart', [200, 600]);
  for (let y = 560; y > 100; y -= 40) await touch('touchMove', [200, y]);
  await touch('touchEnd');
  await page.waitForTimeout(700);
  assert.ok((await place(page)) > 300, 'a finger scrolls');
  const before = await page.locator('.leaf').first().evaluate((l) => l.getBoundingClientRect().width);
  await touch('touchStart', [170, 400], [220, 400]);
  for (let d = 5; d <= 60; d += 5) await touch('touchMove', [170 - d, 400], [220 + d, 400]);
  await touch('touchEnd');
  await page.waitForTimeout(500);
  assert.ok((await page.locator('.leaf').first().evaluate((l) => l.getBoundingClientRect().width)) > before * 2.5, 'two fingers enlarge');
  step('reading by touch: scroll and pinch');

  // The bars have gone while the finger scrolled. One tap on the page brings them back.
  await page.touchscreen.tap(200, 400);
  await page.waitForFunction(() => !document.querySelector('.reader.bare'));
  await page.waitForTimeout(300);
  await button(page, 'Contents').click();
  await page.getByRole('button', { name: /^Leaving/ }).click();
  await pill(page, '5 of 9');
  assert.equal(await page.locator('nav').count(), 0, 'the contents make way for the page');
  await button(page, 'Search').click();
  await page.keyboard.type('rope');
  await page.waitForFunction(() => /^49 of 108$/.test(document.querySelector('.find .result').textContent));
  const { width, height } = page.viewportSize();
  await page.setViewportSize({ width: 320, height });
  await page.waitForTimeout(200);
  assert.ok((await button(page, 'Close search').evaluate((b) => b.getBoundingClientRect().right)) <= 320, 'the search fits on the narrowest phone');
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  for (const name of ['Contents', 'More', 'Search', 'Home']) {
    const box = await button(page, name).boundingBox();
    assert.ok(box.height >= 43.5 && box.width >= 40, `${name} is large enough for a finger`);
  }
  step('contents and search on a phone');

  // Holding a finger on a word brings the browser's own handles. What they hold is copied as it reads.
  await page.locator('button.number').click();
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await pill(page, '1 of 9');
  await rested(page);
  await words(page, 0);
  await page.evaluate(() => {
    document.querySelector('.scroll').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
    const [a, b] = [...document.querySelectorAll('[data-leaf="0"] [data-at]')].filter((s) => /Line [23] /.test(s.textContent)).map((s) => s.firstChild);
    getSelection().setBaseAndExtent(a, 0, b, 6);
  });
  await page.waitForTimeout(100);
  assert.equal(await copied(page), 'Line 2 of page 1 tells of boats, tides and rope.\nLine 3');
  step('words chosen with a finger are copied as they read');
  assert.deepEqual(problems, []);
  await context.close();
}
