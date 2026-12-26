// From Java, resources and a page to a signed Android app, with Google's tools and nothing else.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const [OLDEST, TARGET] = [29, 36];
const tools = resolve(process.env.LANTERN_PDF_ANDROID_TOOLS ?? '../android-tools');
const jdk = join(tools, 'jdk/Contents/Home');
const kit = join(tools, 'sdk/build-tools/37.0.0');
export const platform = join(tools, `sdk/platforms/android-${TARGET}`);
for (const needed of [jdk, kit, platform]) if (!existsSync(needed)) throw new Error(`Missing: ${needed}. docs/android.md says what to download.`);

export const env = { ...process.env, JAVA_HOME: jdk, PATH: `${jdk}/bin:${process.env.PATH}` };
export const run = (cmd, args, more = {}) => execFileSync(cmd, args, { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 28, env, ...more });
export const tool = (name, ...args) => run(join(kit, name), args);
const signer = (args, more) => run(join(kit, 'apksigner'), ['-J-enable-native-access=ALL-UNNAMED', ...args], more);
const filesIn = (folder, end) => readdirSync(folder, { recursive: true }).filter((f) => f.endsWith(end)).map((f) => join(folder, f));

/** Puts everything into `out`/aligned.apk, which only lacks a signature. */
export function pack({ out, manifest, java, res, assets, link = [] }) {
  rmSync(`${out}/classes`, { recursive: true, force: true });
  mkdirSync(`${out}/classes`, { recursive: true });
  if (res) tool('aapt2', 'compile', '--dir', res, '-o', `${out}/res.zip`);
  tool('aapt2', 'link', '-I', `${platform}/android.jar`, '--manifest', manifest, '--java', `${out}/java`, '-o', `${out}/bare.apk`,
    '--min-sdk-version', String(OLDEST), '--target-sdk-version', String(TARGET), ...(assets ? ['-A', assets] : []), ...link, ...(res ? [`${out}/res.zip`] : []));
  const sources = [...filesIn(java, '.java'), ...(res ? filesIn(`${out}/java`, '.java') : [])];
  // Java 8 is the newest language that is compiled against Android's own classes and nothing of the Mac's Java.
  run(`${jdk}/bin/javac`, ['-source', '8', '-target', '8', '-bootclasspath', `${platform}/android.jar:${kit}/core-lambda-stubs.jar`, '-encoding', 'utf8', '-Xlint:all,-options,-serial', '-Werror', '-d', `${out}/classes`, ...sources]);
  tool('d8', '--release', '--lib', `${platform}/android.jar`, '--min-api', String(OLDEST), '--output', out, ...filesIn(`${out}/classes`, '.class'));
  // Always the same moment, so that the same sources give the same app.
  utimesSync(`${out}/classes.dex`, 315532800, 315532800);
  run('zip', ['-q', '-X', '-j', `${out}/bare.apk`, `${out}/classes.dex`]);
  tool('zipalign', '-P', '16', '-f', '4', `${out}/bare.apk`, `${out}/aligned.apk`);
  return `${out}/aligned.apk`;
}

export function sign(from, to, key, secret) {
  // It asks for the password itself, and can only hide what is typed when it has the whole terminal.
  signer(['sign', '--ks', key, ...secret, '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--out', to, from], { stdio: 'inherit' });
  rmSync(`${to}.idsig`, { force: true });
}
/** Android has known the third scheme since version 9, one before the oldest that this app runs on. */
export const isSigned = (apk) => /v3 scheme[^\n]*true/.test(signer(['verify', '-v', '--min-sdk-version', String(OLDEST), apk]));

/** Worth nothing: it signs test apps on this computer only, as Android Studio does with a key of its own. */
export function testKey() {
  const key = join(tools, 'test-key.p12');
  if (!existsSync(key)) run(`${jdk}/bin/keytool`, ['-genkeypair', '-storetype', 'PKCS12', '-keystore', key, '-storepass', 'android', '-alias', 'test', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10950', '-dname', 'CN=Lantern PDF Test']);
  return [key, ['--ks-pass', 'pass:android']];
}

export const sizeOf = (path) => statSync(path).size;
export const read = (path) => readFileSync(path, 'utf8');
