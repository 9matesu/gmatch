/**
 * Deterministic, offline diagram book generator. No Mermaid/CDN — every
 * diagram is inline SVG from pure functions, so the PDF is reproducible.
 *   node docs/diagrams/build.mjs
 * Output: docs/diagrams/architecture.pdf (+ pages/page-XX.png via pdftoppm)
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { W, H } from './kit.mjs'
import { pages } from './pages.mjs'

const ROOT = dirname(fileURLToPath(import.meta.url))
mkdirSync(join(ROOT, 'pages'), { recursive: true })

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: A4 landscape; margin: 8mm; }
html,body { margin:0; padding:0; background:#fff; }
.page { width: ${W}px; height: ${H}px; page-break-after: always; overflow:hidden; }
.page:last-child { page-break-after: auto; }
svg { display:block; }
</style></head><body>
${pages.map((p) => `<section class="page">${p.svg}</section>`).join('\n')}
</body></html>`
writeFileSync(join(ROOT, 'architecture.html'), html)
console.log(`wrote architecture.html with ${pages.length} pages`)
