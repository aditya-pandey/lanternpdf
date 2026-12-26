// Checks that the table is kept, restored and cleared as promised, in real Chrome: node scripts/keep.mjs
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { rolldown } from 'rolldown';

const src = (file) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));
const make = async (input) => (await (await rolldown({ input })).generate({ format: 'esm' })).output[0].code;
const js = { '/session.js': await make(src('core/session.ts')), '/web.js': await make(src('host/web.ts')) };
const server = createServer((q, r) => { r.setHeader('content-type', js[q.url] ? 'text/javascript' : 'text/html'); r.end(js[q.url] ?? '<!doctype html><title>t</title>'); }).listen(0, '127.0.0.1');
await new Promise((up) => server.once('listening', up));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const url = `http://127.0.0.1:${server.address().port}/`;
const results = [];
const check = (name, ok, note = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${note}`); };
const fresh = async () => { const c = await browser.newContext(); const open = async () => { const p = await c.newPage(); await p.goto(url); return p; }; return { c, open }; };
const claim = (p) => p.evaluate(async () => { const t = performance.now(); const s = await import('/session.js'); const got = await s.claim(); return { got, ms: Math.round(performance.now() - t) }; });
const recipe = "{ at: 1, ops: [{ do: 'add', sources: [{ id: 'a' }], pages: [], before: null }] }";
const limit = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('took too long')), ms))]);
const test = async (name, work) => { const f = await fresh(); try { await limit(work(f), 20000); } catch (e) { check(name, false, e.message.split('\n')[0]); } await f.c.close(); };

await Promise.all([
  test('second window', async ({ open }) => {
    const a = await open(), b = await open();
    const one = await claim(a), two = await claim(b);
    check('the first window keeps its table, the second is told', one.got && !two.got, JSON.stringify([one, two]));
    await a.close();
    const three = await claim(await open());
    check('after the first closes, a new window keeps its table', three.got, JSON.stringify(three));
  }),
  test('both at once', async ({ open }) => {
    const pages = await Promise.all([open(), open(), open()]);
    const all = await Promise.all(pages.map(claim));
    check('three windows at once: exactly one keeps its table', all.filter((x) => x.got).length === 1, JSON.stringify(all));
  }),
  test('slow to let go', async ({ open }) => {
    const old = await open(), now = await open();
    // Held by a page that is on its way out: it does not answer, and lets go after two seconds.
    await old.evaluate(() => new Promise((up) => { navigator.locks.request('lantern-pdf', () => (up(), new Promise((r) => setTimeout(r, 2000)))); }));
    const got = await claim(now);
    check('a page that takes 2 s to let go is not another window', got.got, JSON.stringify(got));
  }),
  test('reloads', async ({ open }) => {
    const p = await open(); const cdp = await p.context().newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const all = [];
    for (let i = 0; i < 15; i++) { all.push(await claim(p)); await p.reload(); }
    check('15 reloads on a slowed machine all keep the table', all.every((x) => x.got), `slowest ${Math.max(...all.map((x) => x.ms))} ms`);
  }),
  test('leftover', async ({ open }) => {
    const p = await open();
    const got = await p.evaluate(`(async () => { const s = await import('/session.js');
      await s.keepFile('a', new Blob(['good'])); await s.keepRecipe(${recipe}, new Set(['a'])); await s.keepFile('stray', new Blob(['half']));
      const back = await s.recall(); const again = await s.recall();
      return { ids: [...back.files.keys()], text: await back.files.get('a').text(), again: [...again.files.keys()] }; })()`);
    check('a leftover file is not handed to the table', got.ids.join() === 'a' && got.text === 'good' && got.again.join() === 'a', JSON.stringify(got));
  }),
  test('tidying fails', async ({ open }) => {
    const p = await open();
    const got = await p.evaluate(`(async () => { const s = await import('/session.js');
      await s.keepFile('a', new Blob(['good'])); await s.keepRecipe(${recipe}, new Set(['a'])); await s.keepFile('stray', new Blob(['half']));
      const real = IDBObjectStore.prototype.delete; IDBObjectStore.prototype.delete = function (k) { const r = real.call(this, k); this.transaction.abort(); return r; };
      try { return [...(await s.recall()).files.keys()].join(); } catch (e) { return 'lost: ' + e?.message; } })()`);
    check('a device that refuses to tidy still gives the table back', got === 'a', got);
  }),
  test('closed while clearing', async ({ open }) => {
    const p = await open();
    await p.evaluate(`(async () => { const s = await import('/session.js');
      await s.keepFile('a', new Blob(['good'])); await s.keepRecipe(${recipe}, new Set(['a']));
      const older = s.keepRecipe(${recipe}, new Set(['a'])); s.clearing(); await older; })()`);
    await p.reload();
    const first = await p.evaluate(`import('/session.js').then(async (s) => (await s.recall()) === null)`);
    check('closing before a clear has finished does not bring the table back', first);
    const next = await p.evaluate(`(async () => { const s = await import('/session.js');
      await s.keepFile('a', new Blob(['new'])); await s.keepRecipe(${recipe}, new Set(['a'])); s.clearing(); await s.forget();
      await s.keepFile('a', new Blob(['new'])); await s.keepRecipe(${recipe}, new Set(['a'])); return 1; })()`);
    await p.reload();
    const later = await p.evaluate(`import('/session.js').then(async (s) => (await s.recall())?.files.size ?? 0)`);
    check('a table made after clearing is kept', next === 1 && later === 1);
  }),
  test('a clear that failed', async ({ open }) => {
    const p = await open();
    const got = await p.evaluate(`(async () => { const s = await import('/session.js');
      await s.keepFile('a', new Blob(['old'])); await s.keepRecipe(${recipe}, new Set(['a']));
      const real = IDBObjectStore.prototype.clear; IDBObjectStore.prototype.clear = function () { const r = real.call(this); this.transaction.abort(); return r; };
      s.clearing(); const failed = await s.forget().then(() => false, () => true); IDBObjectStore.prototype.clear = real;
      await s.keepFile('a', new Blob(['new'])); await s.keepRecipe(${recipe}, new Set(['a'])); return failed; })()`);
    await p.reload();
    const back = await p.evaluate(`import('/session.js').then(async (s) => (await (await s.recall())?.files.get('a')?.text()) ?? 'nothing')`);
    check('a table made after a failed clear is kept', got && back === 'new', back);
  }),
  test('closed while a file is stored', async ({ open }) => {
    const p = await open();
    const more = (id, at) => `{ at: ${at}, ops: [{ do: 'add', sources: [{ id: 'a' }], pages: [], before: null }, { do: 'turn', ids: ['${id}'], by: 90 }] }`;
    const kept = () => p.evaluate(`import('/session.js').then(async (s) => { const back = await s.recall(); return back ? [back.recipe.at, back.recipe.ops[1]?.ids[0], [...back.files.keys()].join()].join() : 'nothing'; })`);
    await p.evaluate(`(async () => { const s = await import('/session.js'); await s.keepFile('a', new Blob(['good'])); await s.keepFile('stray', new Blob(['half']));
      await s.keepRecipe(${recipe}, new Set(['a', 'stray'])); s.note(${more('one', 1)}); s.note(${more('two', 2)}); })()`);
    await p.reload();
    const first = await kept();
    await p.reload();
    check('the last change comes back though its turn never came', first === '2,two,a' && (await kept()) === first, first);
    await p.evaluate(`(async () => { const s = await import('/session.js'); const older = ${more('three', 1)}, newer = ${more('four', 2)};
      s.note(older); s.note(newer); await s.keepRecipe(older, new Set(['a'])); })()`);
    await p.reload();
    const second = await kept();
    check('an older change that was stored does not replace the newest', second === '2,four,a', second);
    await p.evaluate(`(async () => { const s = await import('/session.js'); const last = ${more('five', 1)}; s.note(last); await s.keepRecipe(last, new Set(['a']));
      s.note({ at: 1, ops: [{ do: 'add', sources: [{ id: 'gone' }], pages: [], before: null }] }); })()`);
    await p.reload();
    const third = await kept();
    check('a change whose file is not here is passed over', third === '1,five,a', third);
    await p.evaluate(`(async () => { const s = await import('/session.js'); s.note(${more('six', 2)}); s.clearing(); await s.forget(); })()`);
    const left = await p.evaluate(() => JSON.stringify(localStorage));
    await p.reload();
    check('clearing leaves no such change behind', !left.includes('six') && (await kept()) === 'nothing', left);
  }),
  // Chrome writes localStorage to disk late, so after a crash it can be older than the database.
  test('a crash', async ({ open }) => {
    const p = await open();
    const table = (id, by) => `{ at: 2, ops: [{ do: 'add', sources: [{ id: '${id}' }], pages: [], before: null }, { do: 'turn', ids: ['x'], by: ${by} }] }`;
    const kept = () => p.evaluate(`import('/session.js').then(async (s) => { const back = await s.recall(); return back ? [back.recipe.ops[1]?.by, [...back.files.keys()].join()].join() : 'nothing'; })`);
    await p.evaluate(`(async () => { const s = await import('/session.js'); const old = ${table('a', 90)}, now = ${table('b', 270)};
      await s.keepFile('a', new Blob(['a'])); s.note(old); const before = { ...localStorage }; await s.keepRecipe(old, new Set(['a']));
      await s.keepFile('b', new Blob(['b'])); s.note(now); await s.keepRecipe(now, new Set(['a', 'b'])); Object.assign(localStorage, before); })()`);
    await p.reload();
    const first = await kept();
    check('after a crash an older change does not replace the stored table', first === '270,b', first);
    await p.evaluate(`(async () => { const s = await import('/session.js'); await s.recall(); s.clearing(); const before = { ...localStorage }; await s.forget();
      const now = ${table('c', 90)}; await s.keepFile('c', new Blob(['c'])); s.note(now); await s.keepRecipe(now, new Set(['c'])); Object.assign(localStorage, before); })()`);
    await p.reload();
    const second = await kept();
    check('after a crash an older clear does not take a newer table', second === '90,c', second);
    await p.evaluate(`(async () => { const s = await import('/session.js'); await s.recall(); s.note(${table('gone', 90)}); })()`);
    await p.reload();
    await kept();
    const left = await p.evaluate(() => JSON.stringify(localStorage));
    check('a change that can never come back leaves no names behind', !left.includes('gone'), left);
  }),
  test('a start that cannot store', async ({ open }) => {
    const p = await open();
    const table = (id) => `{ at: 1, ops: [{ do: 'add', sources: [{ id: '${id}' }], pages: [], before: null }] }`;
    await p.evaluate(`(async () => { const s = await import('/session.js'); const old = ${table('a')};
      await s.keepFile('a', new Blob(['a'])); await s.keepRecipe(old, new Set(['a'])); await s.keepFile('b', new Blob(['b'])); s.note(${table('b')}); })()`);
    await p.reload();
    const first = await p.evaluate(`(async () => { const s = await import('/session.js');
      const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...a) { const r = put.apply(this, a); this.transaction.abort(); return r; };
      return [...(await s.recall()).files.keys()].join(); })()`);
    // A crash can take the note with it. Then the stored table is all there is.
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    const second = await p.evaluate(`import('/session.js').then((s) => s.recall()).then((back) => [...back.files.keys()].join(), (e) => e.message)`);
    check('a start that cannot store the newest change deletes nothing', first === 'b' && second === 'a', `${first}, ${second}`);
  }),
  test('blocked save', async ({ open }) => {
    const p = await open();
    const got = await p.evaluate(async () => {
      const { webHost } = await import('/web.js');
      const say = async () => { try { return String(await webHost.save('A.pdf', new Blob(['x']))); } catch (e) { return 'error: ' + e.message; } };
      window.showSaveFilePicker = async () => ({ name: 'A.pdf', createWritable: async () => ({ write: async () => {}, close: async () => { throw new DOMException('Blocked by Safe Browsing.', 'AbortError'); } }) });
      const blocked = await say();
      window.showSaveFilePicker = async () => { throw new DOMException('no', 'AbortError'); };
      return { blocked, changedMind: await say() };
    });
    check('a blocked save says so, a cancelled one stays quiet', got.blocked.startsWith('error') && got.changedMind === 'null', JSON.stringify(got));
  }),
]);
await browser.close(); server.close();
console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
if (!results.every(Boolean)) process.exitCode = 1;
