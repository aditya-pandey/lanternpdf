// Walks through the Android app on a virtual or a real phone, together with a second app that shares files both ways:
//   npm run android -- --test && node scripts/walk-android.mjs [opener] [in] [out] [cloud] [crop] [guard] [edit] [scan] [life]
// It needs a phone that `adb devices` shows. On a real one it only adds and removes the two test apps and files called "LPwalk ...".
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import * as phone from './phone.mjs';
import { pack, sign, testKey } from './android-tools.mjs';
import { shoot } from '../fixtures/photos.ts';
import { asJpeg } from '../fixtures/scans.ts';
import { offer, stamped } from '../fixtures/to-edit.mjs';

const { adb, app, shell, sleep, until } = phone;
const wanted = process.argv.slice(2);
const out = 'fixtures/out/walk-android';
mkdirSync(out, { recursive: true });
const sum = (bytes) => createHash('sha256').update(bytes).digest('hex');

let [page, failed, count, last] = [null, 0, 0, Date.now()];
async function check(name, work) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  count++;
  try {
    const note = await work();
    console.log('ok  ', `${name}${note ? ` | ${note}` : ''} (${((Date.now() - last) / 1000).toFixed(1)} s)`);
  } catch (error) {
    failed++;
    writeFileSync(`${out}/fault-${count}.png`, phone.picture());
    console.log('FAIL', name, '|', String(error.message ?? error).split('\n').slice(0, 4).join(' ').slice(0, 500), `(${out}/fault-${count}.png)`);
  }
  last = Date.now();
}
const must = (value, message) => { if (!value) throw new Error(message); };
const same = (is, want, what) => must(JSON.stringify(is) === JSON.stringify(want), `${what}: ${JSON.stringify(is)} instead of ${JSON.stringify(want)}`);

async function open() {
  phone.start();
  page = await phone.page();
  page.setDefaultTimeout(8000);
  await page.waitForFunction(() => document.querySelector('.home, [data-page], .reader, .scan'));
}
/** As new, with nothing on the table. */
async function fresh() {
  shell(`pm clear ${app}`);
  // Android removes the old window half a second later, and would close a new app together with it.
  await sleep(900);
  await open();
}
const press = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
/** While a page is lifted, its name says that all pages go out. */
const EXPORT = /^Export (PDF|all pages)$/;
/** On a phone it is in the menu of the reader. */
const arrange = async () => { await press('More'); await page.locator('.reader .arrange').click(); };
const order = () => page.evaluate(() => [...document.querySelectorAll('.cell .label')].map((e) => e.textContent.replace(/\s/g, '')).join(' '));
const ours = () => phone.front().startsWith(`${app}/`);
const problems = () => page.evaluate(() => [...document.querySelectorAll('.problems p')].map((p) => p.textContent));
const names = () => page.evaluate(() => [...document.querySelectorAll('.sources .name')].map((n) => n.textContent));

/** The second app hands over files. */
const hand = (files, { how = 'send', type = 'application/pdf' } = {}) => shell(`am start -W -n other.app/.Hand --es to ${app} --es files '${files}' --es how ${how} --es type '${type}'`);
const heard = () => shell('logcat -d -s OtherApp:I').split('\n').filter((l) => /OtherApp:|OtherApp /.test(l)).map((l) => l.replace(/.*OtherApp\s*:\s*/, ''));

// Preparing
const other = 'fixtures/out/android-other';
sign(pack({ out: other, manifest: 'fixtures/android-other/AndroidManifest.xml', java: 'fixtures/android-other/java' }), `${other}/other.apk`, ...testKey());
// What a walk before this one chose for opening PDFs goes with it.
if (shell('pm list packages other.app').trim()) adb('uninstall', 'other.app');
adb('install', '-r', `${other}/other.apk`);
adb('install', '-r', 'fixtures/out/android/lantern-pdf-test.apk');
if (!existsSync('fixtures/out/plain.pdf')) execFileSync('node', ['fixtures/plain.mjs', 'fixtures/out/plain.pdf']);
writeFileSync(`${out}/sample.jpg`, asJpeg(shoot(7, { long: 1600, sheet: 'letter', ground: 'dark wood', frame: 'inside' }).photo, 92));
execFileSync('sips', ['-s', 'format', 'heic', `${out}/sample.jpg`, '--out', `${out}/sample.heic`], { stdio: 'ignore' });
const give = (from, name) => {
  adb('push', from, `/data/local/tmp/${name}`);
  shell(`chmod 644 /data/local/tmp/${name}; run-as other.app mkdir -p files; run-as other.app cp /data/local/tmp/${name} files/${name}; rm /data/local/tmp/${name}`);
};
give('fixtures/out/plain.pdf', 'sample.pdf');
give(`${out}/sample.jpg`, 'sample.jpg');
give(`${out}/sample.heic`, 'sample.heic');
shell('rm -rf /sdcard/Download/LPwalk* /sdcard/Documents/LPwalk*; mkdir -p "/sdcard/Documents/LPwalk folder"');

const parts = {
  async opener() {
    /** What stands on the screen, whichever app drew it, and a tap on one of the words. */
    const seen = () => shell('uiautomator dump /sdcard/LPwalk.xml >/dev/null; cat /sdcard/LPwalk.xml; rm /sdcard/LPwalk.xml');
    const tap = (words) => until(words, () => {
      const at = seen().match(new RegExp(`text="${words}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, 'i'));
      if (!at) return false;
      const [, a, b, c, d] = at.map(Number);
      shell(`input tap ${(a + c) / 2} ${(b + d) / 2}`);
      return true;
    }, 15);
    const button = () => page.getByRole('button', { name: 'Set as default' });
    /** Android forgets what was chosen for an app when the app goes. */
    const forget = () => (adb('uninstall', app), adb('install', 'fixtures/out/android/lantern-pdf-test.apk'));
    const second = (on) => shell(`am start -W -n other.app/.Hand --es viewer ${on ? 'on' : 'off'}`);
    await fresh();
    await check('where no other app opens PDFs there is nothing to choose', async () => {
      await sleep(700);
      must(!(await button().count()), 'the button is there');
    });
    second(true);
    await fresh();
    await check('Android asks once, and then every PDF opens here', async () => {
      await button().click();
      await tap('Continue');
      await until('the question of Android', () => /Always/i.test(seen()), 15);
      writeFileSync(`${out}/opener.png`, phone.picture());
      if (!/text="Open with Lantern PDF Test"/i.test(seen())) await tap('Lantern PDF Test');
      await tap('Always');
      await page.getByText('PDFs open with Lantern PDF now.').waitFor();
      must(!(await button().count()), 'the button is still there');
      must(ours(), 'the app is not in front');
    });
    await check('a new start knows it too', async () => {
      shell(`am force-stop ${app}`);
      await sleep(900);
      await open();
      await sleep(700);
      must(!(await button().count()), 'the button is back');
    });
    await check('after the choice is taken back, the button returns', async () => {
      forget();
      await open();
      await button().waitFor();
    });
    await check('an app that was chosen before has to go first, and its settings open', async () => {
      hand('LPwalk%20bill.pdf', { how: 'view-any' });
      await tap('Other App');
      await tap('Always');
      await sleep(700);
      phone.start();
      await button().click();
      await until('its name', () => /Other App opens your PDFs now/.test(seen()));
      await tap('Open settings');
      await until('its settings', () => /settings/.test(phone.front()) && /Open by default/i.test(seen()), 15);
      writeFileSync(`${out}/opener-settings.png`, phone.picture());
    });
    second(false);
  },
  async in() {
    await fresh();
    await check('a PDF from another app opens for reading, and back leads to that app', async () => {
      hand('LPwalk bill.pdf'.replaceAll(' ', '%20'), { how: 'view' });
      await page.waitForSelector('.reader .leaf.drawn');
      same(await page.locator('.reader h2').textContent(), 'LPwalk bill.pdf', 'its name');
      phone.back();
      await until('the other app', () => !ours());
      await open();
      must(await page.locator('.home').count(), 'the home screen is not there afterwards');
    });
    await check('files without a size, a name or a type come in all the same', async () => {
      hand('pipe.pdf,nameless,octet,typeless.pdf,slow.pdf');
      await until('20 pages', async () => /20 pages/.test(await page.locator('footer p').textContent()), 15);
      await press(/^Job ticket/);
      same(await names(), ['pipe.pdf', 'File.pdf', 'Rechnung 2026.PDF', 'typeless.pdf', 'slow.pdf'], 'their names');
      phone.back();
    });
    await check('strange names do no harm, and faults are said in words', async () => {
      await fresh();
      hand('climb,long,rude.pdf,gone.pdf,broken.pdf');
      await until('what is wrong', async () => (await problems()).length >= 2, 15);
      const said = await problems();
      const all = await names();
      must(all.length === 3 && all[2] === 'rude.pdf' && all.every((n) => !n.includes('/') && n.length <= 124), `names on the table: ${all.map((n) => n.slice(0, 50))}`);
      must(said.length === 2 && said.every((p) => p.length < 260), `what was said: ${said.join(' | ')}`);
      return said.map((p) => p.slice(0, 90)).join(' / ');
    });
    await check('addresses that are no files of other apps are left alone', async () => {
      await fresh();
      hand(`content://${app}.lent/x/photo.jpg,file:///data/data/${app}/shared_prefs/x.pdf,LPwalk%20good.pdf`);
      await page.waitForSelector('.reader .leaf.drawn');
      same([await page.locator('.reader h2').textContent(), await problems()], ['LPwalk good.pdf', []], 'the one good file, and faults');
    });
    await check('photos come in, also a HEIC, which WebView cannot read', async () => {
      await fresh();
      hand('LPwalk%20one.jpg,LPwalk%20two.heic', { type: 'image/*' });
      await until('two pages', async () => (await order()) === 'A1 B1');
      same([await names(), await problems()], [['LPwalk one.jpg', 'LPwalk two.jpg'], []], 'files and faults');
    });
    await check('files can be chosen on the phone', async () => {
      await fresh();
      adb('push', 'fixtures/out/plain.pdf', '/sdcard/Download/LPwalk chosen.pdf');
      shell("content call --uri content://media/ --method scan_file --arg '/sdcard/Download/LPwalk chosen.pdf'");
      await press('Choose files');
      await phone.tap('LPwalk chosen.pdf');
      await page.waitForSelector('.reader .leaf.drawn');
      phone.back();
      await page.waitForSelector('.home');
      must(ours(), 'back left the app');
      await press('Choose files');
      await until('the window for files', () => !ours());
      phone.back();
      await until('the app', ours);
      same(await problems(), [], 'after choosing nothing');
    });
  },

  async out() {
    await fresh();
    hand('LPwalk%20bill.pdf');
    await page.waitForSelector('.reader .leaf.drawn');
    await arrange();
    await page.waitForSelector('[data-page]');
    const exported = async (name) => { await press(name); await page.getByRole('button', { name: 'Share' }).waitFor(); };
    await check('an export waits for a choice, and is saved whole', async () => {
      await exported(EXPORT);
      must(ours(), 'a window opened by itself');
      await press('Save');
      await phone.tap(/^save$/i);
      await page.locator('.result', { hasText: 'Saved LPwalk bill edited.pdf.' }).waitFor();
      const file = phone.bytes('/sdcard/Download/LPwalk bill edited.pdf');
      must(file.subarray(0, 5).toString() === '%PDF-' && /%%EOF\s*$/.test(file.subarray(-8).toString()), 'the file is not whole');
      const shown = await page.locator('.result strong').textContent();
      return `${file.length} bytes, "${shown}"`;
    });
    await check('nothing is saved when the window is closed, and saying so is not needed', async () => {
      await press('Save again');
      await until('the save window', () => !ours());
      phone.back();
      await until('the app', ours);
      same(await problems(), [], 'faults');
      same(shell('ls /sdcard/Download').trim().split('\n').filter((n) => n.startsWith('LPwalk bill')), ['LPwalk bill edited.pdf'], 'files');
    });
    await check('it is shared with another app, which reads it and nothing else', async () => {
      const saved = sum(phone.bytes('/sdcard/Download/LPwalk bill edited.pdf'));
      shell('logcat -c');
      await press('Share');
      await phone.tap('Other App');
      const told = await until('the other app to tell', () => { const all = heard(); return all.length >= 3 && all; });
      must(told[0].includes(saved) && /application\/pdf LPwalk bill edited\.pdf \d+$/.test(told[0]), `it got: ${told[0]}`);
      same(told.slice(1), ['write refused', 'climb refused'], 'what else it could do');
      await until('the app', ours);
    });
    await check('several files go into one folder, or to one app', async () => {
      await page.locator('[data-page]').nth(2).click();
      await page.keyboard.press('Escape');
      await page.locator('[data-page]').nth(2).focus();
      await page.keyboard.press('c');
      await exported('Export 2 PDFs');
      shell('logcat -c');
      await press('Share');
      await sleep(1000);
      // Where one app alone can take several files, Android does not ask.
      if (!heard().length) await phone.tap('Other App');
      const told = await until('two files', () => { const all = heard().filter((l) => l.startsWith('got')); return all.length === 2 && all; });
      await until('the app', ours);
      await press('Save');
      await until('the folder window', () => !ours());
      await folder('LPwalk folder');
      await page.locator('.result', { hasText: 'Saved 2 files in LPwalk folder.' }).waitFor();
      const there = shell("cd '/sdcard/Documents/LPwalk folder' && sha256sum *").trim().split('\n').map((l) => l.split(/\s+/)[0]).sort();
      same(there, told.map((l) => l.split(' ')[2]).sort(), 'checksums in the folder');
      same(there.length, 2, 'files in the folder');
    });
  },

  async reader() {
    await fresh();
    const long = 'LPwalk minutes of the yearly meeting of the harbour committee final.pdf';
    hand(long.replaceAll(' ', '%20'));
    await page.waitForSelector('.reader .leaf.drawn');
    await page.waitForSelector('[data-leaf="0"] [data-at]');
    await sleep(500);
    /** A place in the page, on the glass of the phone. The page lies below the strip at the top. */
    const glass = async (x, y) => {
      const [dots, high] = await page.evaluate(() => [devicePixelRatio, innerHeight]);
      const view = phone.screen().filter((n) => n.from === app).map((n) => n.box).find(([, a, , b]) => Math.abs(b - a - high * dots) < 4);
      return [x * dots + (view?.[0] ?? 0), y * dots + (view?.[1] ?? 0)];
    };
    await check('a finger held on a word brings the menu, and a note can be written over the keyboard', async () => {
      const box = await page.evaluate(() => {
        const r = [...document.querySelectorAll('[data-leaf="0"] [data-at]')].at(-1).getBoundingClientRect();
        return [r.x + Math.min(r.width / 2, 30), r.y + r.height / 2];
      });
      const [x, y] = await glass(...box);
      shell(`input swipe ${Math.round(x)} ${Math.round(y)} ${Math.round(x)} ${Math.round(y)} 900`);
      await page.locator('.chosen-menu').waitFor();
      writeFileSync(`${out}/reader-chosen.png`, phone.picture());
      await press('Add a note');
      await page.locator('.chosen-menu textarea').click();
      await sleep(1200);
      shell('input text ferry');
      await until('the note', async () => (await page.locator('.chosen-menu textarea').inputValue()) === 'ferry');
      writeFileSync(`${out}/reader-note.png`, phone.picture());
      const [bottom, high] = await page.evaluate(() => [document.querySelector('.chosen-menu').getBoundingClientRect().bottom, innerHeight]);
      must(bottom <= high, `the note lies under the keyboard: ${bottom} of ${high}`);
      for (let i = 0; i < 3 && (await page.locator('.chosen-menu').count()); i++) phone.back(), await sleep(400);
      must(ours() && (await page.locator('.reader').count()) && (await page.locator('.marked i').count()), 'the mark or the reader went');
    });
    await check('back closes a menu and not the file', async () => {
      await press('More');
      phone.back();
      await sleep(350);
      must(!(await page.locator('.menu').count()) && (await page.locator('.reader').count()), 'the menu stayed, or the file went');
    });
    await check('the open file is shared with its marks', async () => {
      shell('logcat -c');
      await press('Share');
      await sleep(1000);
      if (!heard().length) await phone.tap('Other App');
      const told = await until('the other app to tell', () => { const all = heard(); return all.length >= 3 && all; });
      must(/application\/pdf LPwalk minutes.*\.pdf \d+$/.test(told[0]), `it got: ${told[0]}`);
      await until('the app', ours);
      return told[0].slice(-60);
    });
    await check('the open file is printed by Android itself', async () => {
      await press('More');
      await press('Print');
      await until('the print window', () => /printspooler/.test(phone.front()), 15);
      await sleep(2500);
      writeFileSync(`${out}/reader-print.png`, phone.picture());
      must(!/could not|couldn|sorry/i.test(phone.screen().map((n) => n.text).join(' ')), 'Android could not show the file');
      phone.back();
      await until('the app', ours);
      same(await problems(), [], 'faults');
    });
    await check('the home screen fits, however long the name of a file is', async () => {
      await press('Home');
      await page.locator('.recent .name').first().waitFor();
      await sleep(600);
      writeFileSync(`${out}/reader-home.png`, phone.picture());
      const [wide, room] = await page.evaluate(() => [document.querySelector('.home').scrollWidth, innerWidth]);
      must(wide <= room, `${wide} of ${room}`);
      return `${room} wide`;
    });
  },

  async edit() {
    /** Chosen on the phone, like any file in Downloads. */
    const choose = async (path, name) => {
      adb('push', path, `/sdcard/Download/${name}`);
      shell(`content call --uri content://media/ --method scan_file --arg '/sdcard/Download/${name}'`);
      await fresh();
      await press('Choose files');
      await phone.tap(name);
      await page.waitForSelector('.reader .leaf.drawn');
      await sleep(500);
    };
    const pick = async (name) => { await press('More'); await page.locator('.menu').getByRole('button', { name, exact: true }).click(); };
    const save = async (name) => {
      await pick('Download');
      await phone.tap(/^save$/i);
      await until('the app', ours);
      const file = await until('the finished file', () => { const all = phone.bytes(`/sdcard/Download/${name}`); return /%%EOF\s*$/.test(all.subarray(-8).toString()) && all; });
      writeFileSync(`${out}/${name}`, file);
      return file;
    };
    /** Everything written in a PDF, as Apple reads it. */
    const words = (name) => {
      writeFileSync(`${out}/words.swift`, `import PDFKit
        print(PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!.string!)`);
      return execFileSync('swift', [`${out}/words.swift`, `${out}/${name}`], { encoding: 'utf8' });
    };
    /** A virtual phone takes the Mac's keyboard for one of its own, and would show none on the glass. */
    const glassKeys = shell('settings get secure show_ime_with_hard_keyboard').trim();
    shell('settings put secure show_ime_with_hard_keyboard 1');
    /** A tap on the very last letter of a line, on the glass. */
    const tapEnd = async (line) => {
      const box = await line.boundingBox();
      const [dots, high] = await page.evaluate(() => [devicePixelRatio, innerHeight]);
      const view = phone.screen().filter((n) => n.from === app).map((n) => n.box).find(([, a, , b]) => Math.abs(b - a - high * dots) < 4);
      phone.tapAt(Math.round((box.x + box.width - 2) * dots + (view?.[0] ?? 0)), Math.round((box.y + box.height / 2) * dots + (view?.[1] ?? 0)));
      await page.locator('.line.open').waitFor();
    };
    /** What is left of the page once the keyboard is up, and where the open line ends in it. */
    const overKeyboard = async (tall) => {
      await until('the keyboard', async () => (await page.evaluate(() => visualViewport.height)) < tall - 150);
      await sleep(900);
      const [top, bottom, room] = await page.evaluate(() => { const r = document.querySelector('.line.open').getBoundingClientRect(); return [r.top, r.bottom, visualViewport.height]; });
      must(top > 0 && bottom < room, `the line lies at ${top} to ${bottom}, and the keyboard begins at ${room}`);
      return `ends at ${Math.round(bottom)}, keyboard at ${Math.round(room)}, ${Math.round(tall)} without it`;
    };

    await check('a tap on a line opens it, and it stays in sight over the keyboard while it is written', async () => {
      await choose(await offer(out), 'LPwalk offer.pdf');
      await pick('Edit text');
      const line = page.locator('.line[aria-label*="Paid"]').first();
      await line.waitFor();
      const tall = await page.evaluate(() => visualViewport.height);
      await tapEnd(line);
      await overKeyboard(tall);
      shell('input keyevent KEYCODE_MOVE_END');
      shell('input text "%sor%sJune"');
      await until('the words', async () => (await page.locator('.field').inputValue()).endsWith('May or June'));
      await sleep(900);
      writeFileSync(`${out}/edit-keyboard.png`, phone.picture());
    });
    await check('letters that the font does not have come from a free font inside the app', async () => {
      await page.keyboard.insertText(' \u0159 \u20b9');
      const note = await until('the note', async () => (await page.locator('.note').allInnerTexts()).find((n) => /Some letters come from/.test(n)));
      await sleep(900);
      writeFileSync(`${out}/edit-free.png`, phone.picture());
      return note.replaceAll('\n', ' ');
    });
    await check('the changed file is saved on the phone, and the one it came from stays as it was', async () => {
      const before = sum(phone.bytes('/sdcard/Download/LPwalk offer.pdf'));
      await press('Done');
      await sleep(500);
      await save('LPwalk offer edited.pdf');
      must(words('LPwalk offer edited.pdf').includes('Paid by the end of May or June \u0159 \u20b9'), `it says ${words('LPwalk offer edited.pdf')}`);
      same(sum(phone.bytes('/sdcard/Download/LPwalk offer.pdf')), before, 'the file it came from');
      same(await problems(), [], 'faults');
    });
    await check('the change is still there after Android ended the app', async () => {
      shell('input keyevent KEYCODE_HOME');
      await until('the phone', () => !ours());
      await phone.kill();
      await open();
      // It comes back to the file that was open.
      await page.waitForSelector('.reader .leaf.drawn');
      await pick('Edit text');
      await page.locator('.line[aria-label*="or June"]').first().waitFor();
      await press('Done');
    });
    await check('the lowest line on the screen moves up over the keyboard too', async () => {
      await choose('fixtures/out/samples/Lease agreement.pdf', 'LPwalk low.pdf');
      await pick('Edit text');
      await page.locator('.line').first().waitFor();
      await sleep(600);
      const tall = await page.evaluate(() => visualViewport.height);
      const bar = (await page.getByRole('button', { name: 'Done', exact: true }).boundingBox()).y;
      const all = await page.locator('.line:not(.stuck)').evaluateAll((lines, bar) => lines.map((l, i) => [i, l.getBoundingClientRect().bottom]).filter(([, b]) => b < bar - 20).sort((a, b) => b[1] - a[1]), bar);
      must(all[0][1] > tall * 0.6, `nothing is written low on the screen: ${all[0]}`);
      await tapEnd(page.locator('.line:not(.stuck)').nth(all[0][0]));
      const said = await overKeyboard(tall);
      writeFileSync(`${out}/edit-low.png`, phone.picture());
      await press('Done');
      return `from ${Math.round(all[0][1])}: ${said}`;
    });
    await check('a watermark comes off every page, and is not in the saved file', async () => {
      const { path, count } = await stamped(out);
      await choose(path, 'LPwalk lease.pdf');
      await pick('Remove watermark');
      await page.getByRole('button', { name: 'Remove \u201cSAMPLE COPY\u201d' }).click();
      await page.locator('.note', { hasText: `Removed from ${count} pages.` }).waitFor();
      await sleep(600);
      writeFileSync(`${out}/edit-water.png`, phone.picture());
      await press('Done');
      await save('LPwalk lease edited.pdf');
      const text = words('LPwalk lease edited.pdf');
      must(!text.includes('SAMPLE COPY') && text.length > 200, text.slice(0, 200));
      return `${count} pages`;
    });
    if (glassKeys === 'null') shell('settings delete secure show_ime_with_hard_keyboard');
    else shell(`settings put secure show_ime_with_hard_keyboard ${glassKeys}`);
  },

  /** Only on a virtual phone, because afterwards the window for files is as new. */
  async cloud() {
    if (!phone.serial.startsWith('emulator-')) return;
    const cloud = (command) => shell(`run-as other.app sh -c '${command}'`).trim();
    const name = 'LPwalk big and 1 more.pdf';
    const size = () => Number(cloud(`stat -c %s "files/cloud/${name}" 2>/dev/null || echo -1`));
    cloud('rm -rf files/cloud files/dies files/never files/slower');
    await fresh();
    hand('LPwalk%20big.jpg,LPwalk%20big2.jpg', { type: 'image/jpeg' });
    await until('two pages', async () => (await order()) === 'A1 B1');
    /** Exports and saves to the slow place, and comes back while the file is still on its way there. */
    const save = async () => {
      if (!(await page.getByRole('button', { name: 'Share' }).count())) await press(EXPORT);
      await page.getByRole('button', { name: 'Share' }).waitFor();
      await press(/^Save/);
      await until('the save window', () => !ours());
      await sleep(700);
      if (!phone.screen().some((n) => n.text === 'Slow cloud')) {
        await phone.tap('Show roots');
        await phone.tap('Slow cloud');
        await sleep(700);
      }
      const field = phone.screen().find((n) => /^LPwalk big/.test(n.text));
      must(field, 'no name in the save window');
      await phone.tap(/^save$/i);
      await until('the app', () => {
        // It asks whether the file that is there may be replaced.
        const sure = !ours() && phone.screen().find((n) => /button1$/.test(n.id));
        if (sure) phone.tapAt(sure.x, sure.y);
        return ours();
      });
      await until('the first bytes', () => size() > 0);
    };
    /** Comes back as from the list of recent apps. */
    const again = async () => {
      shell(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n ${phone.activity}`);
      page = await phone.page();
      page.setDefaultTimeout(8000);
    };
    const cut = async () => {
      shell('input keyevent KEYCODE_HOME');
      await until('the phone', () => !ours());
      await phone.kill();
    };
    const toldOf = (what, seconds = 20) => until('the message', async () => (await problems()).find((p) => what.test(p)), seconds);
    /** The line about the save before stays until the new one is through. */
    const saved = async () => {
      await until('the end of the save', async () => !(await page.getByRole('button', { name: 'One moment' }).count()), 90);
      const said = await page.locator('.result').textContent();
      must(said.includes(`Saved ${name}.`), said);
    };
    await check('while a slow place takes a file, the same file can be shared', async () => {
      await save();
      await page.getByRole('button', { name: 'One moment' }).waitFor();
      await press('Share');
      await until('the window for sharing', () => !ours());
      await sleep(500);
      phone.back();
      await until('the app', ours);
      same(await problems(), [], 'faults');
      await saved();
      const whole = size();
      cloud(`rm "files/cloud/${name}"`);
      return `${whole} bytes`;
    });
    await check('two saves into the same file wait for each other, and the newer one is what stays', async () => {
      cloud('touch files/slower');
      await save();
      cloud('rm files/slower');
      await page.locator('[data-page]').nth(1).click();
      await press(/^Turn/);
      await save();
      same(await problems(), [], 'said while both are under way');
      await toldOf(/^Saved .* It does not have your latest change\.$/, 70);
      await saved();
      same((await problems()).filter((p) => /Could not/.test(p)), [], 'faults');
      const file = Buffer.from(cloud(`base64 "files/cloud/${name}"`), 'base64');
      must(file.subarray(0, 5).toString() === '%PDF-' && /%%EOF\s*$/.test(file.subarray(-8).toString()), 'the file is not whole');
      const turned = (await PDFDocument.load(file)).getPages().map((p) => p.getRotation().angle);
      must(turned.some((angle) => angle), `the older one is there: ${turned}`);
      cloud(`rm "files/cloud/${name}"`);
      return `${file.length} bytes, turned ${turned}`;
    });
    await check('a place that takes most of a minute gets the whole file', async () => {
      cloud('touch files/slower');
      await save();
      cloud('rm files/slower');
      await saved();
      const whole = size();
      must(whole > 400_000, `only ${whole} bytes`);
      cloud(`rm "files/cloud/${name}"`);
    });
    await check('a file that was cut off is taken away again, and the app says so', async () => {
      await save();
      await cut();
      const left = size();
      await again();
      const said = await toldOf(/closed while it was saving/);
      must(/is not complete\. Export it again\./.test(said), said);
      await until('the piece to be gone', () => size() < 0);
      await until('the table', async () => (await order()) === 'A1 B1');
      return `${left} bytes were there`;
    });
    await check('a good file that was put there meanwhile is not touched', async () => {
      await save();
      await cut();
      // A new file under the same name, because the slow place still writes into the old one.
      cloud(`rm "files/cloud/${name}"; echo "a good file" > "files/cloud/${name}"`);
      await again();
      await toldOf(/is not complete/);
      await sleep(500);
      same(cloud(`cat "files/cloud/${name}"`), 'a good file', 'what lies there');
      cloud(`rm "files/cloud/${name}"`);
    });
    await check('when the place does not even answer after that, the app says so all the same', async () => {
      await save();
      await cut();
      cloud('touch files/never');
      await again();
      const said = await toldOf(/closed while it was saving/);
      must(/^.*Look whether .* is complete, or export it again\.$/.test(said), said);
      cloud('rm files/never');
      shell('am force-stop other.app');
      cloud(`rm -f "files/cloud/${name}"`);
      return said;
    });
    await check('when the other app dies while it takes a file, this one stays and says so', async () => {
      cloud('touch files/dies');
      await page.evaluate(() => (window.mark = 'same page'));
      let said;
      // Three times, because Android closed this app too when it asked the other one something at just that moment.
      for (let i = 0; i < 3; i++) {
        await save();
        said = await toldOf(/Could not save/);
        same(await page.evaluate(() => window.mark), 'same page', 'page');
        must(/stopped taking it/.test(said), said);
        await page.getByRole('button', { name: 'Dismiss' }).first().click();
        await until('the message to go', async () => !(await problems()).length);
      }
      cloud('rm files/dies');
      return said;
    });
    // Otherwise it would open at the slow place from now on.
    shell('pm clear com.android.documentsui');
  },

  async crop() {
    await fresh();
    hand('LPwalk%20photo.jpg', { type: 'image/jpeg' });
    await until('the picture', async () => (await order()) === 'A1');
    const shapes = async (file) => (await PDFDocument.load(phone.bytes(file))).getPages().map((p) => p.getWidth() / p.getHeight());
    await check('a picture is cropped by finger, and only that part goes out as a new PDF', async () => {
      await press('Crop it');
      const frame = page.locator('.scan').getByRole('button', { name: 'Frame', exact: true });
      await frame.waitFor();
      const whole = await frame.boundingBox();
      const edge = await page.locator('.scan').getByRole('button', { name: 'Bottom edge', exact: true }).boundingBox();
      const [x, y] = [edge.x + edge.width / 2, edge.y + edge.height / 2];
      const touch = await page.context().newCDPSession(page);
      const send = (type, points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points });
      await send('touchStart', [{ x, y }]);
      for (let n = 1; n <= 8; n++) await send('touchMove', [{ x, y: y - (whole.height / 2) * (n / 8) }]);
      await send('touchEnd', []);
      const now = await frame.boundingBox();
      must(Math.abs(now.height - whole.height / 2) < 4, `the frame is ${now.height} high instead of ${whole.height / 2}`);
      writeFileSync(`${out}/crop.png`, phone.picture());
      await page.locator('.scan').getByRole('button', { name: 'Done', exact: true }).click();
      await page.locator('.scan').waitFor({ state: 'detached' });
      await page.keyboard.press('p');
      await page.locator('#pick-pages').fill('1');
      await press('Pick');
      await page.getByRole('button', { name: /^New PDF with 1 page$/ }).click();
      await page.getByRole('button', { name: 'Share' }).waitFor();
      writeFileSync(`${out}/crop-new.png`, phone.picture());
      await press(/^Save/);
      await phone.tap(/^save$/i);
      const saved = page.locator('.result', { hasText: /Saved LPwalk photo.*\.pdf\./ });
      await saved.waitFor();
      const file = shell('ls /sdcard/Download/LPwalk\\ photo*.pdf').trim();
      const [shape] = await shapes(file);
      must(Math.abs(shape - (whole.width / whole.height) * 2) < 0.06, `its shape is ${shape}`);
      same(await problems(), [], 'afterwards');
      return file;
    });
  },

  async guard() {
    await fresh();
    await check('an app that dies while it hands over a file takes nothing down with it', async () => {
      hand('dies.pdf');
      const was = await until('the app', phone.pid);
      const said = await until('what is wrong', async () => (await problems()).find((p) => /dies\.pdf/.test(p)), 15);
      same(phone.pid(), was, 'process');
      return said;
    });
    await check('an app that never answers does not hold up anything else', async () => {
      await fresh();
      hand('never.pdf');
      await sleep(500);
      hand('LPwalk%20bill.pdf');
      await page.waitForSelector('.reader .leaf.drawn');
      await arrange();
      await press(EXPORT);
      await press('Save');
      await phone.tap(/^save$/i);
      await page.locator('.result', { hasText: /Saved LPwalk bill edited/ }).waitFor();
    });
    await check('a broken page cannot reach further than a sound one', async () => {
      const ask = (what, about) => page.evaluate(([what, about]) => new Promise((done) => {
        const { answer } = window.lanternPdf;
        const nth = 1e6 + Math.floor(Math.random() * 1e6);
        window.lanternPdf.answer = (asked, ok, value) => (asked === nth ? ((window.lanternPdf.answer = answer), done(`${ok} ${JSON.stringify(value)}`)) : answer(asked, ok, value));
        window.LanternPdf.ask(nth, what, JSON.stringify(about));
        setTimeout(done, 1500, 'waits');
      }), [what, about]);
      for (const [what, about] of [
        ['open', { url: 'file:///data/data/x' }], ['open', { url: 'intent://x#Intent;scheme=tel;end' }], ['open', { url: `https://example.com/?${'x'.repeat(3000)}` }],
        ['share', { files: ['content://media/external/images/media/1'] }], ['save', { files: [`content://${app}.lent/../x`] }], ['share', { files: [] }],
        ['finish', { draft: 'd999', size: 1 }], ['nonsense', {}],
      ]) must(/^false /.test(await ask(what, about)), `${what} ${JSON.stringify(about).slice(0, 80)} was done`);
      must(ours(), 'another window opened');
      // A web address opens nothing by itself. The person sees it first.
      const link = ask('open', { url: 'https://example.com/a?b=c' });
      const shown = await until('the address', () => phone.screen().find((n) => n.text === 'https://example.com/a?b=c'));
      must(shown.from === app, `it is shown by ${shown.from}`);
      await link;
      await phone.tap(/^cancel$/i);
      await until('the app', ours);
      same(await page.evaluate(async () => { try { await fetch('https://example.com'); return 'reached'; } catch { return 'blocked'; } }), 'blocked', 'the network');
    });
  },

  async scan() {
    await fresh();
    await check('a paper is photographed, laid flat and exported', async () => {
      await press('Scan paper');
      await photograph();
      await page.getByRole('button', { name: 'Straighten' }).waitFor();
      must(!/not clear/.test(await page.locator('.scan footer').textContent()), 'the paper was not found');
      await press('Straighten');
      await page.waitForSelector('.scan canvas.page');
      await until('the flat page', async () => !(await page.locator('.scan .busy').count()));
      writeFileSync(`${out}/flat.png`, phone.picture());
      await press('Done');
      await until('its page', async () => (await order()) === 'A1');
    });
    await check('closing the camera without a photo leaves no trace, not even after a double tap', async () => {
      await page.getByRole('button', { name: /^Scan( paper)?$/ }).first().evaluate((button) => { button.click(); button.click(); });
      await until('the camera', () => !ours());
      await sleep(700);
      phone.back();
      await until('the app', ours);
      same(await problems(), [], 'faults');
      phone.back();
      await until('the table', async () => !(await page.locator('.scan').count()));
      must(ours(), 'back left the app');
      same(shell(`run-as ${app} find cache/lent -type f -size +0 -name 'photo.jpg' | wc -l`).trim(), '0', 'photos in the cache');
    });
    await check('the app is closed while the camera is open, and the photo still arrives', async () => {
      await press(/^Scan( paper)?$/);
      await until('the camera', () => !ours());
      await phone.kill();
      await photograph();
      page = await phone.page();
      page.setDefaultTimeout(8000);
      await page.getByRole('button', { name: 'Straighten' }).waitFor();
      await press('Straighten');
      await until('the flat page', async () => (await page.locator('.scan canvas.page').count()) && !(await page.locator('.scan .busy').count()));
      await press('Done');
      await until('the old page and the new one', async () => (await order()) === 'A1 B1' || (await order()) === 'A1 A2');
      return order();
    });
    await check('a photo that is not accepted yet comes back after the app was closed', async () => {
      await press(/^Scan( paper)?$/);
      await photograph();
      await page.getByRole('button', { name: 'Straighten' }).waitFor();
      shell('input keyevent KEYCODE_HOME');
      await until('the phone', () => !ours());
      await phone.kill();
      shell(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n ${phone.activity}`);
      page = await phone.page();
      page.setDefaultTimeout(8000);
      await page.getByRole('button', { name: 'Straighten' }).waitFor();
      await press('Straighten');
      await until('the flat page', async () => (await page.locator('.scan canvas.page').count()) && !(await page.locator('.scan .busy').count()));
      await press('Done');
      await until('one page more', async () => (await order()).split(' ').length === 3);
      await until('no photo in the cache', () => shell(`run-as ${app} find cache/lent -type f -size +0 -name 'photo.jpg' | wc -l`).trim() === '0');
    });
    await check('a PDF opened after that is shown, and the photo waits behind it', async () => {
      await press(/^Scan( paper)?$/);
      await photograph();
      await page.getByRole('button', { name: 'Straighten' }).waitFor();
      shell('input keyevent KEYCODE_HOME');
      await until('the phone', () => !ours());
      await phone.kill();
      hand('LPwalk%20bill.pdf', { how: 'view' });
      page = await phone.page();
      page.setDefaultTimeout(8000);
      await until('the PDF', async () => (await page.locator('.reader h2').textContent()) === 'LPwalk bill.pdf');
      await until('the scanner behind it', () => page.locator('.scan').count());
      phone.back();
      await sleep(600);
      if (!ours()) phone.start();
      await until('the reader to go', async () => !(await page.locator('.reader').count()));
      await press('Straighten');
      await until('the flat page', async () => (await page.locator('.scan canvas.page').count()) && !(await page.locator('.scan .busy').count()));
      await press('Done');
      await until('one page more', async () => (await order()).split(' ').length === 4);
      same(await problems(), [], 'faults');
    });
    await check('photos from the gallery can be scanned', async () => {
      adb('push', `${out}/sample.jpg`, '/sdcard/Pictures/LPwalk paper.jpg');
      shell("content call --uri content://media/ --method scan_file --arg '/sdcard/Pictures/LPwalk paper.jpg'");
      await press(/^Scan( paper)?$/);
      await until('the camera', () => !ours());
      await sleep(700);
      phone.back();
      await until('the app', ours);
      await press('Choose photos');
      await until('the gallery', () => !ours());
      const picture = await until('a photo', () => phone.screen().find((n) => /^(photo|media|image) taken/i.test(n.says)));
      phone.tapAt(picture.x, picture.y);
      await sleep(500);
      const add = phone.screen().find((n) => /^(add|done|select)/i.test(n.text));
      if (add) phone.tapAt(add.x, add.y);
      await until('the app', ours);
      await page.getByRole('button', { name: 'Straighten' }).waitFor();
      phone.back();
    });
  },

  async life() {
    await fresh();
    hand('LPwalk%20bill.pdf');
    await page.waitForSelector('.reader .leaf.drawn');
    await check('back puts down one thing after the other, and then the app', async () => {
      await arrange();
      await page.waitForSelector('[data-page]');
      const steps = [
        ['a lifted page', () => page.locator('[data-page]').first().click(), () => page.locator('[data-page][aria-pressed=true]').count()],
        ['the ticket', () => press(/^Job ticket/), () => page.locator('aside.open').count()],
        ['the page up close', async () => { await page.locator('[data-page]').first().click(); await press('Look closer'); }, () => page.locator('.loupe').count()],
        ['the search', async () => { await press('Read'); await press('Search'); }, () => page.locator('.find').count()],
        ['the reader', () => {}, () => page.locator('.reader').count()],
      ];
      for (const [what, make, there] of steps) {
        await make();
        await until(what, there);
        // The first press closes the keyboard, if there is one.
        for (let i = 0; i < 3 && (await there()); i++) phone.back(), await sleep(350);
        must(!(await there()) && ours(), `${what} stayed, or the app went`);
      }
      phone.back();
      await sleep(300);
      if (ours()) phone.back();
      await until('the phone', () => !ours());
    });
    await check('turning the phone and its dark mode change nothing on the table', async () => {
      await open();
      await page.evaluate(() => (window.mark = 'same page'));
      const own = shell('settings get system accelerometer_rotation').trim();
      const night = /yes/.test(shell('cmd uimode night'));
      try {
        shell('cmd uimode night no; settings put system accelerometer_rotation 0; settings put system user_rotation 1');
        await until('a wide page', () => page.evaluate(() => innerWidth > innerHeight));
        await sleep(400);
        writeFileSync(`${out}/wide.png`, phone.picture());
        shell('cmd uimode night yes');
        await until('a dark page', () => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches));
        await sleep(400);
        writeFileSync(`${out}/dark.png`, phone.picture());
        shell('settings put system user_rotation 0; cmd uimode night no');
        await until('an upright page', () => page.evaluate(() => innerWidth < innerHeight));
      } finally {
        shell(`settings put system user_rotation 0; settings put system accelerometer_rotation ${own}; cmd uimode night ${night ? 'yes' : 'no'}`);
      }
      same([await page.evaluate(() => window.mark), await order()], ['same page', 'A1 A2 A3 A4'], 'page and table');
    });
    await check('the table is back after the app was closed', async () => {
      shell(`am force-stop ${app}`);
      await open();
      await until('the table', async () => (await order()) === 'A1 A2 A3 A4');
    });
    await check('when the page crashes, a new one takes over with the same table', async () => {
      await page.evaluate(() => (window.mark = 1));
      await crash();
      await until('the table', async () => (await order()) === 'A1 A2 A3 A4');
      must(!(await page.evaluate(() => window.mark)), 'it is still the old page');
    });
    await check('the app is closed while the save window is open, and the file is saved all the same', async () => {
      await press(EXPORT);
      await page.getByRole('button', { name: 'Save' }).waitFor();
      await press('Save');
      await until('the save window', () => !ours());
      await phone.kill();
      await phone.tap(/^save$/i);
      page = await phone.page();
      page.setDefaultTimeout(8000);
      await until('the message', async () => (await problems()).some((p) => /^Saved LPwalk bill edited.*\.pdf\.$/.test(p)));
      // The window for saving opens where something was saved last.
      const [there] = shell("find /sdcard/Download /sdcard/Documents -name 'LPwalk bill edited*'").trim().split('\n');
      must(there, 'there is no such file');
      const file = phone.bytes(there);
      must(file.subarray(0, 5).toString() === '%PDF-' && /%%EOF\s*$/.test(file.subarray(-8).toString()), 'the file is not whole');
      await until('the table', async () => (await order()) === 'A1 A2 A3 A4');
      writeFileSync(`${out}/back.png`, phone.picture());
      return there;
    });
    await check('the file in the reader is still there after Android closed the app', async () => {
      await fresh();
      hand('LPwalk%20long.pdf', { how: 'view' });
      await page.waitForSelector('.reader .leaf.drawn');
      await page.getByRole('button', { name: /^Page 1 of/ }).click();
      await page.keyboard.type('3');
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: /^Page 3 of/ }).waitFor();
      shell('input keyevent KEYCODE_HOME');
      await until('the phone', () => !ours());
      // WebView writes down what a page keeps about a second later. Android itself never ends an app that soon.
      await sleep(2000);
      await phone.kill();
      // As from the list of recent apps: the same task, with what it had stored.
      shell(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n ${phone.activity}`);
      page = await phone.page();
      page.setDefaultTimeout(8000);
      await page.getByRole('button', { name: /^Page 3 of/ }).waitFor();
      same(await page.locator('.reader h2').textContent(), 'LPwalk long.pdf', 'its name');
    });
    await check('a second file opened after that takes the place of the first, and neither lands on the table', async () => {
      shell('input keyevent KEYCODE_HOME');
      await until('the phone', () => !ours());
      await phone.kill();
      hand('LPwalk%20bill.pdf', { how: 'view' });
      page = await phone.page();
      page.setDefaultTimeout(8000);
      await until('the second file', async () => (await page.locator('.reader h2').textContent()) === 'LPwalk bill.pdf');
      await sleep(500);
      same([await order(), await problems()], ['', []], 'table and faults');
    });
    await check('a page that stops twice starts without the last change', async () => {
      await arrange();
      await page.waitForSelector('[data-page]');
      await page.locator('[data-page]').first().click();
      await press('Remove');
      await until('three pages', async () => (await order()) === 'A2 A3 A4');
      await sleep(600);
      await crash();
      await until('the table', async () => (await order()) === 'A2 A3 A4');
      await crash({ last: true });
      await phone.tap(/stopped twice/);
      page = await phone.page({ anew: true });
      page.setDefaultTimeout(8000);
      await until('all four pages', async () => (await order()) === 'A1 A2 A3 A4');
      must((await problems()).some((p) => /last change was taken back/.test(p)), 'it does not say so');
    });
    if (phone.serial.startsWith('emulator-')) await check('a full phone is said to be full, and leaves no broken file', async () => {
      await fresh();
      hand('LPwalk%20big.jpg,LPwalk%20big2.jpg', { type: 'image/jpeg' });
      await until('two pages', async () => (await order()) === 'A1 B1');
      await press(EXPORT);
      await page.getByRole('button', { name: 'Save' }).waitFor();
      try {
        // Root may use the last blocks, and the app may not.
        shell('f=$(df -k /data | tail -1 | tr -s " " | cut -d" " -f4); fallocate -l $((f - 60))k /data/local/tmp/fill; true');
        await press('Save');
        await sleep(1500);
        if (!ours()) await phone.tap(/^save$/i);
        const said = await until('the message', async () => (await problems()).find((p) => /Could not save/.test(p)));
        must(/room/.test(said), said);
        return said;
      } finally {
        shell('rm -f /data/local/tmp/fill');
      }
    });
  },
};

/** Ends the page and leaves the app, as Android does when memory runs out. */
async function crash({ last = false } = {}) {
  const session = await page.context().newCDPSession(page);
  await Promise.race([session.send('Page.crash').catch(() => {}), sleep(1200)]);
  if (last) return;
  page = await phone.page({ anew: true });
  page.setDefaultTimeout(8000);
}
/** Takes one photo with the camera app and hands it over. */
async function photograph() {
  await until('the camera', () => /camera/i.test(phone.front()));
  await sleep(900);
  const find = (id, says) => until(says, () => phone.screen().find((n) => id.test(n.id) || new RegExp(`^${says}$`, 'i').test(n.says)));
  const shutter = await find(/shutter_button$/, 'Shutter');
  phone.tapAt(shutter.x, shutter.y);
  const done = await find(/done_button$/, 'Done');
  phone.tapAt(done.x, done.y);
  await until('the app', ours);
}
/** Goes from wherever the window for folders opens to that folder in Documents, and takes it. */
async function folder(name) {
  await sleep(500);
  for (let i = 0; i < 4; i++) {
    const titles = phone.screen();
    const next = [name, 'Documents', 'Show roots'].map((want) => titles.find((n) => (n.text === want && /title$/.test(n.id)) || n.says === want)).find(Boolean);
    must(next, 'no way to that folder');
    phone.tapAt(next.x, next.y);
    await sleep(600);
    if (next.text === name) break;
    if (next.says === 'Show roots') await phone.tap(/^Android SDK/);
  }
  await phone.tap(/^use this folder$/i);
  await phone.tap(/^allow$/i);
}

try {
  for (const [name, walk] of Object.entries(parts)) {
    if (wanted.length && !wanted.includes(name)) continue;
    console.log(`\n${name}`);
    await walk().catch((error) => { failed++; console.log('FAIL', name, 'stopped:', String(error).slice(0, 400)); });
  }
} finally {
  shell('rm -rf /sdcard/Download/LPwalk* /sdcard/Documents/LPwalk* "/sdcard/Pictures/LPwalk paper.jpg"');
  await phone.goodbye();
}
console.log(failed ? `\n${failed} of ${count} failed` : `\nAll ${count} fine`);
process.exit(failed ? 1 : 0);
