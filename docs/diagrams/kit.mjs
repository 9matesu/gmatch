/**
 * Deterministic, offline diagram book generator.
 *
 * No Mermaid/CDN: every diagram is inline SVG emitted by pure functions, so
 * the PDF is reproducible and works without network. Run:
 *   node docs/diagrams/build.mjs
 * Output: docs/diagrams/architecture.pdf (+ /pages/page-XX.png via pdftoppm)
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(fileURLToPath(import.meta.url))
mkdirSync(join(ROOT, 'pages'), { recursive: true })

const W = 1587 // A4 @ 96dpi, landscape content width minus margins
const H = 960

const C = {
  ink: '#1b1f2a', muted: '#5b6472', line: '#8b95a5', paper: '#ffffff',
  node: '#e23b4e', nodeL: '#ffd9de', client: '#3b5bdb', clientL: '#dce4ff',
  mesh: '#2f9e44', meshL: '#d9f2dd', worker: '#7048e8', workerL: '#e7ddff',
  store: '#0b7285', storeL: '#d3f3f7', warn: '#e67700', warnL: '#ffedd8',
  ok: '#2f9e44', bad: '#c92a2a', greyL: '#eef1f5',
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const wrap = (text, width) => {
  const words = String(text).split(/\s+/); const lines = []; let cur = ''
  for (const w of words) { if ((cur + ' ' + w).trim().length > width) { lines.push(cur.trim()); cur = w } else cur = (cur + ' ' + w).trim() }
  if (cur) lines.push(cur); return lines
}

let DEF = ''
const defs = () => `<defs>
<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${C.line}"/></marker>
<marker id="arrowG" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${C.mesh}"/></marker>
<marker id="arrowB" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${C.client}"/></marker>
<marker id="arrowR" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${C.node}"/></marker>
</defs>`

const rect = (x, y, w, h, fill, stroke = C.line, rx = 12, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="2" ${extra}/>`
const text = (x, y, s, size = 18, fill = C.ink, anchor = 'middle', weight = '400') =>
  `<text x="${x}" y="${y}" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}">${esc(s)}</text>`
const txtlines = (x, y, lines, size = 16, fill = C.ink, anchor = 'middle') =>
  lines.map((l, i) => text(x, y + i * (size + 4), l, size, fill, anchor)).join('')
const line = (x1, y1, x2, y2, color = C.line, marker = 'arrow', dash = '', width = 2) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" ${marker ? `marker-end="url(#${marker})"` : ''} ${dash ? `stroke-dasharray="${dash}"` : ''}/>`
const path = (d, color = C.line, marker = 'arrow', dash = '', width = 2) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" ${marker ? `marker-end="url(#${marker})"` : ''} ${dash ? `stroke-dasharray="${dash}"` : ''}/>`

/** A labelled box with a title and wrapped body lines. */
function box(o) {
  const { x, y, w, h, title, body = [], fill = C.greyL, stroke = C.line, tcolor = C.ink, fs = 16, titleSize = 19 } = o
  const lines = body.flatMap((b) => wrap(b, Math.floor((w - 24) / (fs * 0.52))))
  // Center the text block vertically under the title so short boxes do not
  // leave a large empty band at the bottom (found in the print review).
  const lh = fs + 4
  const blockH = lines.length * lh
  const startY = y + 30 + Math.max(18, (h - 44 - blockH) / 2)
  return rect(x, y, w, h, fill, stroke) +
    text(x + w / 2, y + 26, title, titleSize, tcolor, 'middle', '700') +
    txtlines(x + w / 2, startY, lines, fs, C.ink)
}

/** A rounded pill (small node). */
function pill(x, y, w, h, label, fill, stroke, fs = 16) {
  const parts = String(label).split('\\n').map((s) => s.trim()).filter(Boolean)
  const shape = rect(x, y, w, h, fill, stroke, parts.length > 1 ? 12 : h / 2)
  if (parts.length <= 1) return shape + text(x + w / 2, y + h / 2 + 6, label, fs, C.ink, 'middle', '600')
  const lh = fs + 4
  const start = y + h / 2 - ((parts.length - 1) * lh) / 2 + fs / 2 - 2
  return shape + txtlines(x + w / 2, start, parts, fs, C.ink)
}

const legend = (items, x = 30, y = H - 44) => items.map((it, i) => {
  const px = x + i * 250
  return rect(px, y, 18, 18, it[1], C.line, 4) + text(px + 26, y + 14, it[0], 14, C.muted, 'start')
}).join('')

function svg(title, kicker, body, legendItems = []) {
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
${defs()}
${rect(0, 0, W, H, C.paper, C.paper, 0)}
${text(40, 46, kicker.toUpperCase(), 15, C.muted, 'start', '700')}
${text(40, 82, title, 30, C.ink, 'start', '700')}
${line(40, 98, W - 40, 98, C.line, '', '', 1)}
${body}
${legendItems.length ? legend(legendItems) : ''}
</svg>`
}

export { svg, box, pill, line, path, text, txtlines, rect, legend, esc, C, W, H, defs }
