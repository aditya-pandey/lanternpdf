// The part of the walk that crops pictures and makes a new PDF of some pages. `walk.mjs` runs it and hands over its tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib';

const samples = 'fixtures/out/samples';
const shots = 'fixtures/out';
const scanner = (page) => page.locator('.scan');
const press = (page, name) => scanner(page).getByRole('button', { name, exact: true }).click();
const over = (page) => scanner(page).waitFor({ state: 'detached' });
const framed = async (page) => {
  await scanner(page).getByRole('button', { name: 'Frame', exact: true }).waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
};
const part = (page, name) => scanner(page).getByRole('button', { name, exact: true });
/** Pulls a part of the frame by so many dots. */
async function pull(page, name, x, y) {
  const box = await part(page, name).boundingBox();
  const at = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(...at);
  await page.mouse.down();
  await page.mouse.move(at[0] + x, at[1] + y, { steps: 6 });
  await page.mouse.up();
}
const pagesOf = async (path) => (await PDFDocument.load(readFileSync(path))).getPages().map((p) => { const { width, height } = p.getSize(); return +(width / height).toFixed(2); });
const add = async (page, name, names) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name, exact: true }).click()]);
  await chooser.setFiles(names.map((n) => `${samples}/${n}`));
};

export async function crops({ page, problems, context }, { step, said, exported }) {
  page.setDefaultTimeout(10_000);
  await add(page, 'Choose files', ['Site photo.jpg', 'Flower bed.jpg']);
  await page.getByText('2 pictures added').waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
  await page.screenshot({ path: `${shots}/crop-offer.png` });
  await page.getByRole('button', { name: 'Crop them' }).hover();
  await page.waitForTimeout(200);
  assert.ok((await contrast(page, '.offer .act')) >= 4.5, 'its words can be read under the pointer');
  await page.getByRole('button', { name: 'Crop them' }).click();
  await framed(page);
  assert.match(await scanner(page).locator('header').textContent(), /Crop\s*Picture 1 of 2/);
  const whole = await part(page, 'Frame').boundingBox();
  await pull(page, 'Left edge', whole.width / 4, 40);
  await pull(page, 'Bottom right corner', -whole.width / 4, -whole.height / 2);
  const now = await part(page, 'Frame').boundingBox();
  assert.ok(Math.abs(now.width - whole.width / 2) < 2 && Math.abs(now.height - whole.height / 2) < 2 && Math.abs(now.x - whole.x - whole.width / 4) < 2, 'the frame goes where it is pulled');
  // Further than there is room, but inside the window: a browser drops what happens outside.
  await pull(page, 'Frame', 30, whole.height / 2 + 20);
  const moved = await part(page, 'Frame').boundingBox();
  assert.ok(Math.abs(moved.width - now.width) < 1 && Math.abs(moved.height - now.height) < 1 && Math.abs(moved.y + moved.height - whole.y - whole.height) < 1, 'it moves as a whole, and stops at the edge');
  await page.screenshot({ path: `${shots}/crop-frame.png` });
  await part(page, 'Top edge').focus();
  await page.keyboard.press('Shift+ArrowDown');
  assert.match(await said(page), /^Top edge\. Keeps 50% of the width/);
  assert.ok((await part(page, 'Frame').boundingBox()).height < moved.height - 10, 'and by the arrow keys');
  await page.keyboard.press('Shift+ArrowUp');
  await press(page, 'Next picture');
  await page.getByText('Picture 2 of 2').waitFor();
  await framed(page);
  await press(page, 'Done');
  await over(page);
  step('crop: pictures that were just added are cropped one after the other, by mouse and by keys');

  const [path] = await exported(page, 'cropped');
  const [first, second] = await pagesOf(path);
  assert.ok(Math.abs(first - whole.width / whole.height) < 0.03, `half of each side has the shape of the whole (${first})`);
  assert.ok(second > 0.5);
  const kept = await page.evaluate(() => document.querySelectorAll('[data-page]').length);
  assert.equal(kept, 2);
  await page.keyboard.press('ControlOrMeta+z');
  assert.match(await said(page), /Undone/);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  step('crop: only the framed part is exported, and one undo brings the picture back');

  // Again later, after a reload: the rest of the picture is still there.
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator('[data-page]').first().click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Crop', exact: true }).click();
  await framed(page);
  const again = await part(page, 'Frame').boundingBox();
  assert.ok(Math.abs(again.width - moved.width) < 2 && Math.abs(again.y - moved.y) < 2, 'the frame is where it was left');
  await press(page, 'Keep all');
  assert.ok(Math.abs((await part(page, 'Frame').boundingBox()).width - whole.width) < 2);
  await press(page, 'Turn right');
  await framed(page);
  await press(page, 'Done');
  await over(page);
  const [turned] = await pagesOf((await exported(page, 'uncropped'))[0]);
  assert.ok(Math.abs(turned - whole.height / whole.width) < 0.03, 'all of it is back, turned');
  step('crop: a picture can be cropped again later, and all of it comes back');

  // Paper: straightened by its corners, then cropped further.
  await add(page, 'Scan', ['Paper letter.jpg']);
  await press(page, 'Straighten');
  await scanner(page).locator('canvas.page').waitFor();
  await press(page, 'Crop');
  await framed(page);
  await pull(page, 'Bottom edge', 0, -(await part(page, 'Frame').boundingBox()).height / 2);
  await press(page, 'Crop');
  await scanner(page).locator('canvas.page').waitFor();
  await page.waitForFunction(() => !document.querySelector('.scan .busy'));
  await page.screenshot({ path: `${shots}/crop-paper.png` });
  await press(page, 'Done');
  await over(page);
  const letter = (await pagesOf((await exported(page, 'letter-cropped'))[0])).at(-1);
  assert.ok(letter > 1.3 && letter < 1.65, `the upper half of a sheet (${letter})`);
  step('crop: a page that was straightened by its corners can be cropped further');

  // A picture that turns out to be paper.
  await add(page, 'Add files', ['Paper form.jpg']);
  await page.getByRole('button', { name: 'Crop it' }).click();
  await framed(page);
  await press(page, 'Straighten');
  await page.waitForFunction(() => { const c = document.querySelector('.scan [aria-label^="Top left corner"]'); return c && !c.getAttribute('aria-label').includes('0% from the left, 0%'); });
  await press(page, 'Close');
  await over(page);
  step('crop: from there the paper in a picture is still found');

  // A long screenshot: a part of it keeps every dot. Its copy changes too, and that is said before.
  await page.evaluate(() => { document.querySelector('[data-page]').focus(); });
  const long = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1000, height: 10000 });
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, 1000, 10000); c.fillStyle = '#123'; c.font = '28px sans-serif';
    for (let y = 40; y < 10000; y += 44) c.fillText(`Line ${y} of a long page with words to read`, 40, y);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const before = await page.locator('[data-page]').count();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Add files', exact: true }).click()]);
  await chooser.setFiles({ name: 'Long.png', mimeType: 'image/png', buffer: Buffer.from(long, 'base64') });
  await page.getByRole('button', { name: 'Crop it' }).waitFor();
  await page.locator('[data-page]').last().click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Duplicate', exact: true }).click();
  await page.waitForFunction((n) => document.querySelectorAll('[data-page]').length === n, before + 2);
  await page.keyboard.press('Escape');
  await page.locator('[data-page]').last().click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Crop', exact: true }).click();
  await framed(page);
  await scanner(page).getByText('Its copy is cropped too.').waitFor();
  await page.screenshot({ path: `${shots}/crop-long.png` });
  await pull(page, 'Bottom edge', 0, -(await part(page, 'Frame').boundingBox()).height * 0.9);
  await press(page, 'Done');
  await over(page);
  assert.match(await said(page), /and its copy are cropped/);
  const pdf = await PDFDocument.load(readFileSync((await exported(page, 'long'))[0]));
  const wide = pdf.context.enumerateIndirectObjects().map(([, o]) => o).filter((o) => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')).map((o) => [o.dict.get(PDFName.of('Width')).asNumber(), o.dict.get(PDFName.of('Height')).asNumber()]);
  assert.ok(wide.some(([w, h]) => w > 990 && w <= 1000 && h < 1300), `the part has the dots of the picture (${JSON.stringify(wide)})`);
  step('crop: a part of a long screenshot stays as sharp as it was, and a copy never changes unsaid');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function cropsTouch({ page, problems, context }, { step }) {
  page.setDefaultTimeout(10_000);
  await add(page, 'Choose files', ['Site photo.jpg']);
  await page.getByText('Picture added').waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
  await page.screenshot({ path: `${shots}/crop-offer-phone.png` });
  await page.getByRole('button', { name: 'Crop it' }).tap();
  await framed(page);
  await pull(page, 'Top left corner', 60, 60);
  for (const [name, width, height] of [['phone', 390, 844], ['small', 320, 568], ['sideways', 844, 390], ['low', 640, 360]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/crop-frame-${name}.png` });
    const bad = await page.evaluate(() => [...document.querySelectorAll('.scan footer button, .scan header button')].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5 || r.height < 43.5 || b.scrollWidth > b.clientWidth + 1; }).map((b) => b.textContent));
    assert.deepEqual(bad, [], `every button fits at ${width} by ${height}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await press(page, 'Straighten');
  await press(page, 'Whole photo');
  await press(page, 'Straighten');
  await scanner(page).locator('canvas.page').waitFor();
  for (const [name, width, height] of [['phone', 390, 844], ['small', 320, 568], ['sideways', 844, 390], ['low', 640, 360]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/crop-look-${name}.png` });
    const bad = await page.evaluate(() => [...document.querySelectorAll('.scan footer button')].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5 || r.height < 43.5; }).map((b) => b.textContent));
    assert.deepEqual(bad, [], `every button fits at ${width} by ${height}`);
  }
  step('phone: the frame and its buttons fit, upright and sideways');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function picks({ page, problems, context }, { step, exported, cell }) {
  page.setDefaultTimeout(10_000);
  await add(page, 'Choose files', ['Lease agreement.pdf']);
  await page.locator('.reader').waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
  await page.locator('.reader').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'New PDF from some pages' }).click();
  await page.locator('.reader').waitFor({ state: 'detached' });
  const field = page.getByRole('textbox', { name: 'Click pages, or type their numbers' });
  await field.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'pick-pages');
  for (const name of ['A7', 'A2', 'A3']) await cell(page, name).click();
  await page.screenshot({ path: `${shots}/pick.png` });
  await page.getByRole('button', { name: 'Export all pages' }).waitFor();
  const [path] = await exported(page, 'picked', () => page.getByRole('button', { name: 'New PDF with 3 pages' }).click());
  assert.match(path, /Lease agreement pages 2-3, 7\.pdf$/);
  assert.equal((await pagesOf(path)).length, 3);
  assert.equal(await page.locator('.lifted').count(), 3, 'they stay lifted');
  assert.equal(await page.locator('[data-page]').count(), 9, 'and the table stays as it is');
  await page.screenshot({ path: `${shots}/pick-done.png` });
  step('new PDF: three pages go out as a file of their own, from the menu of the reader on');

  // Another choice makes another file, and all pages can still go out.
  await cell(page, 'A2').click();
  assert.equal(await page.locator('.result').count(), 0, 'the old result is gone');
  const [two] = await exported(page, 'picked-two', () => page.getByRole('button', { name: 'New PDF with 2 pages' }).click());
  assert.match(two, /pages 3, 7\.pdf$/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export PDF' }).waitFor();
  const [all] = await exported(page, 'picked-all');
  assert.equal((await pagesOf(all)).length, 9);
  step('new PDF: a new choice makes a new file, and afterwards everything can still be exported');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function picksTouch({ page, problems, context }, { step, exported, cell }) {
  page.setDefaultTimeout(10_000);
  await add(page, 'Choose files', ['Lease agreement.pdf', 'Site photo.jpg']);
  await page.locator('.home').waitFor({ state: 'detached' });
  await cell(page, 'B1').tap();
  for (const [name, width, height] of [['phone', 390, 844], ['small', 320, 568], ['sideways', 844, 390], ['low', 640, 360]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shots}/pick-${name}.png` });
    const bad = await page.evaluate(() => [...document.querySelectorAll('.hand button')].filter((b) => { const r = b.getBoundingClientRect(); const row = b.closest('.hand > div, .hand').getBoundingClientRect(); return r.left < row.left - 1 || r.right > row.right + 1 || r.height < 43.5 || b.scrollWidth > b.clientWidth + 1; }).map((b) => b.textContent));
    assert.deepEqual(bad, [], `every button fits at ${width} by ${height}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await cell(page, 'A2').tap();
  const [path] = await exported(page, 'picked-phone', () => page.getByRole('button', { name: 'New PDF with 2 pages' }).tap());
  assert.equal((await pagesOf(path)).length, 2);
  await page.screenshot({ path: `${shots}/pick-phone-done.png` });
  step('phone: two pages from two files go out as a new PDF');
  assert.deepEqual(problems, []);
  await context.close();
}

/** How well the words of the button under the pointer can be read, from 1 to 21. */
const contrast = (page, selector) => page.evaluate((selector) => {
  const light = (text) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = text; c.fillRect(0, 0, 1, 1); const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const style = getComputedStyle(document.querySelector(selector));
  const [a, b] = [light(style.color), light(style.backgroundColor)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}, selector);
const nowhere = (page, among) => page.evaluate((among) => {
  const bad = [];
  for (const e of document.querySelectorAll(among)) {
    const r = e.getBoundingClientRect();
    if (!r.width || getComputedStyle(e).clipPath !== 'none' && r.width < 2) continue;
    const name = e.getAttribute('aria-label') ?? e.textContent.trim() ?? e.id;
    const box = e.closest('form, .hand').getBoundingClientRect();
    if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1 || r.right > innerWidth + 0.5) bad.push(`${name} is cut off`);
    if (e.matches('button, input') && (r.width < 43.5 || r.height < 43.5)) bad.push(`${name} is too small`);
    if (e.matches('button, label') && e.scrollWidth > e.clientWidth + 1) bad.push(`${name} does not fit`);
    if (!e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) bad.push(`${name} is covered`);
  }
  return bad;
}, among);

export async function numbers({ page, problems, context }, { step, said, active, exported }) {
  page.setDefaultTimeout(10_000);
  await add(page, 'Choose files', ['Thick book.pdf']);
  await page.locator('.reader').waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
  await page.locator('.reader').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'New PDF from some pages' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'pick-pages');
  await page.keyboard.type('3, 17, 40-42');
  await page.keyboard.press('Enter');
  await page.getByText('5 pages lifted').first().waitFor();
  assert.equal(await active(page), 'New PDF with 5 pages');
  const [path] = await exported(page, 'typed', () => page.keyboard.press('Enter'));
  assert.match(path, /pages 3, 17, 40-42\.pdf$/);
  assert.equal((await pagesOf(path)).length, 5);
  step('numbers: from reading to a new PDF of five pages, all by keyboard');

  // What is lifted is there to be changed, and a mistake changes nothing.
  await page.getByRole('button', { name: 'Pick pages by number' }).click();
  const field = page.locator('#pick-pages');
  assert.equal(await field.inputValue(), '3, 17, 40-42');
  await field.fill('3, 9999');
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#pick-problem').textContent(), /^There is no page 9999\. The last one is \d+\.$/);
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pick-pages');
  await page.keyboard.press('Escape');
  await page.getByText('5 pages lifted').first().waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.hand').waitFor({ state: 'detached' });
  // Far down: the first of them comes into view.
  await page.keyboard.press('p');
  await page.waitForFunction(() => document.activeElement?.id === 'pick-pages');
  assert.equal(await field.inputValue(), '', 'the P that opened it is not typed');
  await page.keyboard.type('80');
  await page.locator('.pick .act').hover();
  await page.waitForTimeout(200);
  assert.ok((await contrast(page, '.pick .act')) >= 4.5, 'its word can be read under the pointer');
  await page.getByRole('button', { name: 'Pick', exact: true }).click();
  await page.locator('.lifted').waitFor();
  const [seen, bar] = [await page.locator('.lifted .label').boundingBox(), await page.locator('.hand').boundingBox()];
  assert.ok(seen.y > 68 && seen.y + seen.height <= bar.y, 'its name is not under the bar');
  // Pressing pages while the field is open works too.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Pick pages by number' }).click();
  await page.locator('[data-page]').first().click();
  await page.locator('.hand').waitFor();
  assert.equal(await page.locator('.pick').count(), 0);
  // From the close-up it leads back to the pages, with the keyboard in the field.
  await page.keyboard.press('Escape');
  await page.locator('[data-page]').first().dblclick();
  await page.locator('.loupe canvas.drawn').waitFor();
  await page.getByRole('button', { name: 'Pick pages by number' }).click();
  await field.waitFor();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.loupe').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pick-pages');
  // Of two copies only one is lifted, and nothing typed keeps it so.
  await page.keyboard.press('Escape');
  await page.locator('[data-page]').first().click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Duplicate', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('[data-page]').first().click();
  await page.keyboard.press('p');
  await field.waitFor();
  await page.keyboard.press('Enter');
  await page.getByText('1 page lifted').first().waitFor();
  step('numbers: mistakes are said and change nothing, and what was picked can be changed');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function numbersTouch({ page, problems, context }, { step }) {
  page.setDefaultTimeout(10_000);
  await add(page, 'Choose files', ['Lease agreement.pdf', 'Handbook.pdf']);
  await page.locator('.home').waitFor({ state: 'detached' });
  const sizes = [[390, 844], [320, 568], [844, 390], [640, 360], [390, 400], [768, 1024], [1000, 680], [1280, 900]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const pull = page.getByRole('button', { name: /Job ticket|warning/ });
    if (width <= 760) await pull.tap();
    await page.getByRole('button', { name: 'Pick pages by number' }).tap();
    await page.waitForFunction(() => document.activeElement?.id === 'pick-pages');
    const at = `at ${width} by ${height}`;
    await page.waitForTimeout(200);
    assert.deepEqual(await nowhere(page, '.pick button, .pick input, .pick label'), [], at);
    await page.screenshot({ path: `${shots}/numbers-${width}x${height}.png` });
    await page.locator('#pick-pages').fill('A 3, B 99');
    await page.getByRole('button', { name: 'Pick', exact: true }).tap();
    await page.locator('#pick-problem').waitFor();
    // A pressed button is a little smaller for a moment.
    await page.waitForTimeout(200);
    assert.deepEqual(await nowhere(page, '.pick button, .pick input, .pick label, .pick p'), [], `with a mistake ${at}`);
    await page.screenshot({ path: `${shots}/numbers-wrong-${width}x${height}.png` });
    await page.locator('#pick-pages').fill('A 8, B 1');
    await page.getByRole('button', { name: 'Pick', exact: true }).tap();
    await page.getByText('2 pages lifted').first().waitFor();
    await page.waitForTimeout(200);
    assert.deepEqual(await nowhere(page, '.hand button'), [], `the bar ${at}`);
    if (height > 480) {
      const [seen, bar] = [await page.locator('.lifted .label').first().boundingBox(), await page.locator('.hand').boundingBox()];
      assert.ok(seen.y > 56 && seen.y + seen.height <= bar.y + 1, `the first picked page is in sight ${at}`);
    }
    if (width < 480) assert.equal(new Set(await page.locator('.hand div button').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().y)))).size, 1, `five buttons in one row ${at}`);
    await page.screenshot({ path: `${shots}/numbers-done-${width}x${height}.png` });
    await page.getByRole('button', { name: 'Put back' }).tap();
  }
  step('numbers: the field, its messages and the bar are whole and can be pressed at eight sizes');
  assert.deepEqual(problems, []);
  await context.close();
}
