import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

/** Set by `scripts/android.mjs`, and by the Tauri CLI. A native shell brings its own policy and needs no service worker. */
const android = !!process.env.LANTERN_PDF_ANDROID;
const native = android || !!process.env.TAURI_ENV_PLATFORM;

const POLICY =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; " +
  "img-src 'self' blob: data:; style-src 'self'; font-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'";

const HEADERS = {
  'Content-Security-Policy': `${POLICY}; frame-ancestors 'none'`,
  'Connection-Allowlist': '(response-origin)',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

/** Adds the zero-upload policy, and a service worker that knows every file in the build. */
function offline(): Plugin {
  return {
    name: 'lantern-pdf-offline',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' },
      { tag: 'link', attrs: { rel: 'manifest', href: '/app.webmanifest' }, injectTo: 'head' },
    ],
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const built = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
        const copied = readdirSync('public').filter((f) => !f.startsWith('_') && !f.startsWith('.'));
        const files = [...new Set(['index.html', ...built, ...copied])].sort();
        const hash = createHash('sha256');
        for (const f of files) {
          const item = bundle[f];
          hash.update(f);
          if (item) hash.update(item.type === 'chunk' ? item.code : item.source);
          else if (copied.includes(f)) hash.update(readFileSync(`public/${f}`));
        }
        const source = readFileSync('src/sw.js', 'utf8')
          .replace('__VERSION__', JSON.stringify(hash.digest('hex').slice(0, 12)))
          .replace('__FILES__', JSON.stringify(files.map((f) => (f === 'index.html' ? '/' : `/${f}`))));
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
        this.emitFile({
          type: 'asset',
          fileName: '_headers',
          source: `/*\n${Object.entries(HEADERS).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`,
        });
      },
    },
  };
}

export default defineConfig({
  plugins: [svelte(), ...(native ? [] : [offline()])],
  define: { __NATIVE__: JSON.stringify(native), __ANDROID__: JSON.stringify(android) },
  build: { outDir: android ? 'dist-android' : 'dist', target: ['safari16.4', 'chrome111', 'firefox115'], assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  worker: { format: 'es' },
  server: { port: 5183, strictPort: true },
  preview: { headers: HEADERS },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
} as Parameters<typeof defineConfig>[0]);
