import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

/** Set by `scripts/android.mjs`, and by the Tauri CLI. A native shell brings its own policy and needs no service worker. */
const android = !!process.env.LANTERN_PDF_ANDROID;
const native = android || !!process.env.TAURI_ENV_PLATFORM;

const POLICY =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; " +
  "img-src 'self' blob: data:; style-src 'self'; font-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'";

/** No `Connection-Allowlist` here: Chrome then also stops every link that leads out, those in PDFs and the downloads too. The policy above keeps files in. */
const HEADERS = {
  'Content-Security-Policy': `${POLICY}; frame-ancestors 'none'`,
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

/** Where the web app lives. Chat apps want full addresses. Netlify names the main address of the site, also when it gets its own domain. */
const SITE = (process.env.NETLIFY && process.env.URL ? process.env.URL.replace(/^http:/, 'https:') : 'https://lanternpdf.netlify.app').replace(/\/$/, '');

/** The site of Lantern PDF SDK. It goes online beside the web app, and into no other build. Made in the project of the SDK, see developers/LICENSE.txt. */
const DEVELOPERS = existsSync('developers/index.html');

/** What people see when somebody shares the link. */
const SHARED = {
  title: 'Lantern PDF: free PDF tools, no upload',
  says: 'Read, edit, merge, reorder, split, scan, black out and shrink PDFs in your browser. No account, and your files never leave your device.',
  picture: 'link-preview.png',
  shows: 'Everything your PDFs need. Free. No account. No upload.',
};

/** Adds the zero-upload policy, the words and picture of a shared link, and a service worker that knows every file the app needs. */
function offline(): Plugin {
  return {
    name: 'lantern-pdf-offline',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' },
      { tag: 'link', attrs: { rel: 'manifest', href: '/app.webmanifest' }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'canonical', href: `${SITE}/` }, injectTo: 'head' },
      ...Object.entries({ description: SHARED.says, 'twitter:card': 'summary_large_image' })
        .map(([name, content]) => ({ tag: 'meta', attrs: { name, content }, injectTo: 'head' as const })),
      ...Object.entries({
        'og:type': 'website', 'og:site_name': 'Lantern PDF', 'og:title': SHARED.title, 'og:description': SHARED.says, 'og:url': `${SITE}/`,
        'og:image': `${SITE}/${SHARED.picture}`, 'og:image:type': 'image/png', 'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': SHARED.shows,
      }).map(([property, content]) => ({ tag: 'meta', attrs: { property, content }, injectTo: 'head' as const })),
    ],
    writeBundle: ({ dir }) => {
      if (DEVELOPERS) cpSync('developers', `${dir}/developers`, { recursive: true });
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        // The free fonts are 6 MB, and most people never need one.
        const built = Object.keys(bundle).filter((f) => !/\.(map|ttf)$/.test(f));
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
        // Only other sites ask for it, so it is not among the files that are kept on the device.
        this.emitFile({ type: 'asset', fileName: SHARED.picture, source: readFileSync('brand/social/link-preview-1200x630.png') });
        this.emitFile({
          type: 'asset',
          fileName: '_headers',
          source: `/*\n${Object.entries(HEADERS).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`,
        });
      },
    },
  };
}

/** The mark that keeps the styles of a component to itself: its own name, which no other has. Shorter than a hash, and it stands in every rule of the first load. */
const cssHash = ({ filename }: { filename: string }) => `s-${filename.split(/[\\/]/).at(-1)!.replace('.svelte', '')}`;

export default defineConfig({
  plugins: [svelte({ compilerOptions: { cssHash } }), ...(native ? [] : [offline()])],
  define: { __NATIVE__: JSON.stringify(native), __ANDROID__: JSON.stringify(android), __DEVELOPERS__: JSON.stringify(DEVELOPERS ? `${native ? SITE : ''}/developers/` : '') },
  build: { outDir: android ? 'dist-android' : 'dist', target: ['safari16.4', 'chrome111', 'firefox115'], assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  // A part that is loaded later must not take code from the file that starts its worker. Safari would start that file a second time, with nothing in it.
  worker: { format: 'es', rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'shared', test: /src\/(engine\/pdfium|core\/)|@embedpdf|rolldown/ }] } } } },
  // Without this it also looks through developers/ and old builds.
  optimizeDeps: { entries: ['index.html'] },
  server: { port: 5183, strictPort: true },
  preview: { headers: HEADERS },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
} as Parameters<typeof defineConfig>[0]);
