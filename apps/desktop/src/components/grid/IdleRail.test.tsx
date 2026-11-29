// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import IdleRail from './IdleRail'
import { useGame } from '../../game/store'
import type { BooruPost } from '../../game/types'

vi.mock('../../utils/sounds', () => ({ playPress: vi.fn() }))
vi.mock('../../services/booru', () => ({
  fetchPosts: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
}))
vi.mock('../../services/imageCache', () => ({
  imageCacheStats: vi.fn(async () => ({ files: 0, bytes: 0 })),
  clearImageCache: vi.fn(async () => {}),
}))
vi.mock('../../ui/StatsPanel', () => ({ default: () => <div data-testid="full-stats-body" /> }))

const mocks = vi.hoisted(() => ({
  redeemShards: vi.fn(),
  getCurrentIdentity: vi.fn(),
}))
vi.mock('../../services/shardRedeem', () => ({ redeemShards: mocks.redeemShards }))
vi.mock('../../hooks/useIdentity', () => ({ getCurrentIdentity: mocks.getCurrentIdentity }))

const foe: BooruPost = {
  id: 'rail-foe',
  kind: 'image',
  url: 'https://cdn.test/rail.jpg',
  preview: 'https://cdn.test/rail-p.jpg',
  tags: ['blonde'],
  rating: 'explicit',
}

beforeEach(() => {
  vi.clearAllMocks()
  useGame.setState({
    viewMode: '1x1',
    current: foe,
    gallery: [],
    tags: [],
    caps: [],
    capsUsed: [],
    xp: 0,
    points: 0,
    shards: 0,
    allowReal: true,
    allowHentai: true,
    achievements: [],
  } as never)
})

describe('IdleRail', () => {
  it('is absent until opened', () => {
    const { container } = render(<IdleRail open={false} onClose={() => {}} />)
    expect(container.firstChild).toBeNull()
    expect(screen.queryByRole('group', { name: 'Feed layout' })).toBeNull()
  })

  it('opens with only the actions that are not on the pinned sidebar', () => {
    render(<IdleRail open onClose={() => {}} />)
    expect(screen.getByRole('group', { name: 'Feed layout' })).toBeInTheDocument()
    for (const mode of ['1×1', '1×2', '2×2', '3×3']) {
      expect(screen.getByRole('button', { name: mode })).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Save current image to keepsakes' })).toBeInTheDocument()
    expect(screen.getByTestId('redeem-shards')).toBeInTheDocument()
    expect(screen.getByText('Full stats')).toBeInTheDocument()
  })

  it('does not duplicate the sidebar tags, caps or navigation', () => {
    render(<IdleRail open onClose={() => {}} />)
    expect(screen.queryByRole('tab', { name: /Tags/i })).toBeNull()
    expect(screen.queryByRole('tab', { name: /Caps/i })).toBeNull()
    expect(screen.queryByRole('tab', { name: /Prestige/i })).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Buy / })).toBeNull()
    expect(screen.queryByRole('button', { name: /Add Tag/i })).toBeNull()
  })

  it('switches to 3x3 from the rail and back to the single card', () => {
    render(<IdleRail open onClose={() => {}} />)
    const grid = screen.getByRole('button', { name: '3×3' })
    fireEvent.click(grid)
    expect(useGame.getState().viewMode).toBe('3x3')
    expect(grid).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '1×1' }))
    expect(useGame.getState().viewMode).toBe('1x1')
  })

  it('saves the current image through the existing keepsake action', () => {
    const save = vi.fn()
    useGame.setState({ addGalleryImage: save } as never)
    render(<IdleRail open onClose={() => {}} />)
    fireEvent.click(screen.getByTestId('rail-save-image'))
    expect(save).toHaveBeenCalledWith(foe.url, foe.tags)
  })

  it('owns shard redemption (moved out of the primary status row)', async () => {
    useGame.setState({ shards: 2000 } as never)
    mocks.getCurrentIdentity.mockReturnValue({ orbitId: 'me' } as never)
    mocks.redeemShards.mockResolvedValueOnce({
      ok: true, grantedG: 7, shardsSpent: 1000, balance: 7, remaining24h: 4, nextRedeemAt: 'later',
    })
    render(<IdleRail open onClose={() => {}} />)
    const redeem = screen.getByTestId('redeem-shards')
    expect(redeem.className).toMatch(/min-h-11/)
    await act(async () => { fireEvent.click(redeem) })
    expect(mocks.redeemShards).toHaveBeenCalledWith({ orbitId: 'me' }, 1000)
    expect(useGame.getState().shards).toBe(1000)
    expect(useGame.getState().toasts.at(-1)?.msg).toContain('+7 g$ credited')
  })

  it('closes on the backdrop, its close button and Escape', () => {
    const onClose = vi.fn()
    const { unmount } = render(<IdleRail open onClose={onClose} />)
    fireEvent.click(document.querySelector('[data-side-sheet-backdrop]')!)
    expect(onClose).toHaveBeenCalledTimes(1)
    unmount()

    const again = vi.fn()
    render(<IdleRail open onClose={again} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(again).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(again).toHaveBeenCalledTimes(2)
  })
})
