// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../utils/orbitWebSocket', () => ({
  subscribeOrbitWebSocket: vi.fn(() => () => {}),
  sendOrbitWebSocket: vi.fn(() => true),
}))
vi.mock('../utils/api', () => ({
  orbitFetch: vi.fn(),
  getApiBaseUrl: () => 'http://localhost',
}))

import { subscribeOrbitWebSocket, sendOrbitWebSocket } from '../utils/orbitWebSocket'
import { orbitFetch } from '../utils/api'
import {
  watchPartyStore,
  resetWatchParty,
  handleWatchMessage,
  createParty,
  createPartyFromLocal,
  expandPlaylist,
  loadPartyVideos,
  joinParty,
  joinPartyById,
  restoreRememberedParties,
  watchJoinNotice,
  sendPartyChat,
  leaveParty,
  controlPlayback,
  rememberedRooms,
  MAX_SLOTS,
} from './watchPartyStore'

const identity = { orbitId: 'me', publicKeyHex: 'p', privateKeyHex: 'k' } as never
const ls = new Map<string, string>()

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => ls.get(k) ?? null,
    setItem: (k: string, v: string) => ls.set(k, v),
    removeItem: (k: string) => ls.delete(k),
  })
  vi.mocked(sendOrbitWebSocket).mockClear()
  vi.mocked(orbitFetch).mockClear()
  resetWatchParty()
})
afterEach(() => vi.unstubAllGlobals())

describe('watchPartyStore', () => {
  it('createParty posts the URL, then joins + subscribes', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ party: { id: 'p1', name: 'Night', url: '/api/objects/x' } }), { status: 201 }),
    )
    const res = await createParty(identity, 'https://example.com/v', 'Night')
    expect(res.ok).toBe(true)
    expect(subscribeOrbitWebSocket).toHaveBeenCalled()
    expect(watchPartyStore.getSnapshot().parties[0]?.id).toBe('p1')
    expect(watchPartyStore.getSnapshot().subscribed).toBe(true)
    expect(sendOrbitWebSocket).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'watch.join', party: 'p1' }),
    )
  })

  it('createParty surfaces the server parse error verbatim', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Could not find a playable video at that link.' }), { status: 422 }),
    )
    const res = await createParty(identity, 'https://example.com/junk', '')
    expect(res.ok).toBe(false)
    expect(res.error).toContain('playable video')
    expect(watchPartyStore.getSnapshot().parties).toHaveLength(0)
  })

  it('sync/roster frames update the right party; foreign parties ignored', () => {
    joinParty(identity, { id: 'p1', name: 'N', url: '/api/objects/x' })
    joinParty(identity, { id: 'p2', name: 'M', url: '/api/objects/y' })
    handleWatchMessage({ type: 'watch.sync', party: 'p1', frame: { url: '/api/objects/x', action: 'play', position: 5, rate: 1, updatedAt: 100 } })
    const [p1, p2] = watchPartyStore.getSnapshot().parties
    expect(p1.frame?.position).toBe(5)
    expect(p2.frame).toBeNull()
    handleWatchMessage({ type: 'watch.sync', party: 'ghost', frame: { action: 'pause', position: 99 } })
    expect(watchPartyStore.getSnapshot().parties.find((p) => p.id === 'p1')!.frame?.position).toBe(5)
    handleWatchMessage({ type: 'watch.roster', party: 'p1', members: [{ id: 'u2', name: 'Bob' }] })
    // The roster is NORMALIZED by the shared contract: a member without a
    // mute flag is not muted.
    expect(watchPartyStore.getSnapshot().parties.find((p) => p.id === 'p1')!.members).toEqual([{ id: 'u2', name: 'Bob', muted: false }])
  })

  it('watch.chat appends text (clamped) to the right party only', () => {
    joinParty(identity, { id: 'p1', name: 'N', url: 'u' })
    handleWatchMessage({ type: 'watch.chat', party: 'p1', msgId: 'm1', from: { id: 'u2', name: 'Bob' }, text: 'yo', at: 5 })
    handleWatchMessage({ type: 'watch.chat', party: 'p1', msgId: 'm2', from: { id: 'u2', name: 'Bob' }, text: 'x'.repeat(100), at: 6 })
    const p = watchPartyStore.getSnapshot().parties[0]
    expect(p.chat).toEqual([
      { id: 'm1', from: 'u2', name: 'Bob', text: 'yo', at: 5 },
      { id: 'm2', from: 'u2', name: 'Bob', text: 'x'.repeat(80), at: 6 },
    ])
    handleWatchMessage({ type: 'watch.chat_del', party: 'p1', msgId: 'm1' })
    expect(watchPartyStore.getSnapshot().parties[0].chat.map((c) => c.id)).toEqual(['m2'])
    sendPartyChat('p1', ' hey ')
    expect(sendOrbitWebSocket).toHaveBeenLastCalledWith({ type: 'watch.chat', party: 'p1', text: 'hey' })
  })

  it('__ws_reconnected re-joins every open party', () => {
    joinParty(identity, { id: 'a', name: 'A', url: 'u' })
    joinParty(identity, { id: 'b', name: 'B', url: 'u' })
    vi.mocked(sendOrbitWebSocket).mockClear()
    handleWatchMessage({ type: '__ws_reconnected' })
    expect(sendOrbitWebSocket).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch.join', party: 'a' }))
    expect(sendOrbitWebSocket).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch.join', party: 'b' }))
  })

  it('watch.kicked drops the party and sets the notice', () => {
    joinParty(identity, { id: 'a', name: 'Alone', url: 'u' })
    handleWatchMessage({ type: 'watch.kicked', party: 'a' })
    expect(watchPartyStore.getSnapshot().parties).toHaveLength(0)
    expect(watchPartyStore.getSnapshot().kickedNotice).toContain('Alone')
  })

  it('watch.gone drops the room with a closed notice (no ghost 404 loop)', () => {
    joinParty(identity, { id: 'a', name: 'Ghost', url: 'u' })
    handleWatchMessage({ type: 'watch.gone', party: 'a' })
    expect(watchPartyStore.getSnapshot().parties).toHaveLength(0)
    expect(watchPartyStore.getSnapshot().kickedNotice).toContain('closed')
  })

  it('roster join-snapshot restores frame, chat and queue', () => {
    joinParty(identity, { id: 'a', name: 'A', url: 'u' })
    handleWatchMessage({
      type: 'watch.roster', party: 'a', host: 'me',
      members: [{ id: 'me', name: 'Me' }],
      frame: { url: 'u', action: 'play', position: 10, rate: 1, updatedAt: 100, by: 'Bob' },
      chat: [{ id: 'c1', from: 'u2', name: 'Bob', text: 'hi', at: 1 }],
      queue: [{ id: 'q1', name: 'vid', url: 'u' }], current: 'q1',
    })
    const p = watchPartyStore.getSnapshot().parties[0]
    expect(p.frame?.position).toBe(10)
    expect(p.host).toBe('me')
    expect(p.queue).toEqual([{ id: 'q1', name: 'vid', url: 'u' }])
    expect(p.current).toBe('q1')
    expect(p.mediaName).toBe('vid')
  })

  it('caps slots at MAX_SLOTS, oldest evicted', () => {
    for (let i = 0; i < MAX_SLOTS + 1; i++) joinParty(identity, { id: `p${i}`, name: 'x', url: 'u' })
    const ids = watchPartyStore.getSnapshot().parties.map((p) => p.id)
    expect(ids).toHaveLength(MAX_SLOTS)
    expect(ids).not.toContain('p0')
  })

  it('controlPlayback sends the frame shape', () => {
    controlPlayback('p9', 'play', 12)
    expect(sendOrbitWebSocket).toHaveBeenCalledWith({ type: 'watch', party: 'p9', action: 'play', position: 12, cmdId: expect.any(String) })
    controlPlayback('p9', 'pause', -5)
    expect(sendOrbitWebSocket).toHaveBeenLastCalledWith({ type: 'watch', party: 'p9', action: 'pause', position: 0, cmdId: expect.any(String) })
  })

  it('leaveParty unsubscribes only when the last party is gone', () => {
    const unsub = vi.fn()
    vi.mocked(subscribeOrbitWebSocket).mockReturnValue(unsub)
    joinParty(identity, { id: 'a', name: 'A', url: 'u' })
    joinParty(identity, { id: 'b', name: 'B', url: 'u' })
    leaveParty('a')
    expect(unsub).not.toHaveBeenCalled()
    leaveParty('b')
    expect(unsub).toHaveBeenCalledTimes(1)
    expect(watchPartyStore.getSnapshot().subscribed).toBe(false)
  })

  it('leaving a room is not closing it: only watch.leave is sent and the room stays re-enterable', () => {
    vi.mocked(subscribeOrbitWebSocket).mockReturnValue(vi.fn())
    joinParty(identity, { id: 'keep-me', name: 'K', url: 'u' })
    leaveParty('keep-me')
    // Closing a room is a separate, host-authorized act (`disbandParty`).
    expect(sendOrbitWebSocket).toHaveBeenCalledWith({ type: 'watch.leave', party: 'keep-me' })
    expect(sendOrbitWebSocket).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'watch.disband' }))
    // Private rooms are invisible in the public listing, so the remembered id is
    // the only way back in — dropping it here would effectively end the room.
    expect(rememberedRooms().some((r) => r.id === 'keep-me')).toBe(true)
  })

  it('joinPartyById fetches the snapshot before joining', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'z', name: 'Z', url: '/api/objects/z', frame: {}, members: [] }), { status: 200 }),
    )
    expect(await joinPartyById(identity, 'z')).toBe(true)
    expect(watchPartyStore.getSnapshot().parties[0]?.url).toBe('/api/objects/z')
    vi.mocked(orbitFetch).mockResolvedValueOnce(new Response('{}', { status: 404 }))
    expect(await joinPartyById(identity, 'gone')).toBe(false)
  })

  it('loadPartyVideos posts items with idempotency IDs and reports the failed list', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, added: [{ id: 'q1', name: 'a', url: '/api/objects/a' }], failed: ['https://junk/2'] }), { status: 200 }),
    )
    const r = await loadPartyVideos(identity, 'p1', ['https://a', 'https://junk/2'], true)
    const call = vi.mocked(orbitFetch).mock.calls.at(-1)!
    expect(call[0]).toBe('/api/watchparty/p1/video')
    const body = JSON.parse(String((call[1] as RequestInit).body))
    expect(body.queueOnly).toBe(true)
    expect(body.items.map((it: any) => it.url)).toEqual(['https://a', 'https://junk/2'])
    expect(body.items.every((it: any) => typeof it.cmdId === 'string' && it.cmdId.length > 0)).toBe(true)
    expect(r).toEqual({ ok: true, added: 1, failed: ['https://junk/2'], failedDetails: [], truncated: false })
  })

  it('loadPartyVideos surfaces server errors', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Add up to 10 videos at a time.' }), { status: 400 }),
    )
    const r = await loadPartyVideos(identity, 'p1', ['x'], false)
    expect(r.ok).toBe(false)
    expect(r.error).toContain('10 videos')
  })

  it('expandPlaylist uses server expansion when endpoint returns ok', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({
        ok: true,
        isPlaylist: true,
        count: 2,
        playlistTitle: 'Server PL',
        items: [{ url: 'https://v1' }, { url: 'https://v2' }],
      }), { status: 200 }),
    )
    const res = await expandPlaylist(identity, 'https://pmvhaven.com/playlists/6a815df3bc31b18d74b252f9')
    expect(res.isPlaylist).toBe(true)
    expect(res.count).toBe(2)
    expect(res.playlistTitle).toBe('Server PL')
  })

  it('expandPlaylist falls back to client pmvhaven manifest when server returns 404', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(new Response('404', { status: 404 }))
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({
        data: {
          name: 'Client PL',
          videos: ['65b4c16b43134d3e15acafbc', '6824710fba516ce0d0e63f71'],
        },
      }), { status: 200 }),
    ))
    const res = await expandPlaylist(identity, 'https://pmvhaven.com/playlists/6a815df3bc31b18d74b252f9')
    expect(res.isPlaylist).toBe(true)
    expect(res.count).toBe(2)
    expect(res.playlistTitle).toBe('Client PL')
    expect(res.items[0].url).toBe('https://pmvhaven.com/video/65b4c16b43134d3e15acafbc')
    expect(res.items[1].url).toBe('https://pmvhaven.com/video/6824710fba516ce0d0e63f71')
  })

  it('drops stale sync/queue revisions but accepts snapshots', () => {
    joinParty(identity, { id: 'p1', name: 'N', url: 'u' })
    handleWatchMessage({ type: 'watch.sync', party: 'p1', frame: { url: 'u', action: 'play', position: 8, rate: 1, updatedAt: 100, rev: 5 } })
    handleWatchMessage({ type: 'watch.sync', party: 'p1', frame: { url: 'u', action: 'pause', position: 1, rate: 1, updatedAt: 101, rev: 4 } })
    expect(watchPartyStore.getSnapshot().parties[0].frame?.position).toBe(8)
    handleWatchMessage({ type: 'watch.queue', party: 'p1', queue: [], current: '', queueRev: 2 })
    handleWatchMessage({ type: 'watch.queue', party: 'p1', queue: [{ id: 'old', name: 'old', url: 'u' }], current: '', queueRev: 1 })
    expect(watchPartyStore.getSnapshot().parties[0].queue).toEqual([])
  })

  it('createPartyFromLocal posts the verified entry, then joins', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ party: { id: 'p1', name: 'Night', url: '/api/objects/o1' } }), { status: 201 }),
    )
    const entry = { objectId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', name: 'clip.mp4', hash: 'f'.repeat(64), size: 10 }
    const res = await createPartyFromLocal(identity, entry, 'Night')
    expect(res).toEqual({ ok: true, partyId: 'p1' })
    const call = vi.mocked(orbitFetch).mock.calls.at(-1)!
    expect(call[0]).toBe('/api/watchparty')
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ localEntry: entry, name: 'Night' })
    expect(sendOrbitWebSocket).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch.join', party: 'p1' }))
  })

  it('redeems a private invite before reading the snapshot', async () => {
    vi.mocked(orbitFetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'z', name: 'Z', url: '/api/objects/z' }), { status: 200 }))
    expect(await joinPartyById(identity, 'z', 'invite-token')).toBe(true)
    const redeem = vi.mocked(orbitFetch).mock.calls[0]!
    expect(redeem[0]).toBe('/api/watchparty/z/join')
    expect(JSON.parse(String((redeem[1] as RequestInit).body))).toEqual({ invite: 'invite-token' })
    expect(sendOrbitWebSocket).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch.join', party: 'z', invite: 'invite-token' }))
  })

  it('leaving keeps the remembered row but flips rejoinOnBoot synchronously', () => {
    joinParty(identity, { id: 'left-room', name: 'Left', url: 'u' })
    expect(rememberedRooms().find((r) => r.id === 'left-room')?.rejoinOnBoot).toBe(true)
    leaveParty('left-room')
    // Still re-enterable ("Recently watched"), but never auto-joined on boot.
    expect(rememberedRooms().some((r) => r.id === 'left-room')).toBe(true)
    expect(rememberedRooms().find((r) => r.id === 'left-room')?.rejoinOnBoot).toBe(false)
    // Written NOW, not on the 400ms debounce: a quick relaunch must not undo it.
    const persisted = JSON.parse(String(ls.get('gmatch_watchparties_v1') || '[]'))
    expect(persisted.find((r: any) => r.id === 'left-room')?.rejoinOnBoot).toBe(false)
  })

  it('restoreRememberedParties skips rooms the player left', async () => {
    joinParty(identity, { id: 'skip-on-boot', name: 'Skip', url: 'u' })
    leaveParty('skip-on-boot')
    vi.mocked(orbitFetch).mockClear()
    vi.mocked(orbitFetch).mockResolvedValue(new Response('{}', { status: 404 }))
    expect((await restoreRememberedParties(identity)).restored).toBe(0)
    expect(vi.mocked(orbitFetch).mock.calls.some((c) => String(c[0]).includes('skip-on-boot'))).toBe(false)
  })

  it('manually rejoining a left room re-arms rejoinOnBoot', async () => {
    joinParty(identity, { id: 'rejoin-again', name: 'Again', url: 'u' })
    leaveParty('rejoin-again')
    expect(rememberedRooms().find((r) => r.id === 'rejoin-again')?.rejoinOnBoot).toBe(false)
    vi.mocked(orbitFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'rejoin-again', name: 'Again', url: '/api/objects/a' }), { status: 200 }),
    )
    expect(await joinPartyById(identity, 'rejoin-again')).toBe(true)
    expect(rememberedRooms().find((r) => r.id === 'rejoin-again')?.rejoinOnBoot).toBe(true)
  })

  it('joinPartyById applies the HTTP snapshot immediately, without a WS join', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(new Response(JSON.stringify({
      id: 'snap', name: 'Snap', url: '/api/objects/s', host: 'host-1',
      members: [{ id: 'host-1', name: 'Host', muted: false }],
      frame: { url: '/api/objects/s', action: 'play', position: 42, rate: 1, updatedAt: 100, rev: 2 },
      chat: [{ id: 'c1', from: 'host-1', name: 'Host', text: 'hi', at: 1 }],
      queue: [{ id: 'q1', name: 'clip', url: '/api/objects/s' }],
      current: 'q1', queueRev: 3, settingsRev: 4,
    }), { status: 200 }))
    expect(await joinPartyById(identity, 'snap')).toBe(true)
    const p = watchPartyStore.getSnapshot().parties.find((x) => x.id === 'snap')!
    expect(p.frame?.position).toBe(42)
    expect(p.frameRev).toBe(2)
    expect(p.chat.map((c) => c.id)).toEqual(['c1'])
    expect(p.queue.map((q) => q.id)).toEqual(['q1'])
    expect(p.current).toBe('q1')
    expect(p.host).toBe('host-1')
  })

  it('queues watch.join when the socket is closed and re-sends on reconnect', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(new Response(JSON.stringify({
      id: 'queued', name: 'Queued', url: '/api/objects/q',
      frame: { url: '/api/objects/q', action: 'pause', position: 0, rate: 1, updatedAt: 1 },
    }), { status: 200 }))
    // The clock ping fires first on subscribe, so hold the socket closed for
    // the whole join rather than with a single once-value.
    vi.mocked(sendOrbitWebSocket).mockReturnValue(false)
    expect(await joinPartyById(identity, 'queued')).toBe(true)
    expect(watchJoinNotice()).toContain('socket reconnects')
    vi.mocked(sendOrbitWebSocket).mockReturnValue(true)
    vi.mocked(sendOrbitWebSocket).mockClear()
    handleWatchMessage({ type: '__ws_reconnected' })
    expect(sendOrbitWebSocket).toHaveBeenCalledWith(expect.objectContaining({ type: 'watch.join', party: 'queued' }))
  })

  it('reports the real reason a join failed', async () => {
    vi.mocked(orbitFetch).mockResolvedValueOnce(new Response('{}', { status: 404 }))
    expect(await joinPartyById(identity, 'missing')).toBe(false)
    expect(watchJoinNotice()).toContain('Private rooms need an invite')
    vi.mocked(orbitFetch).mockRejectedValueOnce(new Error('offline'))
    expect(await joinPartyById(identity, 'dead-node')).toBe(false)
    expect(watchJoinNotice()).toContain('Node unreachable')
  })
})
