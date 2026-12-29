// The way home, and the files that wait there. Run by `walk.mjs`.
import assert from 'node:assert/strict';

const samples = 'fixtures/out/samples';
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function pick(page, files, name = 'Choose files') {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, name).click()]);
  await chooser.setFiles(files.map((f) => `${samples}/${f}`));
}
/** While a file is read, the table under it has the same button, out of reach. */
const way = (page) => page.locator('.home-way').last();
const reads = (page, title) => page.locator('.reader h2', { hasText: title }).waitFor();
const pages = (page) => page.locator('[data-page]').count();
const atHome = (page) => button(page, 'Choose files').waitFor();
const left = (page) => page.locator('.home').waitFor({ state: 'detached' });
const names = (page) => page.locator('.recent .name').allTextContents();
const listed = (page, want) => page.waitForFunction((want) => JSON.stringify([...document.querySelectorAll('.recent .name')].map((n) => n.textContent)) === want, JSON.stringify(want));

export async function again({ context, page, problems }, { step, out }) {
  page.setDefaultTimeout(8000);
  await atHome(page);
  assert.equal(await page.locator('.open-again').count(), 0, 'nothing to go on with yet');
  await pick(page, ['Harbour guide.pdf']);
  await reads(page, 'Harbour guide');
  await way(page).click();
  await atHome(page);
  await listed(page, ['Harbour guide.pdf']);
  assert.match(await page.locator('.recent .more').textContent(), /^Today, 9 pages$/);
  assert.equal(await page.locator('.table-below').count(), 0);
  step('from reading, Home leads home, and the file is listed there');

  // The logo does the same, over a file and over the table.
  await page.locator('.file', { hasText: 'Harbour guide' }).click();
  await reads(page, 'Harbour guide');
  await page.locator('.reader .logo-way').click();
  await atHome(page);

  // Several files lie on the table, and each of them is listed.
  await pick(page, ['Lease agreement.pdf', 'Invoice 0419.pdf']);
  await left(page);
  assert.equal(await pages(page), 10);
  await page.locator('[data-page]').nth(2).focus();
  await page.keyboard.press('r');
  await page.locator('.app > header .logo-way').click();
  await atHome(page);
  assert.match(await page.locator('.table-below').textContent(), /10 pages from 2 files/);
  assert.deepEqual(new Set(await names(page)), new Set(['Harbour guide.pdf', 'Lease agreement.pdf', 'Invoice 0419.pdf']));
  await page.screenshot({ path: `${out}/home-again.png` });

  // The table under it cannot be changed from here, by no key and no press.
  for (const key of ['Delete', 'r', 'c', ' ', 'ControlOrMeta+z', 'ControlOrMeta+a']) await page.keyboard.press(key);
  assert.equal(await page.locator('.app > header, .app > .middle, .app > aside').evaluateAll((all) => all.every((e) => e.inert)), true);
  await page.keyboard.press('Escape');
  await left(page);
  assert.equal(await pages(page), 10);
  assert.match(await page.locator('aside').textContent(), /1 page turned|Turned 1 page|turned/i, 'the turn is still there');
  assert.equal(await page.locator('.lifted').count(), 0);
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? ''), /page 3/, 'the keyboard is back on its page');
  step('Home and back leaves the table and the keyboard where they were');

  // A recent file opens over the table, and closing it leads back home.
  await way(page).click();
  await atHome(page);
  await page.locator('.file', { hasText: 'Harbour guide' }).click();
  await reads(page, 'Harbour guide');
  assert.equal(await button(page, 'Close').count(), 0);
  await way(page).click();
  await atHome(page);
  assert.equal((await names(page))[0], 'Harbour guide.pdf', 'the last one opened stands first');
  assert.match(await page.locator('.table-below').textContent(), /10 pages/);
  await pick(page, ['Site plans.pdf']);
  await reads(page, 'Site plans');
  await page.locator('.reader').getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.locator('.reader').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.home').count(), 0, 'Arrange shows the table and not the home screen');
  assert.equal(await pages(page), 13);
  step('a recent file opens with one press, and Arrange adds it to the table');

  // With every page removed there is still a way back, as only Undo there brings them back.
  await page.locator('[data-page]').first().focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => !document.querySelector('[data-page]'));
  await way(page).click();
  await atHome(page);
  assert.match(await page.locator('.table-below').textContent(), /All were removed/);
  await page.locator('.table-below').click();
  await left(page);
  await page.locator('aside').getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await pages(page), 13);
  step('after all pages were removed, Home still leads back, and Undo brings them back');

  // It is all still there after a reload, and what is taken off is gone for good.
  await page.waitForTimeout(400);
  await page.reload();
  await page.locator('[data-page]').first().waitFor();
  await way(page).click();
  await atHome(page);
  assert.equal((await names(page)).length, 4);
  await button(page, 'Take Harbour guide.pdf off the list').click();
  await page.waitForFunction(() => document.querySelectorAll('.recent .file').length === 3);
  await button(page, 'Clear list').click();
  await page.locator('.recent').waitFor({ state: 'detached' });
  const kept = await page.evaluate(() => new Promise((done) => {
    const open = indexedDB.open('lantern-pdf-recent');
    open.onsuccess = () => {
      const t = open.result.transaction(['list', 'files']);
      const counts = ['list', 'files'].map((n) => t.objectStore(n).count());
      t.oncomplete = () => done(counts.map((c) => c.result));
    };
  }));
  assert.deepEqual(kept, [0, 0], 'no copy stays behind');
  await page.locator('.table-below').click();
  await left(page);
  assert.equal(await pages(page), 13, 'the table does not depend on the list');
  step('recent files outlive a reload, and leave no copy once they are cleared');
  assert.deepEqual(problems, []);
  await context.close();
}

export async function againTouch({ context, page, problems }, { step, out }) {
  page.setDefaultTimeout(8000);
  await atHome(page);
  await pick(page, ['Harbour guide.pdf']);
  await reads(page, 'Harbour guide');
  const fits = async (where, box) => {
    for (const [width, height] of [[320, 568], [360, 740], [390, 844], [667, 331], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(200);
      for (const b of await page.locator(`${box} button:visible`).all()) {
        const r = await b.boundingBox();
        assert.ok(r.x >= -0.5 && r.x + r.width <= width + 0.5 && r.width >= 40 && r.height >= 37, `${await b.evaluate((e) => e.ariaLabel || e.textContent)} is whole ${where} at ${width}: ${Math.round(r.x)} to ${Math.round(r.x + r.width)}`);
      }
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
  };
  await fits('in the reader', '.reader > header');
  await way(page).tap();
  await atHome(page);
  await pick(page, ['Lease agreement.pdf', 'Invoice 0419.pdf']);
  await left(page);
  await fits('on the table', '.app > header');
  await way(page).tap();
  await atHome(page);
  await fits('at home', '.open-again');
  await page.screenshot({ path: `${out}/home-again-phone.png` });
  // The abilities are still there, further down.
  const can = page.getByRole('list', { name: 'What it does' });
  await can.scrollIntoViewIfNeeded();
  const [a, b] = [await can.boundingBox(), await page.locator('.open-again').boundingBox()];
  assert.ok(a.y >= b.y + b.height - 1, 'the abilities stand below the list');
  await page.locator('.table-below').tap();
  await left(page);
  // A file read over the table can be closed to go back to the table, not only home.
  await page.locator('[data-page]').first().waitFor();
  step('on a phone every button of the way home fits, down to 320 wide');
  assert.deepEqual(problems, []);
  await context.close();
}
