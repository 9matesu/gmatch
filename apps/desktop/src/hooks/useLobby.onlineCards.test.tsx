// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mergeRosterPresence, onlineUsersSignature, useLobby, type OnlineUser } from './useLobby'

const orbitFetch = vi.hoisted(() => vi.fn())
vi.mock('../utils/api', () => ({
  orbitFetch: (...args: unknown[]) => orbitFetch(...args),
  invalidateCache: vi.fn(),
}))
vi.mock('../utils/orbitWebSocket', () => ({ subscribeOrbitWebSocket: () => () => {} }))
vi.mock('../components/games/DeckBuilder', () => ({ getStoredActiveDeckId: () => 'deck-1' }))

const identity = { orbitId: 'me', publicKeyHex: 'pk', privateKeyHex: 'sk' } as never
const settings = { autoRefresh: false }

const card = (id: string, name: string) => ({
  id, name, rarity: 'gold', frame: 'gold-frame', value: 1500,
})

let roster: OnlineUser[]

function jsonResponse(data: unknown) {
  return { ok: true, status: 200, json: async () => data } as Response
}

beforeEach(() => {
  orbitFetch.mockReset()
  roster = [{
    id: 'peer-1', display_name: 'Peer One', pfp_url: null, tags: [],
    cards: [card('card-1', 'First')], card_count: 4,
  }]
  orbitFetch.mockImplementation(async (url: string) => {
    const u = String(url)
    if (u.includes('/api/lobby/special')) return jsonResponse({ active: [], recent: [] })
    if (u.includes('/api/lobby/images')) return jsonResponse([])
    if (u.includes('/api/notifications')) return jsonResponse({ notifications: [], unread: 0 })
    if (u.includes('/api/lobby/invites')) return jsonResponse({ invites: [] })
    if (u.includes('/api/lobby')) return jsonResponse({
      status: 'lobby', players: [], auto_queue: false, online_users: roster,
    })
    return jsonResponse({})
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('mergeRosterPresence (arena = player count)', () => {
  it('adds cross-node online peers, skips self and offline, never duplicates', () => {
    const node: OnlineUser[] = [{ id: 'local-1', display_name: 'Local', pfp_url: null, tags: [] }]
    const records = new Map([
      ['cross-2', { displayName: 'Sleeves', pfpUrl: 'urn:sha256:abc' }],
      ['self', { displayName: 'Me' }],
      ['offline-3', { displayName: 'Gone' }],
    ])
    const merged = mergeRosterPresence(node, records, (id) => id !== 'offline-3', 'self')
    expect(merged.map((u) => u.id)).toEqual(['local-1', 'cross-2'])
    expect(merged[1]).toMatchObject({ display_name: 'Sleeves', pfp_url: 'urn:sha256:abc', card_count: 0 })
    // A presence peer is from another node: the arena shows them but cannot
    // queue or pair with them.
    expect(merged[1].crossNode).toBe(true)
    expect(merged[0].crossNode).toBeUndefined()
  })
})

describe('useLobby online roster cards', () => {
  it('threads real card previews/count into state and dedupes on card ids + count', async () => {
    const { result } = renderHook(() => useLobby({ identity, settings }))

    await waitFor(() => expect(result.current.onlineUsers).toHaveLength(1))
    expect(result.current.onlineUsers[0].cards?.[0]).toMatchObject({ id: 'card-1', name: 'First' })
    expect(result.current.onlineUsers[0].card_count).toBe(4)
    const firstSig = onlineUsersSignature(result.current.onlineUsers)
    expect(firstSig).toContain('card-1')
    expect(firstSig).toContain('4')

    // Same players and names, different cards: the signature MUST change so
    // the roster state actually updates instead of being swallowed by a
    // coarse dedupe key.
    roster = [{ ...roster[0], cards: [card('card-2', 'Second')], card_count: 5 }]
    await act(async () => { await result.current.refresh({ force: true }) })
    await waitFor(() => expect(result.current.onlineUsers[0].cards?.[0].id).toBe('card-2'))
    expect(result.current.onlineUsers[0].card_count).toBe(5)
    expect(onlineUsersSignature(result.current.onlineUsers)).not.toBe(firstSig)
  })

  it('a user with no cards stays in the roster with an empty preview', async () => {
    roster = [{ id: 'empty', display_name: 'No Cards', pfp_url: null, tags: [], cards: [], card_count: 0 }]
    const { result } = renderHook(() => useLobby({ identity, settings }))
    await waitFor(() => expect(result.current.onlineUsers).toHaveLength(1))
    expect(result.current.onlineUsers[0].cards).toEqual([])
    expect(result.current.onlineUsers[0].card_count).toBe(0)
  })

  it('never issues a heartbeat POST, on focus or visibility change', async () => {
    renderHook(() => useLobby({ identity, settings }))
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(orbitFetch.mock.calls.some(([u, o]) =>
      String(u).includes('/api/users/heartbeat') && (o as { method?: string })?.method === 'POST',
    )).toBe(false)
  })
})
