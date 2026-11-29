// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import StatsPanel, { ClickerStats } from './StatsPanel'
import { useGame } from '../game/store'
import { imageCacheStats, onCacheUpdated } from '../services/imageCache'

vi.mock('../services/imageCache', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/imageCache')>()
  return {
    ...mod,
    imageCacheStats: vi.fn(async () => ({ files: 1, bytes: 2048, backend: 'disk' as const })),
    onCacheUpdated: vi.fn(() => () => {}),
  }
})
vi.mock('../utils/sounds', () => ({ playPress: vi.fn() }))

const mockedStats = vi.mocked(imageCacheStats)
const mockedSubscribe = vi.mocked(onCacheUpdated)

describe('StatsPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockedStats.mockReset().mockResolvedValue({ files: 1, bytes: 2048, backend: 'disk' })
    mockedSubscribe.mockReset().mockImplementation(() => () => {})
  })

  it('re-reads cache stats on a real cache write, then unsubscribes', async () => {
    let notify: (() => void) | undefined
    const unsubscribe = vi.fn(() => { notify = undefined })
    mockedSubscribe.mockImplementation((cb) => { notify = cb; return unsubscribe })

    const { unmount } = render(<StatsPanel />)
    await waitFor(() => expect(mockedStats).toHaveBeenCalledTimes(1))
    expect(mockedSubscribe).toHaveBeenCalledTimes(1)

    act(() => { notify?.() })
    await waitFor(() => expect(mockedStats).toHaveBeenCalledTimes(2))

    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
})

describe('ClickerStats — the sidebar STATS section', () => {
  const frames = { cb: null as FrameRequestCallback | null }

  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })))
    frames.cb = null
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.cb = cb; return 1 })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    useGame.setState({
      points: 8338,
      shards: 42,
      heatStreak: 0,
      lastClickAt: 0,
      achievements: [],
      tags: [],
      gallery: [],
      caps: [],
    } as never)
  })

  it('owns five readouts with full numbers and bigger Phosphor icons', () => {
    const { container } = render(<ClickerStats tickets={2} />)
    expect(screen.getByTestId('sidebar-stats').getAttribute('aria-label')).toBe('Clicker stats')
    expect(screen.getByText('STATS')).toBeTruthy()
    for (const id of ['hud-pts', 'hud-shards', 'hud-combo', 'hud-mult', 'hud-tickets']) {
      expect(screen.getByTestId(id)).toBeTruthy()
    }
    expect(screen.getByTestId('hud-pts').textContent).toBe('8,338')
    expect(screen.getByTestId('hud-shards').textContent).toBe('42')
    expect(screen.getByTestId('hud-tickets').textContent).toBe('2')
    expect(screen.getByTestId('hud-combo').textContent).toBe('x1.00')
    expect(screen.getByTestId('hud-mult').textContent).toBe('x5.20')
    expect(container.querySelectorAll('svg').length).toBeGreaterThanOrEqual(5)
    for (const svg of container.querySelectorAll('svg')) {
      expect(svg.getAttribute('width')).toBe('18')
    }
    // SOLID canvas chips, no glass and no decorative gradient.
    expect(container.innerHTML).not.toMatch(/bg-glass-|backdrop-blur|gradient/)
  })

  it('tweens a change over ~300ms and pops the accent colour', () => {
    const { container } = render(<ClickerStats tickets={2} />)
    act(() => { useGame.setState({ points: 9000 } as never) })
    // The tween starts from the value on screen, not a jump to the target.
    expect(screen.getByTestId('hud-pts').textContent).toBe('8,338')
    expect(screen.getByTestId('hud-pts').className).toMatch(/stat-pop-[ab]/)
    act(() => { frames.cb?.(performance.now() + 300) })
    expect(screen.getByTestId('hud-pts').textContent).toBe('9,000')
    expect(container.querySelector('.stage')).toBeNull()
  })

  it('skips the tween and the pop under prefers-reduced-motion', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    })))
    render(<ClickerStats tickets={2} />)
    act(() => { useGame.setState({ points: 9000 } as never) })
    expect(screen.getByTestId('hud-pts').textContent).toBe('9,000')
    expect(screen.getByTestId('hud-pts').className).not.toMatch(/stat-pop-/)
  })

  it('colours only each stat icon and value with a distinct existing token', () => {
    const { container } = render(<ClickerStats tickets={2} />)
    const accents: Array<[string, string]> = [
      ['hud-pts', 'text-rarity-gold'],
      ['hud-shards', 'text-chrome-lav'],
      ['hud-combo', 'text-rarity-copper'],
      ['hud-mult', 'text-info-fg'],
      ['hud-tickets', 'text-chrome-pink'],
    ]
    for (const [id, color] of accents) {
      const value = screen.getByTestId(id)
      const cell = value.closest('[title]')!
      expect(value.className).toContain(color)
      expect(cell.querySelector('span[aria-hidden]')!.className).toContain(color)
    }
    expect(new Set(accents.map(([, color]) => color)).size).toBe(accents.length)
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}/)
  })

  it('the shards cell is a button that opens the redeem dialog and restores focus', async () => {
    render(<ClickerStats tickets={2} />)
    const button = screen.getByTestId('hud-shards').closest('button')
    expect(button).not.toBeNull()
    expect(button!.getAttribute('aria-label')).toContain('open redemption dialog')
    expect(button!.getAttribute('title')).toBe('Corruption shards — each adds 10% click power')
    button!.focus()
    expect(document.activeElement).toBe(button)

    fireEvent.click(button!)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByTestId('shard-redeem-balance').textContent).toBe('42 shards')

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(button)
  })
})
