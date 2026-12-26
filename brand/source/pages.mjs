// Renders the board (a picture) and the one-page guide (a PDF): node source/pages.mjs <folder with node_modules/playwright-core>
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'

const kit = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { chromium } = createRequire(resolve(process.argv[2] ?? '.') + '/')('playwright-core')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const open = async (name, size) => {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 })
  page.on('requestfailed', (r) => { throw new Error('missing: ' + r.url()) })
  await page.goto(pathToFileURL(`${kit}/source/${name}.html`).href)
  return page
}
const board = await open('board', { width: 1600, height: 1000 })
await board.screenshot({ path: `${kit}/board.png`, fullPage: true })
if (existsSync(`${kit}/source/guide.html`)) {
  const guide = await open('guide', { width: 794, height: 1123 })
  const size = await guide.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('section:last-of-type').getBoundingClientRect().bottom])
  if (size[0] > 794 || size[1] > 1100) throw new Error(`the guide does not fit on its page: ${size}`)
  await guide.pdf({ path: `${kit}/guide.pdf`, format: 'A4', printBackground: true, preferCSSPageSize: true })
}
await browser.close()
