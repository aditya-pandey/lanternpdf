// A phone, real or virtual, for the Android checks. LANTERN_PDF_PHONE names it as `adb devices` does.
import { execFileSync } from 'node:child_process';
import { _android } from 'playwright-core';

export const serial = process.env.LANTERN_PDF_PHONE ?? 'emulator-5554';
export const app = 'app.lanternpdf.android.test';
export const activity = `${app}/app.lanternpdf.MainActivity`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const run = (args, more) => execFileSync('adb', ['-s', serial, ...args], { maxBuffer: 1 << 28, timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'], ...more });
export const adb = (...args) => run(args, { encoding: 'utf8' });
/** One command for the phone's own shell, so quotes in it are for that shell. */
export const shell = (command) => adb('shell', command);
export const bytes = (path) => run(['exec-out', `cat '${path}'`]);
export const picture = () => run(['exec-out', 'screencap', '-p']);

export async function until(what, look, seconds = 10) {
  let fault;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(150)) {
    try {
      const found = await look();
      if (found) return found;
    } catch (error) {
      fault = error;
    }
  }
  throw new Error(`waited ${seconds} seconds for ${what}${fault ? `: ${String(fault).slice(0, 300)}` : ''}`);
}

export const start = () => shell(`am start -W -n ${activity}`);
export const pid = () => { try { return shell(`pidof ${app}`).trim(); } catch { return ''; } };

let device;
/** The page inside the app. Ask again after the app was closed, and with `anew` after only the page was. */
export async function page({ anew = false } = {}) {
  if (anew && device) {
    await device.close();
    device = undefined;
  }
  device ??= (await _android.devices()).find((d) => d.serial() === serial);
  if (!device) throw new Error(`no phone called ${serial}`);
  const running = await until('the app', pid);
  const view = await until('its page', () => device.webViews().find((v) => String(v.pid()) === running));
  const page = await view.page();
  // Otherwise Playwright pretends that every phone is light.
  await page.emulateMedia({ colorScheme: null, reducedMotion: null, forcedColors: null });
  return page;
}
export const goodbye = () => device?.close();

const nodes = (xml) => [...xml.matchAll(/<node ([^>]*?)\/?>/g)].map(([, all]) => {
  const at = Object.fromEntries([...all.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2].replaceAll('&amp;', '&').replaceAll('&#10;', '\n')]));
  const [x1, y1, x2, y2] = at.bounds.match(/\d+/g).map(Number);
  return { text: at.text, says: at['content-desc'], id: at['resource-id'], from: at.package, on: at.enabled === 'true', x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, box: [x1, y1, x2, y2] };
});
/** What lies on the screen outside the page: windows of Android and of other apps. */
export const screen = () => nodes(adb('exec-out', 'uiautomator', 'dump', '/dev/tty'));
export const tapAt = (x, y) => shell(`input tap ${x} ${y}`);
/** Waits for something that is called like this, and taps it. */
export async function tap(name, more = {}) {
  const is = (word) => word && (name instanceof RegExp ? name.test(word) : word === name);
  const one = await until(`"${name}" on the screen`, () => screen().find((n) => n.on && (is(n.text) || is(n.says) || (more.id && n.id === more.id))), more.seconds);
  tapAt(one.x, one.y);
  return one;
}
/** Ends the app the way Android does when memory runs out: at once, but only after it has put the app aside. */
export async function kill() {
  await until('Android to put the app aside', () => /mHaveState=true/.test(shell(`dumpsys activity activities | grep -A 30 'Hist .*${app}/' | grep mHaveState`)));
  shell(`run-as ${app} kill -9 ${pid()}`);
  await until('the app to be gone', () => !pid());
}
export const back = () => shell('input keyevent KEYCODE_BACK');
export const front = () => /mCurrentFocus=.*?\{\S+ \S+ ([^}\s]+)/.exec(shell('dumpsys window | grep mCurrentFocus'))?.[1] ?? '';
