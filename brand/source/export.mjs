// Turns the vector files into every picture and icon file. Run after build.py:
//   node source/export.mjs <folder with node_modules/playwright-core>       (needs Google Chrome; the Mac icon needs macOS)
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'

const kit = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { chromium } = createRequire(resolve(process.argv[2] ?? '.') + '/')('playwright-core')
process.chdir(kit)
const read = (name) => readFileSync(`${name}.svg`, 'utf8')
/** Tiny sizes have drawings of their own, on the pixel grid. */
const icon = (size) => read(size < 48 ? `icons/source/icon-${size <= 20 ? 16 : size <= 28 ? 24 : 32}` : 'icons/source/app-icon')
for (const d of ['logo/png', 'icons/web', 'icons/mac', 'icons/windows', 'icons/desktop', 'icons/ios', 'icons/android', 'social']) mkdirSync(d, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()

/** `share` is how much of the canvas the drawing fills: Mac icons keep a margin around the tile. */
async function png(svg, width, height = width, share = 1, solid = false) {
  await page.setViewportSize({ width, height })
  await page.setContent(`<style>*{margin:0}body{display:grid;place-items:center;width:${width}px;height:${height}px}svg{width:${width * share}px;height:${height * share}px;display:block}</style>${svg}`)
  const data = await page.screenshot({ omitBackground: !solid })
  return solid ? withoutAlpha(data) : data
}

const table = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = table[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8)
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
/** App shops refuse icons that could be see-through, so a full square is saved without that channel. */
function withoutAlpha(data) {
  let at = 8, w = 0, h = 0, type = 0
  const idat = []
  while (at < data.length) {
    const size = data.readUInt32BE(at), kind = data.toString('latin1', at + 4, at + 8), body = data.subarray(at + 8, at + 8 + size)
    if (kind === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); type = body[9] }
    if (kind === 'IDAT') idat.push(body)
    at += 12 + size
  }
  if (type === 2) return data
  if (type !== 6) throw new Error(`unexpected PNG type ${type}`)
  const raw = inflateSync(Buffer.concat(idat)), row = w * 4, px = Buffer.alloc(row * h), out = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)]
    for (let x = 0; x < row; x++) {
      const v = raw[y * (row + 1) + 1 + x], a = x >= 4 ? px[y * row + x - 4] : 0, b = y ? px[(y - 1) * row + x] : 0, c = x >= 4 && y ? px[(y - 1) * row + x - 4] : 0
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
      px[y * row + x] = v + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
    }
    for (let x = 0; x < w; x++) {
      if (px[y * row + x * 4 + 3] !== 255) throw new Error('this icon has a hole')
      px.copy(out, y * (w * 3 + 1) + 1 + x * 3, y * row + x * 4, y * row + x * 4 + 3)
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([data.subarray(0, 8), chunk('IHDR', head), chunk('IDAT', deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let at = head.length
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i
    head.writeUInt8(size % 256, e); head.writeUInt8(size % 256, e + 1)
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(at, e + 12)
    at += data.length
  })
  return Buffer.concat([head, ...images.map((i) => i.data)])
}
const many = async (sizes) => { const out = []; for (const size of sizes) out.push({ size, data: await png(icon(size), size) }); return out }
const square = read('icons/source/app-icon-square')

// Web
writeFileSync('icons/web/favicon.ico', ico(await many([16, 24, 32, 48])))
for (const size of [192, 512]) writeFileSync(`icons/web/icon-${size}.png`, await png(icon(size), size))
writeFileSync('icons/web/icon-maskable-512.png', await png(square, 512, 512, 1, true))
writeFileSync('icons/web/apple-touch-icon.png', await png(square, 180, 180, 1, true))

// Mac: a 1024 canvas with an 824 tile, in whole pixels at every size. Up to 32 px the tile fills the canvas, or nothing would be left of it.
const set = join(mkdtempSync(join(tmpdir(), 'lantern-')), 'icon.iconset')
mkdirSync(set)
for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) {
  const px = size * scale
  writeFileSync(join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), await png(icon(px), px, px, px <= 32 ? 1 : 2 * Math.round(px * 824 / 2048) / px))
}
if (process.platform === 'darwin') execFileSync('iconutil', ['-c', 'icns', set, '-o', 'icons/mac/icon.icns'])
else console.log('Only a Mac can pack icons/mac/icon.icns, so it was left as it is.')
rmSync(join(set, '..'), { recursive: true })

// Windows, and the sizes the desktop app is built with
writeFileSync('icons/windows/icon.ico', ico(await many([16, 24, 32, 48, 64, 256])))
for (const [name, size] of [['32x32', 32], ['64x64', 64], ['128x128', 128], ['128x128@2x', 256], ['icon', 512]]) writeFileSync(`icons/desktop/${name}.png`, await png(icon(size), size))

// Shops and social pages: a full square, because they cut the corners themselves
writeFileSync('icons/ios/icon-1024.png', await png(square, 1024, 1024, 1, true))
writeFileSync('icons/android/play-store-512.png', await png(square, 512, 512, 1, true))
writeFileSync('social/profile-picture-1024.png', await png(square, 1024, 1024, 1, true))

// What people see of a shared link: 1200 x 630 for the website, 1280 x 640 for GitHub. Chat apps show it as small as a stamp, so it holds three things only.
const font = readFileSync('../src/ui/bricolage.woff2').toString('base64')
const lantern = read('logo/svg/lantern-pdf-symbol-color-on-violet').replace('viewBox="0 0 256 256"', 'viewBox="35 13 186 230"')
for (const [width, height] of [[1200, 630], [1280, 640]]) {
  await page.setViewportSize({ width, height })
  await page.setContent(`<style>
    @font-face { font-family: Bricolage; src: url(data:font/woff2;base64,${font}); font-weight: 400 700 }
    * { margin: 0; box-sizing: border-box }
    body { width: ${width}px; height: ${height}px; padding: 58px 72px 106px; display: flex; flex-direction: column; justify-content: space-between; background: #5B17F2; font: 700 ${Math.round(width * .072)}px/1 Bricolage; letter-spacing: -.028em; color: #FFF }
    svg { display: block; width: auto }
    body > svg:first-of-type { height: 46px; align-self: flex-start }
    h1 { font: inherit; padding-bottom: 52px }
    body > svg:last-of-type { position: absolute; right: 72px; top: 44px; height: ${height - 194}px; aspect-ratio: 186/230 }
    p { position: absolute; inset: auto 0 0; height: 106px; padding: 0 72px; background: #FFC91F; color: #14181B; font-size: 50px; line-height: 104px; letter-spacing: -.01em }
  </style>${read('logo/svg/lantern-pdf-wordmark-color-on-dark')}<h1>Everything your<br>PDFs need.</h1>${lantern}<p>Free. No account. No upload.</p>`)
  await page.evaluate('document.fonts.ready')
  writeFileSync(`social/link-preview-${width}x${height}.png`, withoutAlpha(await page.screenshot()))
}

// The logo as pictures, 2000 px on the longer side
for (const file of readdirSync('logo/svg').filter((f) => f.endsWith('.svg'))) {
  const name = file.slice(0, -4), svg = read(`logo/svg/${name}`)
  const [w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number)
  const k = 2000 / Math.max(w, h)
  writeFileSync(`logo/png/${name}.png`, await png(svg, Math.ceil(w * k - .01), Math.ceil(h * k - .01)))
}
await browser.close()
