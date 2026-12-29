import type { Arrived, HostBridge } from './bridge.ts';
import { sending } from './send.ts';

interface SavePicker {
  showSaveFilePicker?(options: object): Promise<FileSystemFileHandle>;
}
interface LaunchQueue {
  launchQueue?: { setConsumer(use: (launch: { files: FileSystemFileHandle[] }) => void): void };
}

/** Asks where to save, then writes. `undefined` means this browser cannot ask right now. */
async function choose(name: string, description: string, type: string, make: () => Promise<Blob>): Promise<string | null | undefined> {
  const { showSaveFilePicker } = window as SavePicker;
  if (!showSaveFilePicker) return undefined;
  let handle: FileSystemFileHandle;
  try {
    handle = await showSaveFilePicker.call(window, {
      suggestedName: name,
      types: [{ description, accept: { [type]: [name.slice(name.lastIndexOf('.'))] } }],
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null;
    if ((error as Error).name === 'SecurityError') return undefined;
    throw error;
  }
  // From here on an AbortError means the browser blocked the file, and that must be said.
  const file = await make();
  const stream = await handle.createWritable();
  await stream.write(file);
  await stream.close();
  return `Saved ${handle.name}.`;
}

/** The browser never says how a download ended, so neither does this. */
function download(name: string, file: Blob): string {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return `Sent ${name} to your browser’s downloads.`;
}

const PIECE = 16_000_000;

/** A picked file is only a pointer to the disk, even after the browser has stored it. So its bytes are copied, piece by piece. */
async function copyOf(file: File): Promise<Blob> {
  const pieces: Blob[] = [];
  for (let at = 0; at < file.size; at += PIECE) pieces.push(new Blob([await file.slice(at, at + PIECE).arrayBuffer()]));
  return new Blob(pieces);
}

const toArrived = (file: File): Arrived => ({ name: file.name, read: () => copyOf(file) });
const all = (files: Iterable<File>) => [...files].map(toArrived);

/** Lets people choose files. The field stands in the page while it is open, because some phones forget one that does not. */
const choice = (accept: string, set: (input: HTMLInputElement) => void = (input) => (input.multiple = true)): Promise<Arrived[]> =>
  new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;
    set(input);
    const end = (files: Arrived[]) => (input.remove(), resolve(files));
    input.onchange = () => end(all(input.files ?? []));
    input.oncancel = () => end([]);
    document.body.append(input);
    input.click();
  });

interface LocalFont {
  postscriptName: string;
  fullName: string;
  blob(): Promise<Blob>;
}
/** Only some browsers on computers can read fonts, and only once the person has allowed it. */
const { queryLocalFonts } = window as { queryLocalFonts?: () => Promise<LocalFont[]> };
let known: Promise<LocalFont[]> | undefined;
const local = () => (known ??= queryLocalFonts!.call(window).catch(() => ((known = undefined), [])));
const allowed = async () => (await navigator.permissions.query({ name: 'local-fonts' as PermissionName })).state === 'granted';
const bare = (name: string) => name.replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/psmt|mt$|ps(?=bold|italic|$)|regular$|(?<!new)roman$/g, '');

/** Phones and tablets have a camera of their own. A computer would only show its files. */
const camera = matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;

export const webHost: HostBridge = {
  kind: 'web',
  ...sending,
  camera,
  async listen(onFiles, onOver) {
    const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    let depth = 0;
    window.addEventListener('dragenter', (e) => {
      if (carriesFiles(e) && ++depth === 1) onOver(true);
    });
    window.addEventListener('dragleave', (e) => {
      if (carriesFiles(e) && depth && --depth === 0) onOver(false);
    });
    window.addEventListener('dragover', (e) => {
      if (carriesFiles(e)) e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depth = 0;
      onOver(false);
      onFiles(all(e.dataTransfer!.files), false);
    });
    (window as LaunchQueue).launchQueue?.setConsumer(async ({ files }) => {
      if (files.length) onFiles(all(await Promise.all(files.map((f) => f.getFile()))), true);
    });
  },

  pick: () => choice('.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'),
  photograph: (from) => (camera && from === 'any' ? choice('image/*', (input) => input.setAttribute('capture', 'environment')) : choice('image/*,.heic,.heif')),

  ...(queryLocalFonts && {
    fonts: {
      open: allowed,
      ask: async () => (await local()).length > 0,
      async find(name) {
        const [all, key] = [await local(), bare(name)];
        const font = key && (all.find((one) => bare(one.postscriptName) === key) ?? all.find((one) => bare(one.fullName) === key));
        return font ? new Uint8Array(await (await font.blob()).arrayBuffer()) : null;
      },
    },
  }),

  async save(name, file) {
    const said = await choose(name, 'PDF', 'application/pdf', async () => file);
    return said === undefined ? download(name, file) : said;
  },

  /** One zip, because browsers block or question a burst of downloads. */
  async saveAll(files) {
    const name = `${files[0]!.name.replace(/ \d+\.pdf$/i, '')}.zip`;
    const make = async () => {
      const { zipSync } = await import('fflate');
      const entries = await Promise.all(files.map(async ({ name, file }) => [name, new Uint8Array(await file.arrayBuffer())] as const));
      return new Blob([zipSync(Object.fromEntries(entries), { level: 0 })], { type: 'application/zip' });
    };
    const said = await choose(name, 'Zip of PDFs', 'application/zip', make);
    return said === undefined ? download(name, await make()) : said;
  },
};
