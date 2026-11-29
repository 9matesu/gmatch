import { useCallback, useEffect, useRef, useState } from 'react'
import type { OrbitIdentity } from '@orbit/crypto'
import type { FeedingMatch, FeedingRole, FeedingScore } from '../game/feedingChallenge'
import {
  FeedingChallengeStore,
  loadFeedingChallenge,
  subscribeFeedingChallenge,
  type FeedingLogEntry,
  type FeedingTransitionInput,
  type FeedingTransitionType,
} from '../utils/feedingChallengeStore'
import { encodeFeedingBody, type FeedingDmBody } from '../utils/mail-dm'
import { PEER_ONLINE_EVENT } from '../utils/p2pSwarm'
import { sendFeedingBody, subscribeFeedingInbound } from '../utils/feedingChallengeTransport'

/** Bounds one reconnect wave: a roster of 50 must not re-send 50 matches. */
const REANNOUNCE_LIMIT = 12
const REANNOUNCE_SEEN_LIMIT = 200
/** A finished match still needs its deciding verdict re-announced — but an
 *  archived match must not be revived by an old roster wave. */
const REANNOUNCE_MAX_AGE_MS = 10 * 60_000

type BodyBase = Pick<FeedingDmBody, 'id' | 'm' | 't' | 'r'>

let sequence = 0
function newId(prefix: string): string {
  sequence += 1
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`
}

/** Each side only ever re-announces ITS OWN transitions. In particular a guest
 *  must not replay a verdict — even though both replicas apply one locally. */
function authoredBy(role: FeedingRole, type: FeedingTransitionType): boolean {
  return role === 'host'
    ? type === 'invite' || type === 'crop' || type === 'verdict' || type === 'advance'
    : type === 'accept' || type === 'answer'
}

/** Rebuild the exact wire transition from durable state (never re-derive ids). */
function bodyFor(match: FeedingMatch, entry: FeedingLogEntry): FeedingDmBody | null {
  const base: BodyBase = { id: newId('fc'), m: match.id, t: entry.transitionId, r: entry.round }
  switch (entry.type) {
    case 'invite': return { k: 'fc_invite', ...base, q: match.question }
    case 'accept': return { k: 'fc_accept', ...base }
    case 'crop': return match.cropHash && match.fullHash
      ? { k: 'fc_crop', ...base, c: match.cropHash, f: match.fullHash }
      : null
    case 'answer': return match.lastAnswer ? { k: 'fc_answer', ...base, a: match.lastAnswer } : null
    case 'verdict': return match.lastVerdict ? { k: 'fc_verdict', ...base, v: match.lastVerdict } : null
    case 'advance': return { k: 'fc_advance', ...base }
  }
}

/** One inbound wire transition -> the store's single write funnel. */
function transitionFor(peerId: string, body: FeedingDmBody): FeedingTransitionInput | null {
  switch (body.k) {
    case 'fc_invite':
      return { type: 'invite', input: {
        id: body.m, peerId, role: 'guest', question: body.q, transitionId: body.t,
      } }
    case 'fc_accept': return { type: 'accept', matchId: body.m, transitionId: body.t }
    case 'fc_crop': return { type: 'crop', matchId: body.m, input: {
      cropHash: body.c, fullHash: body.f, transitionId: body.t,
    } }
    case 'fc_answer': return { type: 'answer', matchId: body.m, input: {
      answer: body.a, transitionId: body.t,
    } }
    case 'fc_verdict': return { type: 'verdict', matchId: body.m, input: {
      verdict: body.v, transitionId: body.t,
    } }
    case 'fc_advance': return { type: 'advance', matchId: body.m, transitionId: body.t }
  }
}

export interface FeedingChallengeApi {
  matches: FeedingMatch[]
  tally: FeedingScore
  busy: boolean
  error: string | null
  invite(peerId: string, question: string, answer: string): Promise<string | null>
  accept(matchId: string): Promise<void>
  crop(matchId: string, cropHash: string, fullHash: string): Promise<void>
  answer(matchId: string, text: string): Promise<void>
  verdict(matchId: string, ok: boolean): Promise<void>
  advance(matchId: string): Promise<void>
}

/**
 * UI contract for the two-peer feeding challenge. The store is the authority:
 * every move is committed locally BEFORE the sealed send, so a dropped peer
 * never loses a round. The sealed body carries the same transitionId, making
 * a replay idempotent on both replicas.
 */
export function useFeedingChallenge(identity: OrbitIdentity | null): FeedingChallengeApi {
  const storeRef = useRef<FeedingChallengeStore | null>(null)
  const busyCount = useRef(0)
  const reannounced = useRef(new Set<string>())
  const reannouncing = useRef(new Set<string>())
  const [snapshot, setSnapshot] = useState(() => loadFeedingChallenge(identity?.orbitId))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const store = new FeedingChallengeStore(identity?.orbitId)
    storeRef.current = store
    const refresh = () => setSnapshot({ matches: store.matches(), tally: store.tally() })
    refresh()
    return subscribeFeedingChallenge(refresh)
  }, [identity])

  useEffect(() => subscribeFeedingInbound((peerId, body) => {
    const store = storeRef.current
    if (!store) return
    const match = store.match(body.m)
    // Only the peer this match is with may advance it. An invite creates the
    // match, so its sender IS the peer; every other kind must already have one.
    if (body.k !== 'fc_invite' && match?.peerId !== peerId) return
    // The guest cannot judge its own answer: only the HOST sends a verdict.
    if (body.k === 'fc_verdict' && match?.role !== 'guest') return
    const transition = transitionFor(peerId, body)
    if (transition) store.ingest(transition)
  }), [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onPeerOnline = (event: Event) => {
      const store = storeRef.current
      if (!store) return
      const peerId = (event as CustomEvent<{ peerId?: string }>).detail?.peerId
      const now = Date.now()
      for (const match of store.matches()
        .filter((m) => (!peerId || m.peerId === peerId) && now - m.updatedAt < REANNOUNCE_MAX_AGE_MS)
        .slice(0, REANNOUNCE_LIMIT)) {
        const last = store.log(match.id).slice(-1)[0]
        if (!last || !authoredBy(match.role, last.type)) continue
        if (reannounced.current.has(last.transitionId) || reannouncing.current.has(last.transitionId)) continue
        const body = bodyFor(match, last)
        if (!body) continue
        // A burst of peer-online events must send once, but only a successful
        // send retires the transition: a failed one stays retryable.
        const transitionId = last.transitionId
        reannouncing.current.add(transitionId)
        void (async () => {
          try {
            if (await sendFeedingBody(match.peerId, encodeFeedingBody(body))) {
              reannounced.current.add(transitionId)
              if (reannounced.current.size > REANNOUNCE_SEEN_LIMIT) reannounced.current.clear()
            }
          } catch { /* no ack: leave it unmarked for the next wave */ }
          finally { reannouncing.current.delete(transitionId) }
        })()
      }
    }
    window.addEventListener(PEER_ONLINE_EVENT, onPeerOnline)
    return () => window.removeEventListener(PEER_ONLINE_EVENT, onPeerOnline)
  }, [])

  const run = useCallback(async (action: () => Promise<void>) => {
    setError(null)
    busyCount.current += 1
    setBusy(true)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Feeding challenge failed')
    } finally {
      busyCount.current -= 1
      setBusy(busyCount.current > 0)
    }
  }, [])

  /** Durable commit, then the SAME sealed lane every DM uses. */
  const commitAndSend = useCallback(async (
    peerId: string,
    matchId: string,
    round: number,
    transitionId: string,
    transition: FeedingTransitionInput,
    makeBody: (base: BodyBase) => FeedingDmBody,
  ) => {
    const store = storeRef.current
    if (!store) { setError('not ready'); return }
    if (!store.ingest(transition)) { setError('move rejected'); return }
    const body = makeBody({ id: newId('fc'), m: matchId, t: transitionId, r: round })
    if (!await sendFeedingBody(peerId, encodeFeedingBody(body))) setError('peer unreachable')
  }, [])

  const invite = useCallback(async (peerId: string, question: string, answer: string): Promise<string | null> => {
    const id = newId('fc-match')
    const transitionId = newId('fc-t')
    let committed: string | null = null
    await run(async () => {
      const store = storeRef.current
      if (!store) { setError('not ready'); return }
      // The hidden answer stays on THIS replica. The wire body carries only
      // the question; `a` on fc_answer is the guest's typed answer.
      if (!store.createInvite({
        id, peerId, role: 'host', question,
        answer: answer.trim() ? answer : undefined, transitionId,
      })) {
        setError('invalid invite')
        return
      }
      committed = id
      if (!await sendFeedingBody(peerId, encodeFeedingBody({
        k: 'fc_invite', id: newId('fc'), m: id, t: transitionId, r: 1, q: question,
      }))) setError('peer unreachable')
    })
    return committed
  }, [run])

  const accept = useCallback(async (matchId: string): Promise<void> => {
    await run(async () => {
      const match = storeRef.current?.match(matchId)
      if (!match) { setError('no such match'); return }
      const transitionId = newId('fc-t')
      await commitAndSend(match.peerId, matchId, match.round, transitionId,
        { type: 'accept', matchId, transitionId }, (base) => ({ k: 'fc_accept', ...base }))
    })
  }, [run, commitAndSend])

  const crop = useCallback(async (matchId: string, cropHash: string, fullHash: string): Promise<void> => {
    await run(async () => {
      const match = storeRef.current?.match(matchId)
      if (!match) { setError('no such match'); return }
      const transitionId = newId('fc-t')
      await commitAndSend(match.peerId, matchId, match.round, transitionId,
        { type: 'crop', matchId, input: { cropHash, fullHash, transitionId } },
        (base) => ({ k: 'fc_crop', ...base, c: cropHash, f: fullHash }))
    })
  }, [run, commitAndSend])

  const answer = useCallback(async (matchId: string, text: string): Promise<void> => {
    await run(async () => {
      const match = storeRef.current?.match(matchId)
      if (!match) { setError('no such match'); return }
      const transitionId = newId('fc-t')
      await commitAndSend(match.peerId, matchId, match.round, transitionId,
        { type: 'answer', matchId, input: { answer: text, transitionId } },
        (base) => ({ k: 'fc_answer', ...base, a: text }))
    })
  }, [run, commitAndSend])

  const verdict = useCallback(async (matchId: string, ok: boolean): Promise<void> => {
    await run(async () => {
      const match = storeRef.current?.match(matchId)
      if (!match) { setError('no such match'); return }
      if (match.role !== 'host') { setError('only the host may judge'); return }
      const transitionId = newId('fc-t')
      await commitAndSend(match.peerId, matchId, match.round, transitionId,
        { type: 'verdict', matchId, input: { verdict: ok ? 'right' : 'wrong', transitionId } },
        (base) => ({ k: 'fc_verdict', ...base, v: ok ? 'right' : 'wrong' }))
    })
  }, [run, commitAndSend])

  const advance = useCallback(async (matchId: string): Promise<void> => {
    await run(async () => {
      const match = storeRef.current?.match(matchId)
      if (!match) { setError('no such match'); return }
      const round = match.round // transition belongs to the round being left
      const transitionId = newId('fc-t')
      await commitAndSend(match.peerId, matchId, round, transitionId,
        { type: 'advance', matchId, transitionId }, (base) => ({ k: 'fc_advance', ...base }))
    })
  }, [run, commitAndSend])

  return {
    matches: snapshot.matches,
    tally: snapshot.tally,
    busy,
    error,
    invite,
    accept,
    crop,
    answer,
    verdict,
    advance,
  }
}
