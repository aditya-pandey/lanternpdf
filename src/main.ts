import { mount } from 'svelte';
import { loadHost, supported } from './host/bridge.ts';
import type { Entry } from './host/tauri.ts';
import App from './ui/App.svelte';
import './ui/tokens.css';

async function runSelftest(): Promise<void> {
  const { selftest } = await import('./selftest.ts');
  if (!__NATIVE__ || __ANDROID__) {
    const host = __ANDROID__ ? await loadHost() : undefined;
    Object.assign(window, { selftest, supported, host });
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const { toArrived } = await import('./host/tauri.ts');
  const inputs = (await invoke<Entry[]>('selftest_inputs')).map(toArrived);
  const lines = await selftest({
    inputs,
    probe: await invoke<string>('selftest_probe_url'),
    hide: () => invoke<boolean>('selftest_hide'),
    write: async (name, file) =>
      invoke('selftest_write', new Uint8Array(await file.arrayBuffer()), { headers: { 'x-file-name': name } }),
  });
  await invoke('selftest_done', { report: JSON.stringify(lines, null, 1) });
}

// No top-level await: a lazily loaded file that shares code with this one would wait on it forever.
if (import.meta.env.VITE_SELFTEST) void runSelftest();
else void loadHost().then((host) => mount(App, { target: document.getElementById('app')!, props: { host } }));

if (!__NATIVE__ && import.meta.env.PROD) {
  const register = () => navigator.serviceWorker?.register('/sw.js');
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}
