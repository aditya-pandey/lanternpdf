/**
 * The site of Lantern PDF SDK, the toolkit for programmers. The one place for its address.
 * It has none on the web yet, so a finished build shows no link to it, unless VITE_DEV_SITE names one. Once the site is live, write its address here.
 */
export const DEV_SITE: string = import.meta.env.VITE_DEV_SITE || (import.meta.env.DEV ? 'http://localhost:5191' : '');

export const SOURCE = 'https://github.com/aditya-pandey/lanternpdf';

/**
 * The apps for each machine, as the names of the files in the newest release on GitHub.
 * A finished build offers only those named in READY, so that no button leads to a file that is not there yet. VITE_APPS names others for a test.
 */
const READY: string = import.meta.env.VITE_APPS ?? (import.meta.env.DEV ? 'mac windows android' : '');
export const APPS = ([
  ['mac', 'Mac', 'macOS 13.3 or later', 'Lantern-PDF-Mac.zip'],
  ['windows', 'Windows', 'Windows 10 and 11', 'Lantern-PDF-Windows.exe'],
  ['android', 'Android', 'Android 10 or later', 'Lantern-PDF-Android.apk'],
] as const).filter(([id]) => READY.split(' ').includes(id)).map(([id, name, needs, file]) => ({ id, name, needs, href: `${SOURCE}/releases/latest/download/${file}` }));
/** How to open them the first time. */
export const FIRST_START = `${SOURCE}#the-apps`;
