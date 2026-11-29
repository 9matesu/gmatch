/**
 * Feeding challenge — PURE game logic for a two-peer DM mini-game (Batch 6).
 *
 * The host sends a cropped picture, a question and a HIDDEN answer. The guest
 * answers; the host approves or rejects. Approve reveals the full picture,
 * reject #1 shows it pixelated and grants one retry, reject #2 loses the round.
 * Two attempts per round, best of three rounds. A round win credits one W to
 * the winner and one L to the loser — W/L tallies only. There is no currency:
 * no pts, no g$, no shards, and no bridge between the two economies (SPEC §2).
 *
 * Media is addressed by sha256 hex (64 chars, or the legacy 40-hex prefix),
 * never by URL. `answer` lives only on the host's replica: no wire payload in
 * this module carries it, and a guest record never stores one.
 *
 * Every reducer is idempotent by transitionId: the key is recorded in `seen`,
 * so a replayed sealed envelope returns the SAME state object and cannot score
 * twice. The id alone is the identity of a move — a rejection bumps `attempts`
 * before a delayed duplicate answer arrives, so a key built from the CURRENT
 * (round, attempt) would miss it. A different transitionId is a different
 * event and is still gated by the phase.
 */

import { isContentAddress } from '../utils/contentAddressedMedia'

export type FeedingRole = 'host' | 'guest'
export type FeedingPhase =
  | 'invited'
  | 'awaiting_crop'
  | 'awaiting_answer'
  | 'awaiting_review'
  | 'revealed'
  | 'round_over'
  | 'finished'
export type FeedingVerdict = 'right' | 'wrong'

/** W/L only — deliberately not a wallet. */
export interface FeedingScore {
  wins: number
  losses: number
}

export interface FeedingMatch {
  id: string
  peerId: string
  role: FeedingRole
  round: 1 | 2 | 3
  attempts: 0 | 1 | 2
  phase: FeedingPhase
  question: string
  /** Host replica ONLY. Never transmitted to the guest. */
  answer?: string
  cropHash?: string
  fullHash?: string
  lastAnswer?: string
  lastVerdict?: FeedingVerdict
  /** This replica's own W/L in this match; `scoreFor` swaps for the peer. */
  wins: number
  losses: number
  updatedAt: number
  /** Bounded set of applied transition keys (idempotency ledger). */
  seen: string[]
}

export interface CreateInviteInput {
  id: string
  peerId: string
  role: FeedingRole
  question: string
  /** Ignored for a guest — the answer never leaves the host. */
  answer?: string
  transitionId: string
  updatedAt?: number
}

export interface CropInput {
  cropHash: string
  fullHash: string
  transitionId: string
  updatedAt?: number
}

export interface AnswerInput {
  answer: string
  transitionId: string
  updatedAt?: number
}

export interface VerdictInput {
  verdict: FeedingVerdict
  transitionId: string
  updatedAt?: number
}

const MAX_ID = 120
const MAX_TRANSITION = 80
const MAX_QUESTION = 500
const MAX_ANSWER = 200
const MAX_SEEN = 24
const MAX_WINS = 2
const ID_RE = /^[A-Za-z0-9_.:-]+$/
const SEEN_RE = /^[A-Za-z0-9_.:|-]+$/
const PHASES: readonly FeedingPhase[] = [
  'invited', 'awaiting_crop', 'awaiting_answer', 'awaiting_review', 'revealed', 'round_over', 'finished',
]

export const FEEDING_LIMITS = {
  id: MAX_ID,
  transitionId: MAX_TRANSITION,
  question: MAX_QUESTION,
  answer: MAX_ANSWER,
  seen: MAX_SEEN,
  rounds: 3,
  attemptsPerRound: 2,
  winsToFinish: MAX_WINS,
} as const

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function validId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_ID && ID_RE.test(v)
}

function validTransition(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_TRANSITION && ID_RE.test(v)
}

/** A `feedingKey` contains `|` separators, unlike a bare id/transition id. */
function validSeenKey(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 2 * MAX_ID + MAX_TRANSITION + 8 && SEEN_RE.test(v)
}

function validText(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max
}

function validStamp(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
}

function stamp(v: unknown): number {
  return validStamp(v) ? v : Date.now()
}

function hash(v: unknown): string | null {
  return typeof v === 'string' && isContentAddress(v) ? v.toLowerCase() : null
}

function intIn(v: unknown, min: number, max: number): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
}

/** The idempotency tuple of one transition. */
export function feedingKey(matchId: string, round: number, attempt: number, transitionId: string): string {
  return `${matchId}|${round}|${attempt}|${transitionId}`
}

function markSeen(seen: readonly string[], key: string): string[] {
  return [...seen.filter((k) => k !== key), key].slice(-MAX_SEEN)
}

/**
 * Transition ids are unique per move, so the id alone identifies a replay even
 * after a rejection has changed `attempts` or a verdict has moved the phase.
 * Every reducer calls this BEFORE its phase check, with the key built from the
 * CURRENT state — only its last segment (the transition id) is stable.
 */
function replayOf(match: FeedingMatch, key: string): boolean {
  const transitionId = key.slice(key.lastIndexOf('|') + 1)
  return match.seen.some((k) => k.endsWith(`|${transitionId}`))
}

/** Compute the idempotency tuple recorded in `seen` when a move is applied. */
function keyFor(match: FeedingMatch, transitionId: string): string | null {
  if (!isRecord(match) || !validId(match.id) || !intIn(match.round, 1, 3)) return null
  if (!intIn(match.attempts, 0, 2) || !Array.isArray(match.seen)) return null
  if (!validTransition(transitionId)) return null
  return feedingKey(match.id, match.round, match.attempts, transitionId)
}

function next(match: FeedingMatch, key: string, updatedAt: unknown): FeedingMatch {
  return { ...match, updatedAt: stamp(updatedAt), seen: markSeen(match.seen, key) }
}

/** `null` means the stored phase is not one of the seven legal states. */
export function phaseOf(match: FeedingMatch): FeedingPhase | null {
  return isRecord(match) && PHASES.includes(match.phase as FeedingPhase)
    ? (match.phase as FeedingPhase)
    : null
}

function phaseIs(match: FeedingMatch, phases: readonly FeedingPhase[]): boolean {
  const phase = phaseOf(match)
  return !!phase && phases.includes(phase)
}

/** W/L for a given side of the match. A replica always knows both sides. */
export function scoreFor(match: FeedingMatch, role: FeedingRole): FeedingScore {
  if (!isRecord(match)) return { wins: 0, losses: 0 }
  const own = role === match.role
  const wins = intIn(match.wins, 0, MAX_WINS) ? match.wins : 0
  const losses = intIn(match.losses, 0, MAX_WINS) ? match.losses : 0
  return own ? { wins, losses } : { wins: losses, losses: wins }
}

/**
 * Validate a durable record at the trust boundary. Nothing is fabricated: an
 * answer on a guest record is dropped, a corrupt round/phase/stamp rejects the
 * row, and a phase that needs media or a verdict without them is rejected.
 */
export function sanitizeMatch(raw: unknown): FeedingMatch | null {
  if (!isRecord(raw)) return null
  if (!validId(raw.id) || !validId(raw.peerId)) return null
  if (raw.role !== 'host' && raw.role !== 'guest') return null
  if (!validText(raw.question, MAX_QUESTION)) return null
  if (!intIn(raw.round, 1, 3) || !intIn(raw.attempts, 0, 2)) return null
  if (!intIn(raw.wins, 0, MAX_WINS) || !intIn(raw.losses, 0, MAX_WINS)) return null
  if (!validStamp(raw.updatedAt)) return null
  if (!PHASES.includes(raw.phase as FeedingPhase)) return null
  if (!Array.isArray(raw.seen) || raw.seen.some((k) => !validSeenKey(k))) return null

  const role = raw.role as FeedingRole
  if (raw.answer !== undefined && !validText(raw.answer, MAX_ANSWER)) return null
  const answer = role === 'host' && validText(raw.answer, MAX_ANSWER) ? raw.answer : undefined
  const cropHash = hash(raw.cropHash)
  const fullHash = hash(raw.fullHash)
  const lastAnswer = validText(raw.lastAnswer, MAX_ANSWER) ? raw.lastAnswer : undefined
  const lastVerdict = raw.lastVerdict === 'right' || raw.lastVerdict === 'wrong' ? raw.lastVerdict : undefined
  const seen = raw.seen.slice(-MAX_SEEN) as string[]
  const phase = raw.phase as FeedingPhase
  const wins = raw.wins as number
  const losses = raw.losses as number
  const attempts = raw.attempts as number

  if (phase === 'invited' || phase === 'awaiting_crop') {
    if (cropHash || fullHash || lastAnswer || lastVerdict) return null
  }
  if (phase === 'awaiting_answer' && (!cropHash || !fullHash)) return null
  if (phase === 'awaiting_review' && (!lastAnswer || attempts === 0)) return null
  if (phase === 'revealed' && lastVerdict !== 'right') return null
  if (phase === 'round_over' && !(lastVerdict === 'wrong' && attempts === 2)) return null
  if (phase === 'finished' && !(wins === MAX_WINS || losses === MAX_WINS || raw.round === 3)) return null

  const out: FeedingMatch = {
    id: raw.id,
    peerId: raw.peerId,
    role,
    round: raw.round as 1 | 2 | 3,
    attempts: attempts as 0 | 1 | 2,
    phase,
    question: raw.question,
    wins,
    losses,
    updatedAt: raw.updatedAt,
    seen,
  }
  if (answer !== undefined) out.answer = answer
  if (cropHash) out.cropHash = cropHash
  if (fullHash) out.fullHash = fullHash
  if (lastAnswer) out.lastAnswer = lastAnswer
  if (lastVerdict) out.lastVerdict = lastVerdict
  return out
}

/** Host opens the match; a guest replica is built from the same invite id. */
export function createInvite(input: CreateInviteInput): FeedingMatch | null {
  if (!isRecord(input)) return null
  if (!validId(input.id) || !validId(input.peerId)) return null
  if (input.role !== 'host' && input.role !== 'guest') return null
  if (!validText(input.question, MAX_QUESTION) || !validTransition(input.transitionId)) return null
  if (input.answer !== undefined && !validText(input.answer, MAX_ANSWER)) return null
  const key = feedingKey(input.id, 1, 0, input.transitionId)
  const match: FeedingMatch = {
    id: input.id,
    peerId: input.peerId,
    role: input.role,
    round: 1,
    attempts: 0,
    phase: 'invited',
    question: input.question,
    wins: 0,
    losses: 0,
    updatedAt: stamp(input.updatedAt),
    seen: [key],
  }
  if (input.role === 'host' && input.answer !== undefined) match.answer = input.answer
  return match
}

/** Guest acceptance. Optional: `applyCrop` also works straight from `invited`. */
export function acceptInvite(
  match: FeedingMatch,
  transitionId: string,
  updatedAt?: number,
): FeedingMatch | null {
  const key = keyFor(match, transitionId)
  if (!key) return null
  if (replayOf(match, key)) return match
  if (!phaseIs(match, ['invited'])) return null
  return next({ ...match, phase: 'awaiting_crop' }, key, updatedAt)
}

/** Host uploads the crop (and names the full bytes); guest records the same hashes. */
export function applyCrop(match: FeedingMatch, input: CropInput): FeedingMatch | null {
  if (!isRecord(input)) return null
  const key = keyFor(match, input.transitionId)
  if (!key) return null
  if (replayOf(match, key)) return match
  if (!phaseIs(match, ['invited', 'awaiting_crop'])) return null
  const crop = hash(input.cropHash)
  const full = hash(input.fullHash)
  if (!crop || !full || match.cropHash) return null
  return next({ ...match, cropHash: crop, fullHash: full, phase: 'awaiting_answer' }, key, input.updatedAt)
}

/** Guest types an answer at most twice per round. */
export function applyAnswer(match: FeedingMatch, input: AnswerInput): FeedingMatch | null {
  if (!isRecord(input)) return null
  const key = keyFor(match, input.transitionId)
  if (!key) return null
  if (replayOf(match, key)) return match
  if (!phaseIs(match, ['awaiting_answer']) || !validText(input.answer, MAX_ANSWER)) return null
  if (match.attempts >= 2) return null
  const attempts = (match.attempts + 1) as 1 | 2
  return next(
    { ...match, attempts, phase: 'awaiting_review', lastAnswer: input.answer, lastVerdict: undefined },
    key,
    input.updatedAt,
  )
}

/** Host approves or rejects. Both replicas apply the same transition. */
export function applyVerdict(match: FeedingMatch, input: VerdictInput): FeedingMatch | null {
  if (!isRecord(input)) return null
  const key = keyFor(match, input.transitionId)
  if (!key) return null
  if (replayOf(match, key)) return match
  if (!phaseIs(match, ['awaiting_review'])) return null
  if (input.verdict !== 'right' && input.verdict !== 'wrong') return null
  if (!match.lastAnswer || match.attempts === 0) return null

  const guestWon = input.verdict === 'right'
  // A first rejection is a RETRY, not a round loss. Only an approval or a
  // second rejection decides the round and credits W/L.
  const decided = guestWon || match.attempts === 2
  let wins = match.wins
  let losses = match.losses
  if (decided) {
    const localWon = match.role === 'guest' ? guestWon : !guestWon
    wins += localWon ? 1 : 0
    losses += localWon ? 0 : 1
  }
  if (wins > MAX_WINS || losses > MAX_WINS) return null
  const phase: FeedingPhase = !decided
    ? 'awaiting_answer'
    : wins === MAX_WINS || losses === MAX_WINS
      ? 'finished'
      : guestWon
        ? 'revealed'
        : 'round_over'
  return next({ ...match, wins, losses, phase, lastVerdict: input.verdict }, key, input.updatedAt)
}

/** Move to the next round after a reveal or a lost round. */
export function advanceRound(match: FeedingMatch, transitionId: string, updatedAt?: number): FeedingMatch | null {
  const key = keyFor(match, transitionId)
  if (!key) return null
  if (replayOf(match, key)) return match
  if (!phaseIs(match, ['revealed', 'round_over'])) return null
  const decided = match.wins === MAX_WINS || match.losses === MAX_WINS || match.round === 3
  const state: FeedingMatch = decided
    ? { ...match, phase: 'finished' }
    : {
        ...match,
        round: (match.round + 1) as 2 | 3,
        attempts: 0,
        phase: 'awaiting_answer',
        lastAnswer: undefined,
        lastVerdict: undefined,
      }
  return next(state, key, updatedAt)
}
