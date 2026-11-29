import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FeedingChallengeStore,
  loadFeedingChallenge,
  subscribeFeedingChallenge,
  type FeedingLogEntry,
} from './feedingChallengeStore'
import { _test as secureTest, initSecureStorage } from './secure-storage'

/**
 * The match must survive a dropped peer: every transition is appended to a
 * durable log, the current state is read back on boot, and replaying a sealed
 * envelope cannot score twice or move the round twice.
 */

const HASH = 'a'.repeat(64)
const LEGACY = 'b'.repeat(40)

function stubLocalStorage(): Map<string, string> {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size },
  })
  return store
}

let now = 1000
let raw: Map<string, string>

function storeFor(who: string): FeedingChallengeStore {
  return new FeedingChallengeStore(who, () => now)
}

function playToReview(s: FeedingChallengeStore, id: string, peer: string): void {
  s.createInvite({ id, peerId: peer, role: 'guest', question: 'Who?', transitionId: `${id}-invite` })
  s.applyCrop(id, { cropHash: HASH, fullHash: LEGACY, transitionId: `${id}-crop` })
  s.applyAnswer(id, { answer: 'Nadia', transitionId: `${id}-answer` })
}

describe('FeedingChallengeStore', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    raw = stubLocalStorage()
    secureTest.reset()
    now = 1000
  })

  it('scopes matches and the global tally per identity', () => {
    const alice = storeFor('alice')
    const bob = storeFor('bob')
    alice.createInvite({ id: 'm-1', peerId: 'p-1', role: 'host', question: 'q', answer: 'a', transitionId: 't1' })
    expect(alice.matches()).toHaveLength(1)
    expect(bob.matches()).toHaveLength(0)
    // One whitelisted secure key, with the identities separated INSIDE its value.
    const persisted = JSON.parse(raw.get('gmatch_feeding_v1') ?? '{}') as Record<string, unknown>
    expect(Object.keys(persisted)).toContain('alice')
    expect(Object.keys(persisted)).not.toContain('bob')
  })

  it('appends each transition once and never double-scores a replay', () => {
    const s = storeFor('alice')
    playToReview(s, 'm-1', 'p-1')
    expect(s.ingest({ type: 'verdict', matchId: 'm-1', input: { verdict: 'right', transitionId: 'v1' } })).not.toBeNull()
    expect(s.tally()).toEqual({ wins: 1, losses: 0 })
    const log = s.log('m-1')
    expect(log.map((e: FeedingLogEntry) => e.type)).toEqual(['invite', 'crop', 'answer', 'verdict'])

    const replay = s.ingest({ type: 'verdict', matchId: 'm-1', input: { verdict: 'right', transitionId: 'v1' } })
    expect(replay?.phase).toBe('revealed')
    expect(s.tally()).toEqual({ wins: 1, losses: 0 })
    expect(s.log('m-1')).toHaveLength(4)
  })

  it('survives a reload: new instance reads the same round and tally', () => {
    const first = storeFor('alice')
    playToReview(first, 'm-1', 'p-1')
    first.ingest({ type: 'verdict', matchId: 'm-1', input: { verdict: 'wrong', transitionId: 'v1' } })
    first.advanceRound('m-1', 'adv1')

    const reloaded = storeFor('alice')
    const match = reloaded.match('m-1')
    expect(match?.round).toBe(1) // the round was not finished; no advance happened
    expect(match?.attempts).toBe(1)
    expect(match?.lastVerdict).toBe('wrong')
    // First rejection is a retry, not a round loss — no score is credited.
    expect(reloaded.tally()).toEqual({ wins: 0, losses: 0 })
    expect(reloaded.log('m-1')).toHaveLength(4)
  })

  it('keeps the global tally across different peers and matches', () => {
    const s = storeFor('alice')
    playToReview(s, 'm-1', 'p-1')
    s.applyVerdict('m-1', { verdict: 'right', transitionId: 'v1' })
    playToReview(s, 'm-2', 'p-2')
    s.applyVerdict('m-2', { verdict: 'right', transitionId: 'v2' })
    expect(s.tally()).toEqual({ wins: 2, losses: 0 })
    expect(s.currentForPeer('p-1')?.id).toBe('m-1')
    expect(s.currentForPeer('p-2')?.id).toBe('m-2')
  })

  it('never stores the hidden answer in a guest record', () => {
    const s = storeFor('guest')
    playToReview(s, 'm-1', 'p-1')
    expect(s.match('m-1')?.answer).toBeUndefined()
    expect(s.match('m-1')?.lastAnswer).toBe('Nadia')
  })

  it('prunes only finished matches older than 30 days', () => {
    const s = storeFor('alice')
    playToReview(s, 'old-done', 'p-1')
    s.applyVerdict('old-done', { verdict: 'right', transitionId: 'v1' })
    // Finish it honestly: round 1 win -> advance -> round 2 win.
    s.advanceRound('old-done', 'adv1')
    s.applyAnswer('old-done', { answer: 'Nadia', transitionId: 'a2' })
    s.applyVerdict('old-done', { verdict: 'right', transitionId: 'v2' })
    playToReview(s, 'old-open', 'p-2')
    s.applyVerdict('old-open', { verdict: 'wrong', transitionId: 'v3' })

    now = 1000 + 31 * 24 * 60 * 60 * 1000
    s.prune()
    expect(s.match('old-done')).toBeNull()
    expect(s.match('old-open')?.id).toBe('old-open') // unfinished, never forfeited
    expect(s.tally()).toEqual({ wins: 2, losses: 0 })
    // A fresh boot sees the same pruned world.
    const reloaded = storeFor('alice')
    expect(reloaded.matches().map((m) => m.id)).toEqual(['old-open'])
  })

  it('notifies subscribers on a real change, not on a replay', () => {
    const s = storeFor('alice')
    const listener = vi.fn()
    const off = subscribeFeedingChallenge(listener)
    s.createInvite({ id: 'm-1', peerId: 'p-1', role: 'host', question: 'q', answer: 'a', transitionId: 't1' })
    expect(listener).toHaveBeenCalledTimes(1)
    s.ingest({ type: 'invite', input: { id: 'm-1', peerId: 'p-1', role: 'host', question: 'q', answer: 'a', transitionId: 't1' } })
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    s.applyCrop('m-1', { cropHash: HASH, fullHash: LEGACY, transitionId: 't2' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('loadFeedingChallenge exposes the UI snapshot', () => {
    const s = storeFor('alice')
    playToReview(s, 'm-1', 'p-1')
    const snapshot = loadFeedingChallenge('alice')
    expect(snapshot.matches).toHaveLength(1)
    expect(snapshot.tally).toEqual({ wins: 0, losses: 0 })
    expect(loadFeedingChallenge(null)).toEqual({ matches: [], tally: { wins: 0, losses: 0 } })
  })

  it('ignores corrupt durable records without fabricating state', () => {
    const first = storeFor('alice')
    playToReview(first, 'm-1', 'p-1')
    const all = JSON.parse(raw.get('gmatch_feeding_v1') ?? '{}') as Record<string, unknown>
    all.alice = '{not json'
    raw.set('gmatch_feeding_v1', JSON.stringify(all))
    expect(storeFor('alice').matches()).toEqual([])
    expect(storeFor('alice').tally()).toEqual({ wins: 0, losses: 0 })
  })

  it('migrates legacy scoped keys into the base object once', () => {
    const first = storeFor('alice')
    playToReview(first, 'm-1', 'p-1')
    const all = JSON.parse(raw.get('gmatch_feeding_v1') ?? '{}') as Record<string, {
      matches: unknown; logs: unknown; tally: unknown
    }>
    raw.set('gmatch_feeding_v1:matches:alice', JSON.stringify(all.alice.matches))
    raw.set('gmatch_feeding_v1:log:alice', JSON.stringify(all.alice.logs))
    raw.set('gmatch_feeding_v1:tally:alice', JSON.stringify(all.alice.tally))
    raw.delete('gmatch_feeding_v1')

    const reloaded = storeFor('alice')
    expect(reloaded.match('m-1')?.phase).toBe('awaiting_review')
    expect(reloaded.log('m-1')).toHaveLength(3)
    expect(JSON.parse(raw.get('gmatch_feeding_v1') ?? '{}')).toHaveProperty('alice')
  })

  it('survives secure-storage re-init as on a packaged relaunch', async () => {
    const kv = new Map<string, string>()
    const bridge = {
      secureAvailable: vi.fn(async () => true),
      secureGet: vi.fn(async (k: string) => kv.get(k) ?? null),
      secureSet: vi.fn(async (k: string, v: string) => { kv.set(k, v) }),
      secureDelete: vi.fn(async (k: string) => { kv.delete(k) }),
    }
    vi.stubGlobal('window', {
      gmatch: bridge,
      addEventListener: () => {},
      dispatchEvent: () => true,
    })
    const ID = 'abcdef0123456789-identity'
    await initSecureStorage()
    const first = new FeedingChallengeStore(ID, () => now)
    first.createInvite({ id: 'm-1', peerId: 'p-1', role: 'host', question: 'q?', answer: 'secret', transitionId: 't1' })
    first.applyCrop('m-1', { cropHash: HASH, fullHash: LEGACY, transitionId: 't2' })
    first.applyAnswer('m-1', { answer: 'Nadia', transitionId: 't3' })
    first.applyVerdict('m-1', { verdict: 'right', transitionId: 't4' })
    expect(first.tally()).toEqual({ wins: 0, losses: 1 })
    await vi.waitFor(() => expect(kv.has('gmatch_feeding_v1')).toBe(true))

    // New renderer: the RAM mirror is empty until initSecureStorage reloads the KV.
    secureTest.reset()
    await initSecureStorage()
    const reloaded = loadFeedingChallenge(ID, now)
    expect(reloaded.matches.map((m) => m.id)).toEqual(['m-1'])
    expect(reloaded.matches[0].answer).toBe('secret')
    expect(reloaded.tally).toEqual({ wins: 0, losses: 1 })
  })
})
