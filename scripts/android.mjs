// Builds the Android app without Gradle, with Google's own tools only:
//   npm run android            an app for people, signed with your key (docs/android.md says how to make one)
//   npm run android -- --test  a test app beside it, with its own name and its own files
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OLDEST, TARGET, env, isSigned, pack, read, run, sign, sizeOf, testKey, tool } from './android-tools.mjs';

const test = process.argv.includes('--test');
const { version } = JSON.parse(read('package.json'));
/** 1.2.3 becomes 1002003. Android takes an update only with a higher number. */
const number = version.split('.').reduce((sum, part) => sum * 1000 + Number(part), 0);
const id = `app.lanternpdf.android${test ? '.test' : ''}`;
const label = test ? 'Lantern PDF Test' : 'Lantern PDF';

const out = 'fixtures/out/android';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

run('npx', ['vite', 'build', '--logLevel', 'warn'], { env: { ...env, LANTERN_PDF_ANDROID: '1', VITE_SELFTEST: test ? (process.env.VITE_SELFTEST ?? '') : '' } });
cpSync('dist-android', `${out}/assets/site`, { recursive: true });
// These belong to the web app. Android has its own icon. The licence of the fonts goes where the fonts go.
for (const file of readdirSync('public')) if (!['favicon.ico', 'fonts.txt'].includes(file)) rmSync(`${out}/assets/site/${file}`, { force: true });
writeFileSync(`${out}/AndroidManifest.xml`, read('src-android/AndroidManifest.xml').replaceAll('${id}', id).replaceAll('${label}', label));
const bare = pack({
  out, manifest: `${out}/AndroidManifest.xml`, java: 'src-android/java', res: 'src-android/res', assets: `${out}/assets`,
  link: ['--rename-manifest-package', id, '--version-code', String(number), '--version-name', version, ...(test ? ['--debug-mode'] : [])],
});

mkdirSync('release', { recursive: true });
const apk = test ? `${out}/lantern-pdf-test.apk` : 'release/Lantern-PDF-Android.apk';
if (test) sign(bare, apk, ...testKey());
else {
  const key = process.env.LANTERN_PDF_KEY ?? join(process.env.HOME, 'Keys/lanternpdf.p12');
  if (!existsSync(key)) {
    console.log(`\nBuilt, but not signed: there is no key at ${key}. docs/android.md says how to make one.`);
    process.exit(1);
  }
  console.log('The password of your key, please. It is not shown and not stored.');
  sign(bare, apk, key, []);
}

// What has to be true of every one of them
const must = (ok, text) => { console.log(ok ? 'ok  ' : 'FAIL', text); if (!ok) process.exitCode = 1; };
must(isSigned(apk), 'signed');
const asks = tool('aapt2', 'dump', 'permissions', apk).split('\n').filter((line) => line.includes('uses-permission'));
must(!asks.length, `asks for no permission${asks.length ? `, but: ${asks.join(', ')}` : ''}`);
const badge = tool('aapt2', 'dump', 'badging', apk);
must(badge.includes(`package: name='${id}'`) && new RegExp(`sdkVersion:'${OLDEST}'[^]*targetSdkVersion:'${TARGET}'`, 'i').test(badge), `${id} ${version}, Android 10 and newer`);
must(test === badge.includes('application-debuggable'), test ? 'can be looked into, for tests' : 'cannot be looked into');
const size = sizeOf(apk);
must(size < 7_000_000, `${(size / 1e6).toFixed(2)} MB of 7`);
must(existsSync(`${out}/assets/site/fonts.txt`), 'the fonts come with their licence');
console.log(`\nReady: ${apk}`);
