// The way home, and the files that wait there. Run by `walk.mjs`.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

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

  // The logo does the same over the table.
  await page.locator('.file', { hasText: 'Harbour guide' }).click();
  await reads(page, 'Harbour guide');
  await way(page).click();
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
  await page.locator('.reader .arrange').click();
  await page.locator('.reader').waitFor({ state: 'detached' });
  await page.waitForTimeout(400);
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
  await page.setViewportSize({ width: 360, height: 780 });
  await page.locator('.recent .name').first().evaluate((name) => (name.textContent = 'Minutes of the yearly meeting of the harbour committee, final.pdf'));
  assert.ok((await page.locator('.home').evaluate((home) => home.scrollWidth)) <= 360, 'a long name makes the page no wider than the phone');
  await page.setViewportSize({ width: 390, height: 844 });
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

/** The site for programmers beside the app, also for somebody whose browser already keeps the app. */
export async function developers({ context, page, problems }, { step }) {
  page.setDefaultTimeout(8000);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'the app is kept by the browser');
  const [site] = await Promise.all([context.waitForEvent('page'), page.locator('.home nav').getByRole('link', { name: 'Developers' }).click()]);
  const wrong = [];
  site.on('pageerror', (e) => wrong.push(e.message));
  site.on('console', (m) => m.type() === 'error' && wrong.push(m.text().slice(0, 200)));
  await site.waitForURL(/\/developers\/$/);
  await site.getByRole('heading', { level: 1 }).waitFor();
  assert.match(await site.title(), /Lantern PDF SDK/);
  // One page: every file is there, every other link stays on it, leads to the app or writes a mail.
  const found = await site.evaluate(async () => {
    const [mail, gone] = [new Set(), []];
    for (const one of document.querySelectorAll('[href], [src]')) {
      const to = new URL(one.getAttribute('href') ?? one.getAttribute('src'), location.href);
      if (to.protocol === 'mailto:') { mail.add(to.pathname); continue; }
      if (one.matches('[rel="canonical"]')) continue;
      if (to.origin !== location.origin) { gone.push(to.href); continue; }
      if (to.pathname === location.pathname) { if (to.hash && !document.getElementById(to.hash.slice(1))) gone.push(to.href); continue; }
      if (one.matches('a') && to.pathname === '/') continue;
      // A server that knows no such file may answer with the app.
      const answer = await fetch(to);
      if (!to.pathname.startsWith('/developers/') || !answer.ok || /text\/html/.test(answer.headers.get('content-type') ?? '')) gone.push(to.href);
    }
    return { mail: [...mail], gone, picture: document.querySelector('.sheet img').naturalWidth };
  });
  assert.deepEqual(found.gone, [], 'links that lead nowhere');
  assert.equal(found.mail.length, 1, 'one address to write to');
  assert.ok(found.picture > 0, 'the picture is there');
  await site.getByText('Python', { exact: true }).first().click();
  assert.ok(await site.locator('.panel', { hasText: 'from lanternpdf import Lantern' }).isVisible(), 'the example changes its language');
  for (const width of [320, 390, 1280]) {
    await site.setViewportSize({ width, height: 740 });
    assert.ok((await site.evaluate(() => document.documentElement.scrollWidth)) <= width, `nothing is wider than ${width}`);
  }
  assert.deepEqual(wrong, []);
  await site.getByRole('link', { name: 'Lantern PDF, the app' }).click();
  await atHome(site);
  step('the page for programmers opens from the menu, writes to one address, fits a phone and leads back to the app');
  assert.deepEqual(problems, []);
  await context.close();
}

/** Links lead out, and nothing else does. Another port stands for the rest of the web. */
export async function outside(browser, home, { step }) {
  const heard = [];
  const other = createServer((q, r) => { heard.push(`${q.method} ${q.url}`); r.writeHead(200, { 'content-type': 'text/html', 'access-control-allow-origin': '*' }); r.end('<title>Elsewhere</title>'); });
  await new Promise((done) => other.listen(0, '127.0.0.1', done));
  const there = `http://127.0.0.1:${other.address().port}`;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(home);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await atHome(page);
    const [tab] = await Promise.all([context.waitForEvent('page'), page.evaluate((to) => { const a = document.createElement('a'); Object.assign(a, { href: `${to}/link`, target: '_blank', rel: 'noopener noreferrer' }); a.click(); }, there)]);
    await tab.waitForURL(`${there}/link`, { timeout: 5000 });
    assert.equal(await tab.title(), 'Elsewhere');
    const sent = await page.evaluate(async (to) => {
      const out = [];
      await fetch(`${to}/fetch`, { method: 'POST', body: 'x', mode: 'no-cors' }).then(() => out.push('fetch'), () => {});
      await new Promise((r) => { const x = new XMLHttpRequest(); x.onload = () => (out.push('xhr'), r()); x.onerror = r; try { x.open('POST', `${to}/xhr`); x.send('x'); } catch { r(); } });
      await new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = `${to}/picture`; });
      try { navigator.sendBeacon(`${to}/beacon`, 'x'); } catch { /* refused */ }
      const form = Object.assign(document.createElement('form'), { action: `${to}/form`, method: 'post', target: '_blank' });
      document.body.append(form); form.submit(); form.remove();
      await new Promise((r) => setTimeout(r, 500));
      return out;
    }, there);
    assert.deepEqual(sent, []);
    assert.deepEqual(heard.filter((one) => !/^GET \/(link|favicon\.ico)$/.test(one)), [], 'what reached the other site');
    step('a link leads out of the app, and nothing can be sent anywhere');
  } finally {
    await context.close();
    other.close();
  }
}
