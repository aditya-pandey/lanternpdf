import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Arrived, HostBridge } from './bridge.ts';
import { sending } from './send.ts';

export interface Entry {
  path: string;
  name: string;
  opened: boolean;
  refused: string | null;
}

export const toArrived = ({ path, name, refused }: Entry): Arrived => ({
  // macOS often hands over "ü" as two characters, which fonts draw badly.
  name: name.normalize(),
  refused: refused ?? undefined,
  read: async () => new Blob([await invoke<ArrayBuffer>('read_file', { path })]),
});

export const tauriHost: HostBridge = {
  kind: 'native',
  ...sending,
  printPages: () => invoke('print_pages'),
  camera: false,
  async listen(onFiles, onOver) {
    const drain = async () => {
      const entries = await invoke<Entry[]>('take_waiting');
      if (entries.length) onFiles(entries.map(toArrived), entries.some((e) => e.opened));
    };
    // Words or pictures dragged out of this window would come straight back in as something dropped.
    window.addEventListener('dragstart', (e) => e.preventDefault());
    await listen('files-waiting', drain);
    await listen<boolean>('files-over', ({ payload }) => onOver(payload));
    await drain();
  },
  pick: async () => (await invoke<Entry[]>('pick_files', { photos: false })).map(toArrived),
  photograph: async () => (await invoke<Entry[]>('pick_files', { photos: true })).map(toArrived),
  fonts: {
    open: async () => true,
    ask: async () => true,
    find: async (name) => {
      const bytes = new Uint8Array(await invoke<ArrayBuffer>('find_font', { name }));
      return bytes.length ? bytes : null;
    },
  },
  openLink: (url) => invoke('open_link', { url }),
  opener: { isOurs: () => invoke('is_opener'), make: () => invoke('make_opener') },
  async save(name, file) {
    const saved = await invoke<string | null>('save_file', new Uint8Array(await file.arrayBuffer()), {
      headers: { 'x-file-name': encodeURIComponent(name) },
    });
    return saved && `Saved ${saved}.`;
  },
  async saveAll(files) {
    const folder = await invoke<string | null>('pick_folder');
    if (folder === null) return null;
    for (const [i, { name, file }] of files.entries()) {
      try {
        await invoke('save_in_folder', new Uint8Array(await file.arrayBuffer()), { headers: { 'x-file-name': encodeURIComponent(name) } });
      } catch (error) {
        throw new Error(`${i} of ${files.length} files reached ${folder} before this: ${error}`);
      }
    }
    return `Saved ${files.length} files in ${folder}.`;
  },
};
