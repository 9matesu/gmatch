import { chromium } from 'playwright'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1700, height: 1200 }, deviceScaleFactor: 1 })
await page.goto(pathToFileURL(join(ROOT, 'architecture.html')).href, { waitUntil: 'load' })
await page.pdf({ path: join(ROOT, 'architecture.pdf'), format: 'A4', landscape: true, printBackground: true, preferCSSPageSize: true })
await browser.close()
console.log('wrote architecture.pdf')
