// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { generateIdentity } from '@orbit/crypto'
import { useFeedingChallenge } from './useFeedingChallenge'
import { FeedingChallengeStore } from '../utils/feedingChallengeStore'
import { decodeBody } from '../utils/mail-dm'
import { PEER_ONLINE_EVENT } from '../utils/p2pSwarm'

const bus = vi.hoisted(() => ({
  sent: [] as string[],
  sendOk: true,
  sender: null as null | ((peerId: string, body: string) => Promise<unknown>),
  inbound: null as null | ((peerId: string, body: any) => void),
}))

vi.mock('../utils/feedingChallengeTransport', () => ({
  setFeedingSender: (fn: typeof bus.sender) => { bus.sender = fn },
  sendFeedingBody: async (_peerId: string, body: string) => {
    if (!bus.sendOk) return false
    bus.sent.push(body)
    await bus.sender?.(_peerId, body)
    return true
  },
  emitFeedingInbound: (peerId: string, body: any) => bus.inbound?.(peerId, body),
  subscribeFeedingInbound: (fn: typeof bus.inbound) => {
    bus.inbound = fn
    return () => { if (bus.inbound === fn) bus.inbound = null }
  },
}))

const storage: Record<string, string> = {}
globalThis.localStorage = {
  getItem: (key) => storage[key] || null,
  setItem: (key, value) => { storage[key] = String(value) },
  removeItem: (key) => { delete storage[key] },
  clear: () => { for (const key of Object.keys(storage)) delete storage[key] },
  key: () => null,
  length: 0,
} as Storage

const alice = generateIdentity()
const bob = generateIdentity()
const hash = 'd'.repeat(64)

beforeEach(() => {
  localStorage.clear()
  bus.sent.length = 0
  bus.sendOk = true
  bus.sender = null
  bus.inbound = null
})

/** Drive a host replica to a decided (finished) match through the real store. */
function finishMatch(store: FeedingChallengeStore, id: string) {
  act(() => {
    store.createInvite({ id, peerId: bob.orbitId, role: 'host', question: 'q', answer: 'a', transitionId: `${id}-1` })
    store.applyCrop(id, { cropHash: hash, fullHash: hash, transitionId: `${id}-2` })
    store.applyAnswer(id, { answer: 'a', transitionId: `${id}-3` })
    store.applyVerdict(id, { verdict: 'right', transitionId: `${id}-4` })
    store.advanceRound(id, `${id}-5`)
    store.applyAnswer(id, { answer: 'a', transitionId: `${id}-6` })
    store.applyVerdict(id, { verdict: 'right', transitionId: `${id}-7` })
  })
  expect(store.match(id)?.phase).toBe('finished')
}

describe('useFeedingChallenge', () => {
  it('commits locally before sending and never transmits the hidden answer', async () => {
    const { result } = renderHook(() => useFeedingChallenge(alice))
    let id: string | null = null
    await act(async () => { id = await result.current.invite(bob.orbitId, 'name the picture', 'host-only-secret') })

    expect(id).toBeTruthy()
    const match = result.current.matches.find((m) => m.id === id)
    expect(match).toMatchObject({ role: 'host', question: 'name the picture', phase: 'invited' })
    expect(match?.answer).toBe('host-only-secret')
    expect(bus.sent).toHaveLength(1)
    expect(JSON.stringify(bus.sent)).not.toContain('host-only-secret')

    const store = new FeedingChallengeStore(alice.orbitId)
    const transitionId = store.log(id!)[0].transitionId
    expect(decodeBody(bus.sent[0])).toMatchObject({
      k: 'fc_invite', m: id, t: transitionId, q: 'name the picture',
    })
  })

  it('keeps the local commit when the peer is unreachable and reports the failure', async () => {
    bus.sendOk = false
    const { result } = renderHook(() => useFeedingChallenge(alice))
    await act(async () => { await result.current.invite(bob.orbitId, 'question', 'secret') })

    expect(result.current.matches).toHaveLength(1)
    expect(result.current.matches[0].answer).toBe('secret')
    expect(result.current.error).toBe('peer unreachable')
  })

  it('refuses to send a verdict from the guest side', async () => {
    const guestStore = new FeedingChallengeStore(alice.orbitId)
    act(() => {
      guestStore.createInvite({
        id: 'guest-match', peerId: bob.orbitId, role: 'guest',
        question: 'q', transitionId: 'tr-guest-1',
      })
    })
    const { result } = renderHook(() => useFeedingChallenge(alice))
    await act(async () => { await result.current.verdict('guest-match', true) })

    expect(result.current.error).toBe('only the host may judge')
    expect(bus.sent).toHaveLength(0)
  })

  it('ingests inbound transitions and ignores a verdict aimed at a host', async () => {
    const { result } = renderHook(() => useFeedingChallenge(alice))
    let id: string | null = null
    await act(async () => { id = await result.current.invite(bob.orbitId, 'q', 'secret') })

    act(() => {
      bus.inbound?.(bob.orbitId, {
        k: 'fc_verdict', id: 'wire-1', m: id!, t: 'tr-bad', r: 1, v: 'right',
      })
      bus.inbound?.(bob.orbitId, {
        k: 'fc_accept', id: 'wire-2', m: id!, t: 'tr-accept', r: 1,
      })
    })
    expect(result.current.matches[0].phase).toBe('awaiting_crop')
  })

  it('a replayed sealed transition is idempotent on the receiving replica', async () => {
    const { result } = renderHook(() => useFeedingChallenge(alice))
    await act(async () => { await result.current.invite(bob.orbitId, 'q', 'secret') })
    const wire = {
      k: 'fc_accept' as const, id: 'wire-2', m: result.current.matches[0].id, t: 'tr-accept', r: 1,
    }
    act(() => {
      bus.inbound?.(bob.orbitId, wire)
      bus.inbound?.(bob.orbitId, wire)
      bus.inbound?.(bob.orbitId, { ...wire, id: 'wire-3' }) // replay under a new envelope id
    })
    expect(result.current.matches[0].phase).toBe('awaiting_crop')
    const store = new FeedingChallengeStore(alice.orbitId)
    expect(store.log(result.current.matches[0].id).filter((e) => e.type === 'accept')).toHaveLength(1)
  })

  it('re-announces the last authored transition once with the same transitionId', async () => {
    const { result } = renderHook(() => useFeedingChallenge(alice))
    await act(async () => { await result.current.invite(bob.orbitId, 'q', 'secret') })
    const store = new FeedingChallengeStore(alice.orbitId)
    const original = store.log(store.matches()[0].id)[0].transitionId
    expect(bus.sent).toHaveLength(1)

    act(() => {
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
    })
    expect(bus.sent).toHaveLength(2)
    expect(decodeBody(bus.sent[1])).toMatchObject({ k: 'fc_invite', t: original, r: 1 })
  })

  it('a guest never re-announces a verdict even though it applied one locally', () => {
    const guestStore = new FeedingChallengeStore(alice.orbitId)
    act(() => {
      guestStore.createInvite({
        id: 'guest-match', peerId: bob.orbitId, role: 'guest',
        question: 'q', transitionId: 'tr-guest-1',
      })
      guestStore.acceptInvite('guest-match', 'tr-guest-2')
      guestStore.applyCrop('guest-match', { cropHash: hash, fullHash: hash, transitionId: 'tr-crop' })
      guestStore.applyAnswer('guest-match', { answer: 'guess', transitionId: 'tr-answer' })
      guestStore.applyVerdict('guest-match', { verdict: 'right', transitionId: 'tr-verdict' })
    })
    expect(guestStore.log('guest-match').slice(-1)[0].type).toBe('verdict')
    renderHook(() => useFeedingChallenge(alice))

    act(() => {
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
    })
    expect(bus.sent).toHaveLength(0)
  })

  it('re-announces a recent finished verdict so a lost final decision can land', async () => {
    finishMatch(new FeedingChallengeStore(alice.orbitId), 'done')
    renderHook(() => useFeedingChallenge(alice))

    await act(async () => {
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
    })
    expect(bus.sent).toHaveLength(1)
    expect(decodeBody(bus.sent[0])).toMatchObject({ k: 'fc_verdict', m: 'done', t: 'done-7' })
  })

  it('does not re-announce a finished match past the age window', () => {
    finishMatch(new FeedingChallengeStore(alice.orbitId, () => Date.now() - 20 * 60_000), 'old')
    renderHook(() => useFeedingChallenge(alice))

    act(() => {
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
    })
    expect(bus.sent).toHaveLength(0)
  })

  it('ignores a verdict from a peer other than the match peer', async () => {
    const guest = new FeedingChallengeStore(alice.orbitId)
    act(() => {
      guest.createInvite({
        id: 'guest-match', peerId: bob.orbitId, role: 'guest',
        question: 'q', transitionId: 'tr-guest-1',
      })
      guest.acceptInvite('guest-match', 'tr-guest-2')
      guest.applyCrop('guest-match', { cropHash: hash, fullHash: hash, transitionId: 'tr-crop' })
      guest.applyAnswer('guest-match', { answer: 'guess', transitionId: 'tr-answer' })
    })
    const before = guest.tally()
    const stranger = generateIdentity()
    const { result } = renderHook(() => useFeedingChallenge(alice))

    await act(async () => {
      bus.inbound?.(stranger.orbitId, {
        k: 'fc_verdict', id: 'evil', m: 'guest-match', t: 'tr-evil', r: 1, v: 'right',
      })
    })
    expect(new FeedingChallengeStore(alice.orbitId).tally()).toEqual(before)
    expect(result.current.matches[0].phase).toBe('awaiting_review')

    // The real peer's verdict still lands.
    await act(async () => {
      bus.inbound?.(bob.orbitId, {
        k: 'fc_verdict', id: 'good', m: 'guest-match', t: 'tr-good', r: 1, v: 'right',
      })
    })
    expect(new FeedingChallengeStore(alice.orbitId).tally()).toEqual({
      wins: before.wins + 1, losses: before.losses,
    })
  })

  it('retries a re-announce whose send failed', async () => {
    const { result } = renderHook(() => useFeedingChallenge(alice))
    await act(async () => { await result.current.invite(bob.orbitId, 'q', 'secret') })
    const store = new FeedingChallengeStore(alice.orbitId)
    const original = store.log(store.matches()[0].id)[0].transitionId
    expect(bus.sent).toHaveLength(1)

    bus.sendOk = false
    await act(async () => {
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
    })
    expect(bus.sent).toHaveLength(1)

    bus.sendOk = true
    await act(async () => {
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
      window.dispatchEvent(new CustomEvent(PEER_ONLINE_EVENT, { detail: { peerId: bob.orbitId } }))
    })
    expect(bus.sent).toHaveLength(2)
    expect(decodeBody(bus.sent[1])).toMatchObject({ k: 'fc_invite', t: original })
  })
})
