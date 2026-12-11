// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../services/booru', () => ({
  fetchPosts: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
  fetchPostsMulti: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
  clearMirrorCooldowns: vi.fn(),
  clearSeenMemory: vi.fn(),
  matchesQuery: () => true,
}))

const { evictImage } = vi.hoisted(() => ({ evictImage: vi.fn(async () => {}) }))
vi.mock('../services/imageCache', () => ({
  evictImage,
  clearFeedCache: vi.fn(async () => {}),
  resolveImageNow: vi.fn(async () => {}),
}))

const mem = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, v) },
  removeItem: (k: string) => { mem.delete(k) },
})

import { useGame } from './store'
import { capsulePrice } from './mint'

/** Strict script: buyCapsule draws source pick, then gate, rarity, frame. */
function seq(values: number[]): () => number {
  let i = 0
  return () => {
    if (i >= values.length) throw new Error('rand called more times than needed')
    return values[i++]
  }
}

beforeEach(() => {
  mem.clear()
  evictImage.mockClear()
  useGame.getState().resetGame()
})

describe('buyCapsule (pts pack, guaranteed ticket)', () => {
  it('debits the printed price, escalates the next one, and queues a ticket from a feed foe', () => {
    useGame.setState({
      points: 5000,
      current: { id: 'c1', url: 'https://x/c1.jpg', tags: ['blonde'] },
      queue: [{ id: 'q1', url: 'https://x/q1.jpg', tags: ['tall'] }],
      past: [],
    })

    // Source pick 0 -> current; gate hit; rarity (3.5/5) -> Gold; frame (1.5/4) -> holo.
    const ticket = useGame.getState().buyCapsule(seq([0, 0.19, 0.7, 0.375]))

    expect(ticket).toMatchObject({
      source: 'https://x/c1.jpg',
      rarity: 'Gold',
      capture: false,
      drop: { rarity: 'Gold', frame: 'holo', name: 'Gold Holo Find' },
    })
    expect(useGame.getState().points).toBe(5000 - capsulePrice(0))
    expect(capsulePrice(0)).toBe(1000)
    expect(useGame.getState().capsulesOpened).toBe(1)
    expect(capsulePrice(1)).toBe(1600)
    // rowFor can find the source: the gallery row was added before minting.
    expect(useGame.getState().gallery.map((g) => g.url)).toContain('https://x/c1.jpg')
    // Persisted in the save like caps.
    const saved = JSON.parse([...mem.values()].at(-1) ?? '{}') as { capsulesOpened?: number }
    expect(saved.capsulesOpened).toBe(1)
    // Queued for the tray exactly once.
    expect(useGame.getState().drainCapsuleTickets()).toEqual([ticket])
    expect(useGame.getState().drainCapsuleTickets()).toEqual([])

    // Second buy: escalated price, source pick 0.99 over [c1, q1] -> q1.
    const ticket2 = useGame.getState().buyCapsule(seq([0.99, 0.19, 0, 0]))
    expect(ticket2).toMatchObject({
      source: 'https://x/q1.jpg',
      rarity: 'Common',
      capture: false,
      drop: { rarity: 'Common', frame: 'chrome', name: 'Common Chrome Find' },
    })
    expect(useGame.getState().points).toBe(4000 - capsulePrice(1))
    expect(useGame.getState().capsulesOpened).toBe(2)
  })

  it('refuses with no debit when points are short or the feed has no source', () => {
    useGame.setState({
      points: capsulePrice(0) - 1,
      current: { id: 'c1', url: 'https://x/c1.jpg', tags: ['blonde'] },
      queue: [],
      past: [],
    })
    expect(useGame.getState().buyCapsule(seq([0, 0.19, 0, 0]))).toBeNull()
    expect(useGame.getState().points).toBe(capsulePrice(0) - 1)
    expect(useGame.getState().capsulesOpened).toBe(0)
    expect(useGame.getState().capsuleTickets).toEqual([])

    useGame.setState({ points: 5000, current: null, queue: [], past: [] })
    expect(useGame.getState().buyCapsule(seq([0, 0.19, 0, 0]))).toBeNull()
    expect(useGame.getState().points).toBe(5000)
    expect(useGame.getState().capsulesOpened).toBe(0)
  })
})
