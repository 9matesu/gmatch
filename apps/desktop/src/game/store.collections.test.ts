import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../services/booru', () => ({
  fetchPosts: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
  fetchPostsMulti: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
  clearMirrorCooldowns: vi.fn(),
  clearSeenMemory: vi.fn(),
  matchesQuery: () => true,
}))
vi.mock('../services/keepsake', () => ({
  persistKeepsake: vi.fn(async () => ({ status: 'local', ref: 'c'.repeat(64) })),
}))
vi.mock('../services/vault', () => ({ vaultUnpin: vi.fn(), vaultRemove: vi.fn() }))

const mem = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, v) },
  removeItem: (k: string) => { mem.delete(k) },
})

import { useGame } from './store'
import { collectionSetId, type CollectionCard } from './collections'

const THEME = ['space', 'neon']
const set = (): CollectionCard[] => [
  { id: 'a', tags: THEME, creatorId: 'alice', rarity: 'common', value: 9000 } as CollectionCard,
  { id: 'b', tags: THEME, creatorId: 'bob', rarity: 'common', value: 1 } as CollectionCard,
  { id: 'c', tags: THEME, creatorId: 'carol', rarity: 'copper', value: 8000 } as CollectionCard,
]

beforeEach(() => {
  mem.clear()
  useGame.getState().resetGame()
  useGame.setState({ points: 10, shards: 5, totalShardsEarned: 5 })
})

describe('redeemCollection (one-shot local bonus)', () => {
  it('credits local pts/shards + the lifetime shard counter, never g$', () => {
    const cards = set()
    const bonus = useGame.getState().redeemCollection(cards)
    // local rarity weights 1+1+2 = 4; g$ values (9000/1/8000) are ignored.
    expect(bonus).toEqual({ pts: 400, shards: 1 })
    const s = useGame.getState()
    expect(s.points).toBe(410)
    expect(s.shards).toBe(6)
    expect(s.totalShardsEarned).toBe(6)
    expect(s.claimedCollections).toEqual([collectionSetId(cards)])
  })

  it('refuses a second claim and credits nothing twice', () => {
    const cards = set()
    expect(useGame.getState().redeemCollection(cards)).not.toBeNull()
    expect(useGame.getState().redeemCollection(cards)).toBeNull()
    const s = useGame.getState()
    expect(s.points).toBe(410)
    expect(s.shards).toBe(6)
    expect(s.claimedCollections).toHaveLength(1)
  })

  it('refuses cards that do not form a real collection', () => {
    const bogus: CollectionCard[] = [
      { id: 'x', tags: ['one'], creatorId: 'alice', rarity: 'common' },
      { id: 'y', tags: ['two'], creatorId: 'bob', rarity: 'common' },
      { id: 'z', tags: ['three'], creatorId: 'carol', rarity: 'common' },
    ]
    expect(useGame.getState().redeemCollection(bogus)).toBeNull()
    const s = useGame.getState()
    expect(s.points).toBe(10)
    expect(s.shards).toBe(5)
    expect(s.claimedCollections).toEqual([])
  })

  it('survives a reload (claim is persisted in the save)', () => {
    const cards = set()
    const id = collectionSetId(cards)
    useGame.getState().redeemCollection(cards)
    useGame.getState().reload()
    expect(useGame.getState().claimedCollections).toEqual([id])
    // Still one-shot after the reload.
    expect(useGame.getState().redeemCollection(cards)).toBeNull()
  })
})
