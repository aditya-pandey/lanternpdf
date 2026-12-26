// The part of the walk that scans. `walk.mjs` runs it and hands over its tools.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import jpeg from 'jpeg-js';

const samples = 'fixtures/out/samples';
const button = (page, name) => page.locator('.scan').getByRole('button', { name, exact: true });
const corner = (page, name) => page.locator('.scan').getByRole('button', { name: new RegExp(`^${name}`) });
/** Presses something that opens the camera or a choice of files. */
async function give(page, press, names) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()]);
  await chooser.setFiles(names.map((n) => `${samples}/${n}`));
  return chooser;
}
/** While the home screen lifts off, it keeps presses from what lies under it. */
const found = async (page) => {
  await button(page, 'Straighten').waitFor();
  await page.locator('.home').waitFor({ state: 'detached' });
};
const flat = async (page) => {
  await page.locator('.scan canvas.page').waitFor();
  await page.waitForFunction(() => !document.querySelector('.scan .busy'));
};
const over = (page) => page.locator('.scan').waitFor({ state: 'detached' });
/** Where the corners stand, as shares of the photo. */
const standing = (page) => page.evaluate(() => {
  const photo = document.querySelector('.scan .stage canvas').getBoundingClientRect();
  return [...document.querySelectorAll('.scan .stage button[aria-label*="corner"]')].map((b) => {
    const { x, y, width, height } = b.getBoundingClientRect();
    return { x: (x + width / 2 - photo.x) / photo.width, y: (y + height / 2 - photo.y) / photo.height };
  });
});
/** The browser is closed while a page is still being made. */
const closedInTheMiddle = async (page, press) => {
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...more) {
      if (message.name !== 'page') post.call(this, message, ...more);
    };
  });
  await Promise.all([page.waitForEvent('filechooser'), press()]);
  // Storing takes about 15 ms. No phone has its camera open and the browser closed so soon.
  await page.waitForTimeout(200);
  await page.reload();
};
/** Presses a key and keeps it down, as somebody does who is slow to let go. */
const hold = async (page, key) => {
  for (let i = 0; i < 25; i++) {
    await page.keyboard.down(key);
    await page.waitForTimeout(i ? 35 : 400);
  }
  await page.keyboard.up(key);
};
const apart = (a, b) => Math.max(...a.map((c, i) => Math.hypot(c.x - b[i].x, c.y - b[i].y)));
/** Average colour of the middle of the edges of a page on the screen, where paper has nothing written on it. */
async function margin(page, locator) {
  const { x, y, width, height } = await locator.boundingBox();
  const { data } = jpeg.decode(await page.screenshot({ type: 'jpeg', quality: 100, clip: { x: x + width * 0.3, y: y + height * 0.02, width: width * 0.4, height: height * 0.015 } }));
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i++) if (i % 4 < 3) sum[i % 4] += data[i];
  return sum.map((s) => Math.round(s / (data.length / 4)));
}
const drop = async (page, names) => {
  const files = names.map((name) => ({ name, bytes: readFileSync(`${samples}/${name}`).toString('base64') }));
  const data = await page.evaluateHandle((files) => {
    const data = new DataTransfer();
    for (const { name, bytes } of files) data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' }));
    return data;
  }, files);
  for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('.app', type, { dataTransfer: data });
};
/** What this device keeps: accepted photos without a page, and pages of the stored table. */
const onDevice = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const opening = indexedDB.open('lantern-pdf');
        opening.onsuccess = () => {
          const store = opening.result.transaction('recipe').objectStore('recipe');
          const [keys, now] = [store.getAllKeys(), store.get('now')];
          store.transaction.oncomplete = () => {
            opening.result.close();
            resolve({ photos: keys.result.filter((k) => String(k).startsWith('draft ')).length, changes: now.result?.ops.length ?? 0 });
          };
        };
      }),
  );
const scanned = (page) => page.evaluate(() => [...document.querySelectorAll('.scan header p')].map((p) => p.textContent.trim())[0]);

export async function scan({ page, problems, context }, { step, said, active, settled, cell, exported }) {
  page.setDefaultTimeout(10_000);
  const truth = JSON.parse(readFileSync(`${samples}/papers.json`, 'utf8'));
  const chooser = await give(page, () => page.getByRole('button', { name: 'Scan paper' }).click(), ['Paper letter.jpg', 'Paper form.jpg']);
  assert.equal(chooser.isMultiple(), true);
  assert.equal(await chooser.element().getAttribute('capture'), null, 'a computer has no camera to open');
  await found(page);
  assert.equal(await scanned(page), 'Photo 1 of 2');
  const off = apart(await standing(page), truth['Paper letter']);
  assert.ok(off < 0.02, `the paper is found where it lies (${off.toFixed(3)} off)`);
  assert.equal(await active(page), 'Straighten', 'Enter goes on');
  step('scan: photos open from the home screen, and the edges of the paper are found');

  const [before] = await standing(page);
  const at = await corner(page, 'Top left corner').boundingBox();
  await page.mouse.move(at.x + 20, at.y + 20);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + 50, { steps: 5 });
  assert.equal(await page.locator('.glass').count(), 1, 'a glass shows what the finger hides');
  await page.mouse.up();
  assert.equal(await page.locator('.glass').count(), 0);
  const now = await corner(page, 'Top left corner').boundingBox();
  assert.ok(Math.abs(now.x - at.x - 40) < 1.5 && Math.abs(now.y - at.y - 30) < 1.5, 'the corner moves as far as the mouse');
  await button(page, 'Whole photo').focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+Tab');
  assert.match(await active(page), /^Top left corner/);
  assert.match(await page.locator('.scan footer').textContent(), /Arrow keys move this corner/);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowUp');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp');
  assert.ok(apart([(await standing(page))[0]], [before]) < 0.004, 'and the arrow keys bring it back');
  assert.match(await said(page), /^Top left corner, \d+% from the left, \d+% from the top$/, 'its new place is read aloud');
  await corner(page, 'Top right corner').focus();
  for (let i = 0; i < 70; i++) await page.keyboard.press('Shift+ArrowLeft');
  assert.equal(await button(page, 'Straighten').getAttribute('aria-disabled'), 'true');
  assert.match(await page.locator('.scan footer').textContent(), /The corners cross/);
  await button(page, 'Straighten').click({ force: true });
  assert.equal(await page.locator('.scan canvas.page').count(), 0, 'crossed corners make no page');
  assert.match(await said(page), /The corners cross/);
  await button(page, 'Whole photo').click();
  assert.ok(apart(await standing(page), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]) < 0.004);
  step('scan: corners move by mouse and by arrow keys, and crossed ones are refused');

  await button(page, 'Leave out').click();
  await page.waitForFunction(() => document.querySelector('.scan header p').textContent.trim() === 'Photo 2 of 2');
  await found(page);
  await page.keyboard.press('Enter');
  await flat(page);
  const sheet = page.locator('.scan canvas.page');
  const paper = await margin(page, sheet);
  assert.ok(Math.min(...paper) > 243, `paper turns white (${paper})`);
  const looks = page.getByRole('radiogroup', { name: 'Look' });
  assert.equal(await looks.getByRole('radio', { name: 'Colour', exact: true }).isChecked(), true);
  await looks.getByRole('radio', { name: 'Original light and colours' }).check();
  await flat(page);
  const raw = await margin(page, sheet);
  assert.ok(Math.min(...raw) < Math.min(...paper) - 8, `the original keeps its light (${raw})`);
  await looks.getByRole('radio', { name: 'Black and white' }).check();
  await flat(page);
  assert.ok(Math.min(...(await margin(page, sheet))) > 250);
  const upright = await sheet.boundingBox();
  await button(page, 'Turn right').click();
  await flat(page);
  const turned = await sheet.boundingBox();
  assert.ok(Math.abs(turned.width / turned.height - upright.height / upright.width) < 0.02, 'a quarter turn');
  for (let i = 0; i < 3; i++) await button(page, 'Turn right').click();
  await flat(page);
  await page.keyboard.press('Escape');
  await found(page);
  await button(page, 'Straighten').click();
  await flat(page);
  assert.equal(await looks.getByRole('radio', { name: 'Black and white' }).isChecked(), true, 'the look stays');
  step('scan: the page is flat and white, in four looks, and can be turned');

  await give(page, () => button(page, 'Next page').click(), ['Paper letter.jpg', 'Paper receipt.jpg']);
  await found(page);
  assert.equal(await scanned(page), 'Photo 1 of 2');
  await drop(page, ['Paper form.jpg']);
  await page.waitForFunction(() => document.querySelector('.scan header p').textContent.trim() === 'Photo 1 of 3');
  await button(page, 'Straighten').click();
  await flat(page);
  assert.equal(await looks.getByRole('radio', { name: 'Black and white' }).isChecked(), true, 'and is used for the next photo');
  await looks.getByRole('radio', { name: 'Colour', exact: true }).check();
  await button(page, 'Next photo').click();
  await found(page);
  await button(page, 'Straighten').click();
  await flat(page);
  await button(page, 'Next photo').click();
  await found(page);
  await button(page, 'Leave out').click();
  await button(page, 'Done').click();
  await over(page);
  await settled(page, 'A1 A2 A3');
  assert.match(await page.getByRole('complementary', { name: 'Job ticket' }).textContent(), /Scan \d{4}-\d\d-\d\d/);
  step('scan: more photos come by button and by dropping, and all become pages of one scan');

  await page.reload();
  await settled(page, 'A1 A2 A3');
  await page.locator('.cell canvas.drawn').first().waitFor();
  await cell(page, 'A2').dblclick();
  const loupe = page.locator('.loupe');
  await loupe.locator('canvas.drawn').waitFor();
  const wasShape = await loupe.locator('.sheet').boundingBox();
  await loupe.getByRole('button', { name: 'Adjust scan' }).click();
  await found(page);
  assert.ok(apart(await standing(page), truth['Paper letter']) < 0.02, 'the corners stand where they were');
  assert.equal(await page.getByRole('button', { name: 'Leave out' }).count(), 0);
  await button(page, 'Whole photo').click();
  await button(page, 'Straighten').click();
  await flat(page);
  await button(page, 'Done').click();
  await over(page);
  await loupe.locator('canvas.drawn').waitFor();
  assert.match(await said(page), /A 2 is made anew/);
  const shape = await loupe.locator('.sheet').boundingBox();
  assert.ok(Math.abs(shape.width / shape.height - 4 / 3) < 0.02, 'the page has the shape of the photo now');
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForFunction(([w, h]) => { const b = document.querySelector('.loupe .sheet').getBoundingClientRect(); return Math.abs(b.width / b.height - w / h) < 0.01; }, [wasShape.width, wasShape.height]);
  step('scan: a page can be made anew from its photo after a restart, and undo brings the old one back');

  // A page that was turned on the table is seen turned in the scanner, and lies the same way afterwards.
  await page.keyboard.press('Escape');
  await loupe.waitFor({ state: 'detached' });
  await cell(page, 'A2').focus();
  await page.keyboard.press('r');
  await cell(page, 'A2').dblclick();
  await loupe.locator('canvas.drawn').waitFor();
  await page.waitForFunction(([w, h]) => { const b = document.querySelector('.loupe .sheet').getBoundingClientRect(); return Math.abs(b.width / b.height - h / w) < 0.01; }, [wasShape.width, wasShape.height]);
  await loupe.getByRole('button', { name: 'Adjust scan' }).click();
  await found(page);
  const place = await corner(page, 'Top left corner').boundingBox();
  const others = await corner(page, 'Bottom right corner').boundingBox();
  assert.ok(place.x < others.x && place.y < others.y, 'a corner is called by where it lies in the photo');
  await button(page, 'Straighten').click();
  await flat(page);
  const seen = await page.locator('.scan canvas.page').boundingBox();
  assert.ok(Math.abs(seen.width / seen.height - wasShape.height / wasShape.width) < 0.01, 'turned here too');
  await button(page, 'Done').click();
  await over(page);
  await loupe.locator('canvas.drawn').waitFor();
  const after = await loupe.locator('.sheet').boundingBox();
  assert.ok(Math.abs(after.width / after.height - wasShape.height / wasShape.width) < 0.01, 'and as it was on the table');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  step('scan: a page that was turned on the table stays as it was seen');

  await loupe.getByRole('button', { name: 'Black out', exact: true }).click();
  const b = await loupe.locator('.sheet').boundingBox();
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.25, { steps: 3 });
  await page.mouse.up();
  assert.equal(await loupe.locator('.box').count(), 1);
  await loupe.getByRole('button', { name: 'Adjust scan' }).click();
  await page.locator('.problems').first().waitFor();
  assert.match(await page.locator('.problems').first().textContent(), /Take the black boxes off/);
  assert.equal(await page.locator('.scan').count(), 0);
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForFunction(() => !document.querySelector('.problems'));
  await page.keyboard.press('ControlOrMeta+Shift+z');
  assert.equal(await loupe.locator('.box').count(), 1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await loupe.waitFor({ state: 'detached' });
  const [file] = await exported(page, 'scan');
  assert.match(file, /scan-Scan \d{4}-\d\d-\d\d blacked out\.pdf$/);
  const pages = (await PDFDocument.load(readFileSync(file))).getPages().map((p) => p.getSize());
  assert.equal(pages.length, 3);
  assert.match(await page.locator('.result').textContent(), /1 black-out checked/);
  step('scan: a black box keeps its page as it is, and the export carries the name of the scan');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function scanRough({ page, problems, context }, { step, choose, active, settled, cell, order }) {
  page.setDefaultTimeout(10_000);
  // There is room for the photo, but not for its page and the photo again.
  await give(page, () => page.getByRole('button', { name: 'Scan paper' }).click(), ['Paper letter.jpg']);
  await found(page);
  await button(page, 'Straighten').click();
  await flat(page);
  const [disk, origin] = [await context.newCDPSession(page), new URL(page.url()).origin];
  const { usage } = await disk.send('Storage.getUsageAndQuota', { origin });
  await disk.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: usage + Math.round(statSync(`${samples}/Paper letter.jpg`).size * 1.6) });
  await Promise.all([page.waitForEvent('filechooser'), button(page, 'Next page').click()]);
  await page.locator('.problems', { hasText: 'could not keep the table' }).waitFor();
  await page.waitForTimeout(200);
  assert.deepEqual(await onDevice(page), { photos: 1, changes: 0 }, 'the photo stays, because its page is not stored');
  await page.reload();
  await found(page);
  await disk.send('Storage.overrideQuotaForOrigin', { origin });
  await button(page, 'Straighten').click();
  await flat(page);
  await button(page, 'Done').click();
  await over(page);
  await settled(page, 'A1');
  assert.equal(await page.locator('.problems').count(), 0, 'nothing says any more that the photo is in the scanner');
  await page.waitForTimeout(200);
  assert.deepEqual(await onDevice(page), { photos: 0, changes: 1 });
  await page.getByRole('button', { name: 'Clear the table' }).click();
  await page.getByRole('button', { name: 'Clear the table' }).click();
  step('scan: with no room for its page, the accepted photo stays on the device until there is');

  await give(page, () => page.getByRole('button', { name: 'Scan paper' }).click(), ['Broken.jpg', 'Paper receipt.jpg']);
  await found(page);
  assert.match(await page.locator('.problems').first().textContent(), /Broken\.jpg: this could not be read as a photo/);
  await page.keyboard.press('Escape');
  await button(page, 'Keep scanning').waitFor();
  assert.equal(await active(page), 'Keep scanning');
  await page.keyboard.press('Escape');
  await found(page);
  await button(page, 'Leave out').click();
  await button(page, 'Try again').click();
  await page.waitForFunction(() => document.querySelector('.scan .empty') && document.querySelectorAll('.problems p').length === 1);
  await button(page, 'Close').click();
  await button(page, 'Leave without it').waitFor();
  assert.equal(await active(page), 'Keep scanning', 'a photo that waits for another try is not thrown away unasked');
  await page.keyboard.press('Enter');
  assert.equal(await active(page), 'Choose photos');
  await give(page, () => button(page, 'Choose photos').click(), ['Paper receipt.jpg']);
  await found(page);
  await page.keyboard.press('Escape');
  await button(page, 'Leave without them').click();
  await over(page);
  assert.equal(await page.locator('.home').count(), 1, 'nothing was scanned, so home it is');
  assert.equal(await order(page), '');
  step('scan: a broken photo is named, and nobody loses a photo by one key');

  // Enter held a little too long goes one step, not through every photo.
  await give(page, () => page.getByRole('button', { name: 'Scan paper' }).click(), ['Paper form.jpg', 'Paper letter.jpg']);
  await found(page);
  await hold(page, 'Enter');
  assert.equal(await scanned(page), 'Photo 1 of 2');
  await flat(page);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.scan header p').textContent.trim() === 'Photo 2 of 2');
  await found(page);
  const [top] = await standing(page);
  await corner(page, 'Top left corner').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await button(page, 'Straighten').click();
  await flat(page);
  await page.getByRole('radio', { name: 'Grey' }).check();
  await flat(page);
  await closedInTheMiddle(page, () => button(page, 'Next page').click());
  await found(page);
  assert.match(await page.locator('.problems').first().textContent(), /closed before this photo became a page/);
  const [moved] = await standing(page);
  assert.ok(moved.x > top.x + 0.02, 'its corners stand where they were set');
  await button(page, 'Straighten').click();
  await flat(page);
  assert.equal(await page.getByRole('radio', { name: 'Grey' }).isChecked(), true);
  await button(page, 'Done').click();
  await over(page);
  await settled(page, 'A1 A2');
  await page.reload();
  await settled(page, 'A1 A2');
  assert.equal(await page.locator('.scan').count(), 0, 'it comes back once');
  step('scan: an accepted photo comes back when the browser was closed before its page was made');
  await page.getByRole('button', { name: 'Clear the table' }).click();
  await page.getByRole('button', { name: 'Clear the table' }).click();

  // A photo that already lies on the table, with keys only.
  await choose(page, 'Choose files', ['Lease agreement.pdf', 'Paper letter.jpg']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1');
  await cell(page, 'B1').dblclick();
  const loupe = page.locator('.loupe');
  await loupe.locator('canvas.drawn').waitFor();
  await loupe.getByRole('button', { name: 'Straighten' }).click();
  await found(page);
  await page.keyboard.press('Enter');
  await flat(page);
  assert.equal(await active(page), 'Done');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  await over(page);
  await loupe.getByRole('button', { name: 'Adjust scan' }).waitFor();
  await page.keyboard.press('Escape');
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1');
  await cell(page, 'A1').dblclick();
  await loupe.locator('canvas.drawn').waitFor();
  assert.equal(await loupe.getByRole('button', { name: /Straighten|Adjust scan/ }).count(), 0, 'a page of a PDF is no photo');
  await page.keyboard.press('Escape');
  step('scan: a photo on the table is laid flat from the close-up, and keys change nothing behind the scanner');

  // The table can show a photo that breaks off, but it cannot be laid flat.
  await choose(page, 'Add files', ['Cut off.jpg']);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 C1');
  await cell(page, 'C1').dblclick();
  await loupe.getByRole('button', { name: 'Straighten' }).click();
  await page.locator('.problems').waitFor();
  await over(page);
  assert.match(await page.locator('.problems').textContent(), /Cut off\.jpg: this could not be read as a photo/);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1');
  step('scan: no other photo can take the place of one that cannot be read');

  // Files that are no photos go to the table while somebody scans, and the scan stays together.
  await give(page, () => page.locator('header').getByRole('button', { name: 'Scan' }).click(), ['Paper form.jpg']);
  await found(page);
  await button(page, 'Straighten').click();
  await flat(page);
  const [cancelled] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Next page').click()]);
  assert.ok(cancelled);
  await page.waitForFunction(() => document.querySelector('.scan header p').textContent.trim() === '1 page on the table');
  await drop(page, ['Invoice 0419.pdf', 'Paper receipt.jpg']);
  await found(page);
  await button(page, 'Straighten').click();
  await flat(page);
  await button(page, 'Done').click();
  await over(page);
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 C1 C2 D1');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+z');
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+Shift+z');
  await settled(page, 'A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 C1 C2 D1');
  step('scan: a PDF dropped in between lands on the table, the scan stays together, and every page can be undone');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function scanTouch({ page, problems, context }, { step, settled }) {
  page.setDefaultTimeout(10_000);
  const cdp = await context.newCDPSession(page);
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const chooser = await give(page, () => page.getByRole('button', { name: 'Scan paper' }).tap(), ['Paper letter.jpg']);
  assert.equal(await chooser.element().getAttribute('capture'), 'environment', 'the camera on the back opens');
  assert.equal(await chooser.element().getAttribute('accept'), 'image/*');
  await found(page);
  const small = () => page.evaluate(() => [...document.querySelectorAll('.scan button, .scan label')].flatMap((e) => { const b = e.getBoundingClientRect(); return b.width < 44 || b.height < 44 || b.left < -28 || b.right > innerWidth + 28 ? [`${e.ariaLabel ?? e.textContent.trim()} ${Math.round(b.width)}x${Math.round(b.height)}`] : []; }));
  assert.deepEqual(await small(), []);
  const at = await corner(page, 'Bottom left corner').boundingBox();
  const [x, y] = [at.x + at.width / 2 + 8, at.y + at.height / 2 - 6];
  await finger('touchStart', x, y);
  for (let i = 1; i <= 5; i++) await finger('touchMove', x + i * 6, y - i * 4);
  const glass = await page.locator('.glass').boundingBox();
  assert.ok(glass.x + glass.width < x || glass.y + glass.height < y - 20, 'the glass is not under the finger');
  await finger('touchEnd');
  const now = await corner(page, 'Bottom left corner').boundingBox();
  assert.ok(Math.abs(now.x - at.x - 30) < 2 && Math.abs(now.y - at.y + 20) < 2, 'the corner follows a finger');
  await give(page, () => button(page, 'Retake').tap(), ['Paper form.jpg']);
  await page.waitForFunction(() => { const c = document.querySelector('.scan .stage canvas'); return c && c.height > c.width; });
  await found(page);
  await button(page, 'Straighten').tap();
  await flat(page);
  assert.deepEqual(await small(), []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  step('scan on a phone: the camera opens at once, a finger sets the corners, and a photo can be taken again');

  const again = await give(page, () => button(page, 'Next page').tap(), ['Paper receipt.jpg']);
  assert.equal(await again.element().getAttribute('capture'), 'environment', 'the camera opens again in the same press');
  await found(page);
  await button(page, 'Straighten').tap();
  await flat(page);
  const [closed] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Next page').tap()]);
  assert.ok(closed);
  await page.waitForFunction(() => document.querySelector('.scan header p').textContent.trim() === '2 pages on the table');
  assert.deepEqual(await small(), []);
  await button(page, 'Done').tap();
  await over(page);
  await settled(page, 'A1 A2');
  step('scan on a phone: page after page, and closing the camera loses nothing');

  await page.locator('header').getByRole('button', { name: 'Scan' }).tap().then(() => page.waitForEvent('filechooser', { timeout: 500 }).catch(() => {}));
  await give(page, () => button(page, 'Choose photos').tap(), ['Paper form.jpg', 'Paper letter.jpg', 'Paper receipt.jpg']);
  await found(page);
  assert.equal(await button(page, 'Retake').count(), 0, 'the camera cannot take a chosen photo again');
  await button(page, 'Leave out').tap();
  await page.waitForFunction(() => document.querySelector('.scan header p').textContent.trim() === 'Photo 2 of 3');
  await found(page);
  assert.deepEqual(await small(), []);
  await button(page, 'Close').tap();
  await button(page, 'Leave without them').tap();
  await over(page);
  await settled(page, 'A1 A2');
  step('scan on a phone: one of several chosen photos can be left out');
  assert.deepEqual(problems, []);
  await context.close();
}
