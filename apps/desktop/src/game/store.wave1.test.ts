// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const booru = vi.hoisted(() => ({
  fetchPosts: vi.fn(),
  fetchPostsMulti: vi.fn(),
}))
vi.mock('../services/booru', () => ({
  fetchPosts: booru.fetchPosts,
  fetchPostsMulti: booru.fetchPostsMulti,
  clearMirrorCooldowns: vi.fn(),
  clearSeenMemory: vi.fn(),
  matchesQuery: (post: { tags: string[] }, query?: string) => {
    if (!query || post.tags.length === 0) return true
    const toks = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const tags = post.tags.map((t) => t.toLowerCase())
    return toks.some((tok) => tags.some((t) => t === tok || t.includes(tok) || tok.includes(t)))
  },
}))

const vault = vi.hoisted(() => ({ ensurePermanentMedia: vi.fn() }))
vi.mock('../utils/mediaVault', () => vault)

const mem = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, v) },
  removeItem: (k: string) => { mem.delete(k) },
})

import { defaultSave, SAVE_KEY, serialize } from './save'
import { setupTag } from './tags'
import { __resetSaveSlotForTests, useGame, __resetFeedRetryForTests } from './store'
import { __resetBlocklist, __resetUserExcludes, getActiveBlocklistData } from './tagFilter'

const P = (id: string, tags: string[] = ['gangbang']) => ({ id, url: `https://x/${id}.jpg`, tags })
const ok = (posts: ReturnType<typeof P>[]) => ({ posts, source: 't', ok: true })
const offline = { posts: [], source: null, ok: false, offline: true }

const blocklistBan = vi.fn(async (terms: string[]) => ({
  ok: true,
  data: { blocklist: [...getActiveBlocklistData().blocklist, ...terms], suggested: [], noise: [] },
  added: terms,
}))

beforeEach(() => {
  mem.clear()
  booru.fetchPosts.mockReset()
  booru.fetchPostsMulti.mockReset()
  vault.ensurePermanentMedia.mockReset()
  blocklistBan.mockClear()
  ;(window as unknown as { gmatch: unknown }).gmatch = { blocklistBan }
  __resetBlocklist()
  __resetUserExcludes()
  __resetSaveSlotForTests()
  __resetFeedRetryForTests()
  useGame.getState().resetGame()
})

describe('Wave 1: market lock and merge', () => {
  it('releases the fetch lock even when the market request rejects', async () => {
    booru.fetchPosts.mockRejectedValueOnce(new Error('network down'))
    useGame.setState({ tags: [setupTag('gangbang')] })
    await expect(useGame.getState().refreshTagMarket()).rejects.toThrow('network down')
    expect(useGame.getState().fetching).toBe(false)
  })

  it('merges offers against fresh owned tags bought during the await', async () => {
    let release: (v: unknown) => void = () => {}
    booru.fetchPosts.mockImplementationOnce(() => new Promise((r) => { release = r }))
    const tag = setupTag('gangbang')
    useGame.setState({ tags: [tag], points: 100_000 })
    const round = useGame.getState().refreshTagMarket()
    await Promise.resolve()
    // Player levels and selects the tag while the round is in flight.
    expect(useGame.getState().buyTag('gangbang')).toBe(true)
    useGame.setState({ tags: useGame.getState().tags.map((t) => ({ ...t, selected: false })) })
    release(ok([P('p1', ['gangbang', 'blonde'])]))
    await round
    const fresh = useGame.getState().tags.find((t) => t.name === 'gangbang')
    expect(fresh?.level).toBe(2)
    expect(fresh?.selected).toBe(false)
    expect(useGame.getState().fetching).toBe(false)
  })
})

describe('Wave 1: held KO + fetch round', () => {
  it('flushes the held KO before applying a round that finished mid-KO', async () => {
    let release: (v: unknown) => void = () => {}
    booru.fetchPostsMulti.mockImplementationOnce(() => new Promise((r) => { release = r }))
    useGame.setState({
      tags: [setupTag('gangbang')],
      viewMode: '1x1',
      current: P('p1'),
      queue: [P('p2'), P('p3')],
      foeHp: 1,
      foeMaxHp: 12,
      imageReady: true,
    } as never)
    const round = useGame.getState().fetchFeed()
    await Promise.resolve()
    expect(useGame.getState().fetching).toBe(true)

    // KO lands while the round is in flight and parks the replacement.
    expect(useGame.getState().clickImage().killed).toBe(true)
    expect(useGame.getState().pendingNext?.current?.id).toBe('p2')
    release(ok([P('p4'), P('p5')]))
    await round

    // The commit owns the KO swap; the fetched round must survive it.
    expect(useGame.getState().pendingNext).toBeNull()
    expect(useGame.getState().current?.id).toBe('p2')
    expect(useGame.getState().queue.map((p) => p.id).sort()).toEqual(['p3', 'p4', 'p5'])
  })

  it('brainmelt flushes and clears a held KO before resetting', () => {
    useGame.setState({
      xp: 1600,
      totalEarned: 4_000_000,
      viewMode: '1x1',
      current: P('p1'),
      queue: [P('p2')],
      foeHp: 1,
      foeMaxHp: 12,
      imageReady: true,
    } as never)
    expect(useGame.getState().clickImage().killed).toBe(true)
    expect(useGame.getState().pendingNext).not.toBeNull()
    expect(useGame.getState().brainmelt()).toBe(true)
    expect(useGame.getState().pendingNext).toBeNull()
    expect(useGame.getState().current).toBeNull()
    expect(useGame.getState().queue).toEqual([])
  })
})

describe('Wave 1: promotion and grid recovery', () => {
  it('promotes the queue head with fresh HP when current is null on a fetch', async () => {
    booru.fetchPostsMulti.mockResolvedValueOnce(ok([P('p3'), P('p4')]))
    useGame.setState({
      tags: [setupTag('gangbang')],
      viewMode: '1x1',
      current: null,
      queue: [P('p2')],
      foeHp: 3,
      foeMaxHp: 12,
      foeClicks: 5,
    } as never)
    await useGame.getState().fetchFeed()
    const s = useGame.getState()
    expect(s.current?.id).toBe('p2')
    expect(s.foeHp).toBe(s.foeMaxHp)
    expect(s.foeMaxHp).toBeGreaterThan(0)
    expect(s.foeClicks).toBe(0)
    expect(s.queue.map((p) => p.id).sort()).toEqual(['p3', 'p4'])
  })

  it('promotes the queue head with fresh HP on a grid -> single switch', () => {
    useGame.setState({
      viewMode: '3x3',
      current: null,
      queue: [P('p1'), P('p2')],
      grid: [],
      foeHp: 0,
      foeMaxHp: 0,
    } as never)
    useGame.getState().setViewMode('1x1')
    const s = useGame.getState()
    expect(s.current?.id).toBe('p1')
    expect(s.foeHp).toBe(s.foeMaxHp)
    expect(s.foeMaxHp).toBeGreaterThan(0)
    expect(s.queue.map((p) => p.id)).toEqual(['p2'])
  })

  it('purgePost removes the promoted post from the queue and filters gridPast', () => {
    const p1 = P('p1', ['blonde', 'big_breasts'])
    useGame.setState({
      current: p1,
      queue: [p1, P('p2')],
      past: [p1],
      gridPast: [[{ post: p1, hp: 1, maxHp: 2, clicks: 0 }, { post: P('p3'), hp: 1, maxHp: 2, clicks: 0 }]],
      foeHp: 1,
      foeMaxHp: 8,
      foeClicks: 3,
    } as never)
    useGame.getState().purgePost(p1)
    const s = useGame.getState()
    expect(s.current?.id).toBe('p2')
    expect(s.queue.some((p) => p.id === 'p1')).toBe(false)
    expect(s.gridPast[0].map((c) => c.post.id)).toEqual(['p3'])
  })

  it('banTag in grid mode refills the board instead of promoting a stray current', async () => {
    const banned = P('g1', ['yaoi'])
    const safe = [P('q1'), P('q2'), P('q3'), P('q4')]
    useGame.setState({
      viewMode: '3x3',
      current: null,
      queue: safe,
      grid: [
        { post: banned, hp: 1, maxHp: 12, clicks: 0 },
        { post: P('g2'), hp: 1, maxHp: 12, clicks: 0 },
      ],
      gridPast: [[{ post: banned, hp: 1, maxHp: 12, clicks: 0 }]],
      foeHp: 0,
      foeMaxHp: 0,
    } as never)
    expect(await useGame.getState().banTag('yaoi')).toBe(true)
    const s = useGame.getState()
    expect(s.current).toBeNull()
    expect(s.grid).toHaveLength(5)
    expect(s.grid.some((c) => c.post.id === 'g1')).toBe(false)
    expect(s.gridPast[0]).toEqual([])
  })
})

describe('Wave 1: interrupted keepsake persistence on load', () => {
  it('re-kicks persist only for gallery rows downloading/failed with a url', async () => {
    mem.set(SAVE_KEY, serialize({
      ...defaultSave(),
      gallery: [
        { id: 'a', url: 'https://x/a.jpg', tags: [], rarityBase: 1, clicks: 0, rarity: 'Common', boughtAt: 1, saveState: 'downloading' },
        { id: 'b', url: 'https://x/b.jpg', tags: [], rarityBase: 1, clicks: 0, rarity: 'Common', boughtAt: 1, saveState: 'failed' },
        { id: 'c', url: 'https://x/c.jpg', tags: [], rarityBase: 1, clicks: 0, rarity: 'Common', boughtAt: 1, saveState: 'persisted' },
        { id: 'd', url: '', tags: [], rarityBase: 1, clicks: 0, rarity: 'Common', boughtAt: 1, saveState: 'downloading' },
      ],
    }))
    vault.ensurePermanentMedia.mockResolvedValue({ state: 'permanent', ref: 'r' })
    useGame.getState().load()
    await vi.waitFor(() => expect(vault.ensurePermanentMedia.mock.calls.map((c) => c[0])).toEqual(['https://x/a.jpg', 'https://x/b.jpg']))
  })
})

describe('Wave 1: offline failure keeps the feed honest', () => {
  it('keeps current and queue untouched when sources fail', async () => {
    booru.fetchPostsMulti.mockResolvedValueOnce(offline)
    useGame.setState({
      tags: [setupTag('gangbang')],
      viewMode: '1x1',
      current: P('p1'),
      queue: [P('p2')],
      foeHp: 4,
      foeMaxHp: 12,
    } as never)
    await useGame.getState().fetchFeed()
    expect(useGame.getState().current?.id).toBe('p1')
    expect(useGame.getState().queue.map((p) => p.id)).toEqual(['p2'])
    expect(useGame.getState().foeHp).toBe(4)
  })
})
