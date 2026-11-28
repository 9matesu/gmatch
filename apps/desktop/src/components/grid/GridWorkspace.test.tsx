// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { ReactNode } from 'react'
import GridWorkspace from './GridWorkspace'
import { useGame } from '../../game/store'

// The stage itself is covered by GoonPanel.test.tsx. Here only the rail wiring
// matters, so keep the stage a light hook into the same store.
vi.mock('../../ui/GoonPanel', () => ({
  default: ({ headerRight }: { headerRight?: ReactNode }) => {
    const mode = useGame((s) => s.viewMode)
    return <div data-testid="stage-card" data-mode={mode}>{headerRight}</div>
  },
}))
vi.mock('../Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('./IdleGalleryView', () => ({ default: () => <div /> }))
vi.mock('./TagBrowser', () => ({ default: () => <div /> }))
vi.mock('./ClickerCacheView', () => ({ ClickerCacheView: () => <div /> }))
vi.mock('../../utils/sounds', () => ({ playPress: vi.fn() }))
vi.mock('../../services/booru', () => ({
  fetchPosts: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
}))
vi.mock('../../services/imageCache', () => ({
  imageCacheStats: vi.fn(async () => ({ files: 0, bytes: 0 })),
  clearImageCache: vi.fn(async () => {}),
}))
vi.mock('../../ui/StatsPanel', () => ({ default: () => <div data-testid="full-stats-body" /> }))

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
    clear: () => {},
    removeItem: () => {},
  })
  useGame.setState({
    ageVerified: false,
    toasts: [],
    viewMode: '1x1',
    current: null,
    gallery: [],
    tags: [],
    caps: [],
    capsUsed: [],
    xp: 0,
    points: 0,
    allowReal: true,
    allowHentai: true,
    achievements: [],
  } as never)
})

describe('GridWorkspace rail', () => {
  it('starts with a full stage and one trigger, then opens and closes the rail', () => {
    render(<GridWorkspace />)
    const trigger = screen.getByRole('button', { name: 'Open game actions' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('complementary', { name: 'Game actions' })).toBeNull()

    fireEvent.click(trigger)
    expect(screen.getByRole('group', { name: 'Feed layout' })).toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(document.querySelector('[data-side-sheet-backdrop]')!)
    expect(screen.queryByRole('group', { name: 'Feed layout' })).toBeNull()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps 3x3 reachable from the rail while the stage reads the same mode', () => {
    render(<GridWorkspace />)
    fireEvent.click(screen.getByRole('button', { name: 'Open game actions' }))
    fireEvent.click(screen.getByRole('button', { name: '3×3' }))
    expect(useGame.getState().viewMode).toBe('3x3')
    expect(screen.getByTestId('stage-card')).toHaveAttribute('data-mode', '3x3')
  })
})
