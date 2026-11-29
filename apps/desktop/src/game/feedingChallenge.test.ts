import { describe, expect, it } from 'vitest'
import {
  acceptInvite,
  advanceRound,
  applyAnswer,
  applyCrop,
  applyVerdict,
  createInvite,
  feedingKey,
  phaseOf,
  sanitizeMatch,
  scoreFor,
  type FeedingMatch,
} from './feedingChallenge'

/**
 * The feeding challenge is a local game between two DM peers. These tests pin
 * the three rules that must never drift: the hidden answer stays on the host,
 * a replayed sealed transition cannot score twice, and the best-of-three / two
 * attempts rules decide the round and the match. No currency is involved.
 */

const HASH = 'a'.repeat(64)
const LEGACY_HASH = 'b'.repeat(40)

function invite(overrides: Partial<Parameters<typeof createInvite>[0]> = {}): FeedingMatch {
  const match = createInvite({
    id: 'm-1',
    peerId: 'p-1',
    role: 'host',
    question: 'Who is in the picture?',
    answer: 'Nadia',
    transitionId: 't-invite',
    updatedAt: 1000,
    ...overrides,
  })
  if (!match) throw new Error('fixture invite rejected')
  return match
}

function crop(match: FeedingMatch, overrides: Partial<Parameters<typeof applyCrop>[1]> = {}): FeedingMatch {
  const next = applyCrop(match, {
    cropHash: HASH,
    fullHash: LEGACY_HASH,
    transitionId: 't-crop',
    updatedAt: 1001,
    ...overrides,
  })
  if (!next) throw new Error('fixture crop rejected')
  return next
}

function answer(match: FeedingMatch, text = 'Nadia', transitionId = 't-answer-1'): FeedingMatch {
  const next = applyAnswer(match, { answer: text, transitionId, updatedAt: 1002 })
  if (!next) throw new Error('fixture answer rejected')
  return next
}

function verdict(match: FeedingMatch, value: 'right' | 'wrong', transitionId = 't-verdict-1'): FeedingMatch {
  const next = applyVerdict(match, { verdict: value, transitionId, updatedAt: 1003 })
  if (!next) throw new Error('fixture verdict rejected')
  return next
}

describe('createInvite', () => {
  it('opens at round 1, attempt 0, phase invited, with no score', () => {
    const match = invite()
    expect(match).toMatchObject({
      id: 'm-1',
      peerId: 'p-1',
      role: 'host',
      round: 1,
      attempts: 0,
      phase: 'invited',
      wins: 0,
      losses: 0,
      question: 'Who is in the picture?',
      answer: 'Nadia',
      updatedAt: 1000,
    })
    expect(match.cropHash).toBeUndefined()
    expect(match.fullHash).toBeUndefined()
    expect(phaseOf(match)).toBe('invited')
  })

  it('never gives a guest the hidden answer', () => {
    const match = invite({ role: 'guest' })
    expect(match.answer).toBeUndefined()
    expect(Object.keys(match)).not.toContain('answer')
    const answered = answer(crop(match, { transitionId: 't-crop-guest' }))
    expect(answered.lastAnswer).toBe('Nadia')
    expect(answered.answer).toBeUndefined()
  })

  it('carries no currency field at all', () => {
    const keys = Object.keys(invite())
    expect(keys.some((k) => /^(pts|g\$|shards?|credits?|coins?|wallet|balance)$/i.test(k))).toBe(false)
  })

  it('rejects malformed ids, empty/overlong questions and missing transition ids', () => {
    expect(createInvite({ ...{ id: '', peerId: 'p-1', role: 'host', question: 'q', transitionId: 't' } })).toBeNull()
    expect(createInvite({ id: 'm-1', peerId: 'p/1', role: 'host', question: 'q', transitionId: 't' })).toBeNull()
    expect(createInvite({ id: 'm-1', peerId: 'p-1', role: 'host', question: '', transitionId: 't' })).toBeNull()
    expect(createInvite({ id: 'm-1', peerId: 'p-1', role: 'host', question: 'q'.repeat(501), transitionId: 't' })).toBeNull()
    expect(createInvite({ id: 'm-1', peerId: 'p-1', role: 'host', question: 'q', transitionId: '' })).toBeNull()
    expect(createInvite({ id: 'm-1', peerId: 'p-1', role: 'host', question: 'q', answer: 'a'.repeat(201), transitionId: 't' })).toBeNull()
  })

  it('is deterministic for the same transition key', () => {
    expect(invite()).toEqual(invite())
  })
})

describe('crop and phase flow', () => {
  it('only accepts content hashes, never URLs', () => {
    expect(applyCrop(invite(), { cropHash: 'https://x/y.png', fullHash: HASH, transitionId: 't' })).toBeNull()
    expect(applyCrop(invite(), { cropHash: 'c'.repeat(39), fullHash: HASH, transitionId: 't' })).toBeNull()
    const next = applyCrop(invite(), { cropHash: LEGACY_HASH, fullHash: HASH, transitionId: 't' })
    expect(next?.phase).toBe('awaiting_answer')
    expect(next?.cropHash).toBe(LEGACY_HASH)
    expect(next?.fullHash).toBe(HASH)
  })

  it('traverses invited -> awaiting_crop -> awaiting_answer', () => {
    const accepted = acceptInvite(invite(), 't-accept', 1001)
    expect(accepted?.phase).toBe('awaiting_crop')
    expect(crop(accepted as FeedingMatch).phase).toBe('awaiting_answer')
  })

  it('a replayed transition key returns the same state object', () => {
    const ready = crop(invite())
    const replay = applyCrop(ready, { cropHash: 'f'.repeat(64), fullHash: 'e'.repeat(64), transitionId: 't-crop' })
    expect(replay).toBe(ready)
    expect(replay?.cropHash).toBe(HASH)
  })

  it('feedingKey is the (match, round, attempt, transition) tuple', () => {
    expect(feedingKey('m-1', 2, 1, 't-x')).toBe('m-1|2|1|t-x')
  })
})

describe('answer and verdict', () => {
  it('scores the guest a win and the host a loss on approval', () => {
    const reviewed = answer(crop(invite()))
    expect(reviewed.phase).toBe('awaiting_review')
    expect(reviewed.attempts).toBe(1)
    const decided = verdict(reviewed, 'right')
    expect(decided.phase).toBe('revealed')
    expect(decided.lastVerdict).toBe('right')
    expect(scoreFor(decided, 'guest')).toEqual({ wins: 1, losses: 0 })
    expect(scoreFor(decided, 'host')).toEqual({ wins: 0, losses: 1 })
  })

  it('reject #1 shows the pixelated retry state, reject #2 loses the round', () => {
    const reviewed = answer(crop(invite()))
    const retry = verdict(reviewed, 'wrong', 't-wrong-1')
    expect(retry.phase).toBe('awaiting_answer')
    expect(retry.attempts).toBe(1)
    expect(retry.lastVerdict).toBe('wrong')
    expect(scoreFor(retry, 'guest')).toEqual({ wins: 0, losses: 0 })

    const second = answer(retry, 'Someone else', 't-answer-2')
    expect(second.attempts).toBe(2)
    const lost = verdict(second, 'wrong', 't-wrong-2')
    expect(lost.phase).toBe('round_over')
    expect(scoreFor(lost, 'guest')).toEqual({ wins: 0, losses: 1 })
    expect(scoreFor(lost, 'host')).toEqual({ wins: 1, losses: 0 })
    // No third attempt after two rejections.
    expect(applyAnswer(lost, { answer: 'late', transitionId: 't-late' })).toBeNull()
  })

  it('a replayed verdict never scores twice', () => {
    const reviewed = answer(crop(invite()))
    const decided = verdict(reviewed, 'right')
    const replay = applyVerdict(decided, { verdict: 'right', transitionId: 't-verdict-1' })
    expect(replay).toBe(decided)
    expect(scoreFor(replay as FeedingMatch, 'guest')).toEqual({ wins: 1, losses: 0 })
  })

  it('a delayed duplicate answer after a rejection cannot consume the retry', () => {
    const reviewed = answer(crop(invite()))
    const retry = verdict(reviewed, 'wrong', 't-wrong-1')
    // The mesh and the mailbox both deliver this transition. The first answer
    // was recorded at attempt 0; by the time the duplicate arrives `attempts`
    // is 1, so a key built from the POST-transition state would not recognise
    // it and a never-retyped answer would burn the second attempt.
    const replay = applyAnswer(retry, { answer: 'Nadia', transitionId: 't-answer-1', updatedAt: 1004 })
    expect(replay).toBe(retry)
    expect(replay?.attempts).toBe(1)
    expect(replay?.phase).toBe('awaiting_answer')
  })

  it('a replay after the phase moved on is a no-op in every reducer', () => {
    const accepted = acceptInvite(invite(), 't-accept', 1001) as FeedingMatch
    const reviewed = answer(crop(accepted, { transitionId: 't-crop' }))
    expect(acceptInvite(reviewed, 't-accept', 1005)).toBe(reviewed)
    expect(applyCrop(reviewed, {
      cropHash: 'f'.repeat(64), fullHash: 'e'.repeat(64), transitionId: 't-crop',
    })).toBe(reviewed)
  })

  it('validates the answer and the verdict input', () => {
    const ready = crop(invite())
    expect(applyAnswer(ready, { answer: '', transitionId: 't' })).toBeNull()
    expect(applyAnswer(ready, { answer: 'x'.repeat(201), transitionId: 't' })).toBeNull()
    expect(applyVerdict(ready, { verdict: 'maybe' as 'right', transitionId: 't' })).toBeNull()
    expect(applyVerdict(ready, { verdict: 'right', transitionId: '' })).toBeNull()
    expect(applyVerdict(ready, { verdict: 'right', transitionId: 't' })).toBeNull() // not awaiting review
  })
})

describe('rounds and the match', () => {
  it('advances to the next round, clearing the per-round answer', () => {
    const decided = verdict(answer(crop(invite())), 'right')
    const next = advanceRound(decided, 't-advance-1', 1004)
    // The fixture host lost round 1 (the guest was right), so host W/L is 0/1.
    expect(next).toMatchObject({ round: 2, attempts: 0, phase: 'awaiting_answer', wins: 0, losses: 1 })
    expect(next?.lastAnswer).toBeUndefined()
    expect(next?.lastVerdict).toBeUndefined()
    expect(next?.cropHash).toBe(HASH)
    expect(next?.fullHash).toBe(LEGACY_HASH)
  })

  it('finishes at the first to two round wins, even before round 3', () => {
    const first = verdict(answer(crop(invite())), 'right')
    const second = advanceRound(first, 't-a1')
    if (!second) throw new Error('advance failed')
    const won = verdict(answer(second, 'Nadia', 't-answer-r2'), 'right', 't-v2')
    expect(won.phase).toBe('finished')
    expect(scoreFor(won, 'guest')).toEqual({ wins: 2, losses: 0 })
    expect(advanceRound(won, 't-a2')).toBeNull()
  })

  it('finishes at two losses as well, and cannot exceed round 3', () => {
    let match = crop(invite())
    for (let round = 1; round <= 2; round += 1) {
      match = verdict(answer(match, 'x', `a${round}`), 'wrong', `w${round}a`)
      match = verdict(answer(match, 'y', `b${round}`), 'wrong', `w${round}b`)
      if (round < 2) match = advanceRound(match, `adv${round}`) as FeedingMatch
    }
    expect(match.phase).toBe('finished')
    expect(match.round).toBe(2)
    expect(scoreFor(match, 'guest')).toEqual({ wins: 0, losses: 2 })
  })
})

describe('durable record validation', () => {
  it('phaseOf rejects a phase outside the union', () => {
    expect(phaseOf({ ...invite(), phase: 'bogus' as FeedingMatch['phase'] })).toBeNull()
  })

  it('sanitizeMatch drops corrupt records and keeps legal ones', () => {
    const good = invite()
    expect(sanitizeMatch(JSON.parse(JSON.stringify(good)))).toEqual(good)
    expect(sanitizeMatch(null)).toBeNull()
    expect(sanitizeMatch({ ...good, round: 9 })).toBeNull()
    expect(sanitizeMatch({ ...good, attempts: -1 })).toBeNull()
    expect(sanitizeMatch({ ...good, phase: 'revealed' })).toBeNull() // no answer yet
    expect(sanitizeMatch({ ...good, updatedAt: 'yesterday' })).toBeNull()
    expect(sanitizeMatch({ ...good, answer: 'a'.repeat(300) })).toBeNull()
  })

  it('never invents an answer on a guest record', () => {
    const guest = invite({ role: 'guest' })
    expect(sanitizeMatch({ ...guest, answer: 'smuggled' })?.answer).toBeUndefined()
  })
})
