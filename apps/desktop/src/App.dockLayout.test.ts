// @vitest-environment jsdom
// The dock reservation is a shell concern: App owns the one `dockLoose`
// derivation and the CSS owns the band. jsdom has no layout engine, so the
// 1440x740 check pins the REAL declarations and arithmetic instead of faking a
// measured pixel — the same declarations the browser lays out.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const app = readFileSync(resolve(__dirname, 'App.tsx'), 'utf8')
const css = readFileSync(resolve(__dirname, 'globals.css'), 'utf8')
const clickerCss = readFileSync(resolve(__dirname, 'ui/clicker.css'), 'utf8')

const px = (name: string, scope = css) =>
  parseInt(scope.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`))?.[1] ?? '', 10)

const bodyRule = (selector: RegExp) =>
  css.match(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`))?.[1] ?? ''

describe('shell dock height budget', () => {
  it('derives one loose flag from the existing Watch fullscreen state', () => {
    expect(app).toContain("const dockLoose = mainView === 'watch' && watchExplicitFullscreen;")
    expect(app).toContain("data-dock-mode={dockLoose ? 'loose' : 'pinned'}")
    expect(app).toContain('recessed={dockLoose}')
    // No second derivation in the JSX (it used to inline the condition here).
    expect(app).not.toContain("recessed={mainView === 'watch' && watchExplicitFullscreen}")
  })

  it('at 1440x740 the floating tab gives the media 604px pinned / 680px loose', () => {
    const header = px('header-h')
    const dock = px('dock-h')
    expect(header).toBe(36)
    expect(dock).toBeGreaterThan(0)
    // The floating tab has a 12px margin on all sides; the CSS consumes both
    // dock vars and subtracts the 24px vertical margin, never a hardcoded height.
    expect(clickerCss).toMatch(/\.clicker\s*\{[^}]*margin:\s*12px/)
    expect(clickerCss).toMatch(/\.clicker\s*\{[^}]*height:\s*calc\(100dvh - var\(--header-h,\s*36px\) - var\(--dock-h,\s*0px\) - 24px\)/)
    expect(740 - header - dock - 24).toBe(604)
    expect(740 - header - 0 - 24).toBe(680)
  })

  it('never scrolls the document: shell main is 100dvh + hidden, body is hidden', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 740, configurable: true })

    expect(app).toMatch(/id="main-content"[^>]*h-\[100dvh\] max-h-\[100dvh\][^>]*overflow-hidden/)
    const style = document.createElement('style')
    // Inject the actual base rule, not a copied approximation.
    style.textContent = `html, body { ${bodyRule(/html, body/)} }`
    document.head.appendChild(style)

    expect(getComputedStyle(document.documentElement).overflow).toBe('hidden')
    expect(getComputedStyle(document.body).overflow).toBe('hidden')
    style.remove()
  })

  it('applies zero dock band in loose mode and the pinned band otherwise', () => {
    const loose = bodyRule(/#main-content\[data-dock-mode=['"]loose['"]\]/)
    expect(loose).toMatch(/--dock-h\s*:\s*0px\s*;/)
    // Default lives once in the theme; loose is the only override.
    expect(css.match(/--dock-h\s*:/g)).toHaveLength(2)
  })
})
