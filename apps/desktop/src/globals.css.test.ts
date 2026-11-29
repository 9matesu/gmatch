import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** CSS-only fixes still get a pinned rule: a permanent compositing layer on
 *  every holo tile is a real source of black flashes in dense grids. */
const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8')

describe('holo surface compositing', () => {
  it('promotes only the hovered holo card, not every tile in the grid', () => {
    const base = css.match(/\.holo-card\s*\{[^}]*\}/)?.[0] ?? ''
    expect(base).not.toMatch(/will-change\s*:\s*transform/)
    expect(css).toMatch(/\.holo-card(?::hover|:focus-visible)[^{]*\{[^}]*will-change\s*:\s*transform/)
  })
})

describe('primary action theming', () => {
  it('reads the accent token so the button survives the light theme', () => {
    const base = css.match(/\.create-action\s*\{[^}]*\}/)?.[0] ?? ''
    const hover = css.match(/\.create-action:hover\s*\{[^}]*\}/)?.[0] ?? ''
    expect(base).not.toMatch(/background(?:-color)?\s*:\s*#(?:fff|ffffff|e4e4e7)\b/i)
    expect(base).toMatch(/background-color\s*:\s*var\(--color-retro-accent\)/)
    expect(hover).toMatch(/background\s*:\s*var\(--color-retro-accent-hover\)/)
  })
})

/** One vertical budget: header + dock. The clearance other views use must be
 *  an alias of the dock band, never a second literal that can drift. */
const ruleBody = (selector: RegExp) => css.match(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
const varValue = (name: string, scope = '') => (scope || css).match(new RegExp(`--${name}\\s*:\\s*([^;]+);`))?.[1]?.trim() ?? ''

describe('shell height budget (pinned vs loose dock)', () => {
  it('declares a 36px header and a single nonzero pinned dock band', () => {
    expect(varValue('header-h')).toBe('36px')
    const dock = varValue('dock-h')
    expect(dock).toMatch(/^\d+px$/)
    expect(parseInt(dock, 10)).toBeGreaterThan(0)
    // The real (nonzero) dock height is pinned ONCE; the only other declaration
    // is the loose override below. No view carries its own copy.
    expect(css.match(/--dock-h\s*:\s*[1-9]\d*px\s*;/g)).toHaveLength(1)
  })

  it('keeps island-clearance as an alias derived from --dock-h', () => {
    expect(varValue('island-clearance')).toBe('var(--dock-h)')
    expect(css).not.toMatch(/--island-clearance\s*:\s*\d+px/)
  })

  it('reserves zero dock height when loose', () => {
    const loose = ruleBody(/#main-content\[data-dock-mode=['"]loose['"]\]/)
    expect(loose).toMatch(/--dock-h\s*:\s*0(?:px)?\s*;/)
  })

  it('uses the one recessed island reveal for the loose dock', () => {
    const base = ruleBody(/\.command-island\.island-recessed/)
    const reveal = ruleBody(/\.command-island\.island-recessed:hover,\s*\.command-island\.island-recessed:focus-within/)
    expect(base).toMatch(/opacity\s*:\s*0(?:\.\d+)?/)
    expect(base).not.toMatch(/visibility\s*:|display\s*:\s*none|transform\s*:/)
    expect(reveal).toMatch(/opacity\s*:\s*1/)
    // No second hide/reveal mechanism: one base selector + one combined
    // hover/focus selector (the hover and focus rules share one block).
    expect(css.match(/\.command-island[^{]*island-recessed/g)).toHaveLength(2)
  })

  it('pins the header row to --header-h and never scrolls the document', () => {
    expect(ruleBody(/\.app-glass > header/)).toMatch(/height\s*:\s*var\(--header-h\)/)
    const htmlBody = ruleBody(/html, body/)
    expect(htmlBody).toMatch(/overflow\s*:\s*hidden/)
    expect(htmlBody).toMatch(/height\s*:\s*100%/)
  })
})

/** The ban picker is body-portaled and must beat every shell overlay. One
 *  named token in the fixed scale is the only owner of that ordering. */
describe('ban layer sits above every shell overlay', () => {
  it('declares --z-ban once, numeric, inside the fixed scale', () => {
    expect(css.match(/--z-ban\s*:\s*\d+\s*;/g)).toHaveLength(1)
    const ban = varValue('z-ban')
    expect(ban).toMatch(/^\d+$/)
    // The V1 scale bans arbitrary 3+ digit z-index; this stays a 1-2 digit layer.
    expect(ban).toMatch(/^\d{1,2}$/)
  })

  it('is higher than every modal/dropdown layer', () => {
    const ban = parseInt(varValue('z-ban'), 10)
    for (const layer of ['z-dropdown', 'z-modal', 'z-lightbox', 'z-picker', 'z-toast', 'z-system']) {
      expect(ban).toBeGreaterThan(parseInt(varValue(layer), 10))
    }
  })
})
