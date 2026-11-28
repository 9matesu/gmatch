// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'
import { orbitFetch } from '../utils/api'
import {
  __resetStoreForTests, getStoreSnapshot, refreshStoreData, subscribeStore, warmStoreData,
} from './storePrefetch'

vi.mock('../utils/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/api')>()
  return { ...actual, orbitFetch: vi.fn(), invalidateCache: vi.fn() }
})

const identity = { orbitId: 'buyer', sign: vi.fn() } as never
const other = { orbitId: 'other', sign: vi.fn() } as never

const card = (id: string) => ({ id, mediaObjectId: id, value: 100, marketStatus: 'none' })
const listing = (id: string) => ({
  listingId: `l-${id}`, cardId: id, price: 50, sellerId: 'seller', card: card(id),
})

function mockNode(cards: unknown[] = [], listings: unknown[] = []) {
  vi.mocked(orbitFetch).mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => {
      if (url.startsWith('/api/cards/market')) return { listings }
      if (url.startsWith('/api/cards')) return { cards }
      if (url.startsWith('/api/economy/cashout-rate')) return { rateBps: 5000 }
      if (url.startsWith('/api/users/store/inventory')) return [{ item_id: 'item-hack-deny', quantity: 2 }]
      return {}
    },
  } as Response))
}

describe('storePrefetch', () => {
  beforeEach(() => {
    __resetStoreForTests()
    vi.mocked(orbitFetch).mockReset()
    document.body.innerHTML = '<p id="boot-status"></p>'
  })

  it('warms once, synchronously readable, and names the boot label it awaits', async () => {
    mockNode([card('mine')], [listing('theirs')])
    const listener = vi.fn()
    const unsubscribe = subscribeStore(listener)

    // No render-time fetch: the snapshot is ready to read before any await.
    expect(getStoreSnapshot(identity).marketListings).toEqual([])
    await warmStoreData(identity)

    const snap = getStoreSnapshot(identity)
    expect(snap.portfolio.map((c) => c.id)).toEqual(['mine'])
    expect(snap.marketListings.map((l) => l.cardId)).toEqual(['theirs'])
    expect(snap.cashoutRate).toBe(5000)
    expect(snap.inventory).toEqual({ 'item-hack-deny': 2 })
    expect(vi.mocked(orbitFetch)).toHaveBeenCalledTimes(4)
    expect(document.getElementById('boot-status')?.textContent).toBe('Warming the store…')
    expect(listener).toHaveBeenCalled()

    await warmStoreData(identity)
    expect(vi.mocked(orbitFetch)).toHaveBeenCalledTimes(4)
    unsubscribe()
  })

  it('refreshes the cache on orbit-cards-refresh with no store mounted', async () => {
    mockNode([card('mine')], [listing('theirs')])
    await warmStoreData(identity)
    expect(getStoreSnapshot(identity).portfolio).toHaveLength(1)

    vi.mocked(orbitFetch).mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.startsWith('/api/cards') ? { cards: [] } : {}),
    } as Response))
    await act(async () => { window.dispatchEvent(new Event('orbit-cards-refresh')) })

    expect(vi.mocked(orbitFetch)).toHaveBeenCalled()
    expect(getStoreSnapshot(identity).portfolio).toEqual([])
  })

  it('keeps identities apart and refreshes the same snapshot after a buy', async () => {
    mockNode([card('mine')], [listing('theirs')])
    await warmStoreData(identity)
    expect(getStoreSnapshot(other).portfolio).toEqual([])
    expect(getStoreSnapshot(identity).portfolio).toHaveLength(1)

    vi.mocked(orbitFetch).mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => {
        if (url.startsWith('/api/cards/market')) return { listings: [] }
        if (url.startsWith('/api/cards')) return { cards: [] }
        return {}
      },
    } as Response))
    const listener = vi.fn()
    const unsubscribe = subscribeStore(listener)
    await refreshStoreData(identity)

    expect(getStoreSnapshot(identity).portfolio).toEqual([])
    expect(getStoreSnapshot(identity).marketListings).toEqual([])
    expect(getStoreSnapshot(other).portfolio).toEqual([])
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })
})
