"use client";

/**
 * Durable, identity-scoped state for the feeding challenge.
 *
 * ONE secure-KV record — the whitelisted `gmatch_feeding_v1` base key — holds
 * an object keyed by identity, with each identity's matches, APPEND-ONLY
 * transition log and W/L tally. The base key is loaded from the KV on every
 * boot; scoped `<base>:<part>:<identity16>` keys were only read when a
 * plaintext localStorage mirror existed, which secure writes never recreate.
 * W/L points are a local profile record only — never pts, g$ or shards (SPEC §2).
 *
 * Every sealed transition is committed once: the log key is
 * `(matchId, round, attempt, transitionId)`, so a replayed envelope cannot
 * move the round twice or score twice. A peer that drops keeps its exact state
 * on disk; nothing is ever forfeited for being offline.
 */

import {
  acceptInvite,
  advanceRound,
  applyAnswer,
  applyCrop,
  applyVerdict,
  createInvite,
  feedingKey,
  sanitizeMatch,
  scoreFor,
  type AnswerInput,
  type CreateInviteInput,
  type CropInput,
  type FeedingMatch,
  type FeedingScore,
  type VerdictInput,
} from '../game/feedingChallenge'
import { getSecureItem, setSecureItem } from './secure-storage'

const BASE = 'gmatch_feeding_v1'
/** Finished matches older than this are pruned; unfinished ones never are. */
export const FEEDING_PRUNE_MS = 30 * 24 * 60 * 60 * 1000
export const FEEDING_CHALLENGE_CHANGED_EVENT = 'gmatch:feeding-challenge-changed'

export type FeedingTransitionType = 'invite' | 'accept' | 'crop' | 'answer' | 'verdict' | 'advance'

export interface FeedingLogEntry {
  /** `(matchId, round, attempt, transitionId)` — the idempotency key. */
  key: string
  matchId: string
  round: number
  attempt: number
  transitionId: string
  type: FeedingTransitionType
  at: number
}

export interface FeedingChallengeSnapshot {
  matches: FeedingMatch[]
  tally: FeedingScore
}

/** One sealed transition, dispatched by wire kind. */
export type FeedingTransitionInput =
  | { type: 'invite'; input: CreateInviteInput }
  | { type: 'accept'; matchId: string; transitionId: string }
  | { type: 'crop'; matchId: string; input: CropInput }
  | { type: 'answer'; matchId: string; input: AnswerInput }
  | { type: 'verdict'; matchId: string; input: VerdictInput }
  | { type: 'advance'; matchId: string; transitionId: string }

const listeners = new Set<() => void>()

/** UI projections subscribe once; every real commit notifies them. */
export function subscribeFeedingChallenge(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function notify(): void {
  for (const listener of listeners) {
    try { listener() } catch { /* a UI subscriber must not fail a commit */ }
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(FEEDING_CHALLENGE_CHANGED_EVENT))
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = getSecureItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    setSecureItem(key, JSON.stringify(value))
  } catch {
    /* quota: RAM state stays correct for the session */
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function validPart(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(v)
}

/** A `feedingKey` contains `|`, unlike a bare id or transition id. */
function validKey(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_.:|-]{1,360}$/.test(v)
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0
}

interface FeedingScope {
  matches: Record<string, FeedingMatch>
  logs: Record<string, FeedingLogEntry[]>
  tally: FeedingScore
}

function hasData(scope: FeedingScope): boolean {
  return Object.keys(scope.matches).length > 0 || Object.keys(scope.logs).length > 0
    || scope.tally.wins > 0 || scope.tally.losses > 0
}

/** Narrow one identity's durable record; corrupt fields are dropped, never guessed. */
function parseScope(raw: unknown): FeedingScope {
  const matches: Record<string, FeedingMatch> = {}
  const rawMatches = isRecord(raw) ? raw.matches : null
  if (isRecord(rawMatches)) {
    for (const [id, value] of Object.entries(rawMatches)) {
      const match = sanitizeMatch(value)
      if (match && match.id === id) matches[id] = match
    }
  }
  const logs: Record<string, FeedingLogEntry[]> = {}
  const rawLogs = isRecord(raw) ? raw.logs : null
  if (isRecord(rawLogs)) {
    for (const [matchId, value] of Object.entries(rawLogs)) {
      if (!Array.isArray(value)) continue
      const entries: FeedingLogEntry[] = []
      for (const entry of value) {
        if (!isRecord(entry) || !validKey(entry.key) || !validPart(entry.transitionId)) continue
        if (!validPart(entry.matchId) || entry.matchId !== matchId) continue
        if (typeof entry.round !== 'number' || typeof entry.attempt !== 'number') continue
        if (typeof entry.at !== 'number' || entry.at <= 0) continue
        if (!['invite', 'accept', 'crop', 'answer', 'verdict', 'advance'].includes(String(entry.type))) continue
        entries.push({
          key: entry.key,
          matchId,
          round: entry.round,
          attempt: entry.attempt,
          transitionId: entry.transitionId,
          type: entry.type as FeedingTransitionType,
          at: entry.at,
        })
      }
      if (entries.length) logs[matchId] = entries
    }
  }
  const rawTally = isRecord(raw) ? raw.tally : null
  const score = isRecord(rawTally)
    ? { wins: count(rawTally.wins), losses: count(rawTally.losses) }
    : { wins: 0, losses: 0 }
  return { matches, logs, tally: score }
}

export class FeedingChallengeStore {
  private readonly scope: string | null
  private matchesById: Record<string, FeedingMatch> = {}
  private logs: Record<string, FeedingLogEntry[]> = {}
  private score: FeedingScore = { wins: 0, losses: 0 }

  constructor(
    readonly orbitId: string | null | undefined,
    private readonly now: () => number = Date.now,
  ) {
    // Same truncation as mail-dm's `scopedKey`: an identity is 64 hex chars,
    // so 16 is a 64-bit scope with no practical collision risk.
    this.scope = orbitId ? orbitId.slice(0, 16) : null
    this.load()
  }

  private load(): void {
    if (!this.scope) return
    const all = readJson<unknown>(BASE, {})
    const base = isRecord(all) ? all : {}
    let state = parseScope(base[this.scope])
    if (!hasData(state)) {
      // Legacy three-key layout: fold it into the base object once. The old
      // keys stay put — if the base write fails, the next boot can retry.
      const legacy = parseScope({
        matches: readJson<unknown>(`${BASE}:matches:${this.scope}`, {}),
        logs: readJson<unknown>(`${BASE}:log:${this.scope}`, {}),
        tally: readJson<unknown>(`${BASE}:tally:${this.scope}`, {}),
      })
      if (hasData(legacy)) {
        state = legacy
        writeJson(BASE, { ...base, [this.scope]: state })
      }
    }
    this.matchesById = state.matches
    this.logs = state.logs
    this.score = state.tally
    this.prune()
  }

  private persist(): void {
    if (!this.scope) return
    const all = readJson<unknown>(BASE, {})
    writeJson(BASE, {
      ...(isRecord(all) ? all : {}),
      [this.scope]: { matches: this.matchesById, logs: this.logs, tally: this.score },
    })
  }

  private hasKey(matchId: string, key: string): boolean {
    return (this.logs[matchId] ?? []).some((entry) => entry.key === key)
  }

  private commit(
    before: FeedingMatch | null,
    after: FeedingMatch,
    entry: FeedingLogEntry,
  ): FeedingMatch {
    this.matchesById[after.id] = after
    this.logs[after.id] = [...(this.logs[after.id] ?? []), entry]
    if (before) {
      const was = scoreFor(before, before.role)
      const now = scoreFor(after, after.role)
      this.score = {
        wins: Math.max(0, this.score.wins + now.wins - was.wins),
        losses: Math.max(0, this.score.losses + now.losses - was.losses),
      }
    }
    this.persist()
    notify()
    return after
  }

  /** Newest first — the UI needs the current match, not the whole archive. */
  matches(): FeedingMatch[] {
    return Object.values(this.matchesById).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  match(id: string): FeedingMatch | null {
    return this.matchesById[id] ?? null
  }

  /** The one live match with a peer, if any. */
  currentForPeer(peerId: string): FeedingMatch | null {
    return this.matches().find((m) => m.peerId === peerId) ?? null
  }

  tally(): FeedingScore {
    return { ...this.score }
  }

  /** Append-only history of one match, in commit order. */
  log(matchId: string): FeedingLogEntry[] {
    return [...(this.logs[matchId] ?? [])]
  }

  createInvite(input: CreateInviteInput): FeedingMatch | null {
    if (!isRecord(input) || !validPart(input.transitionId)) return null
    const key = validPart(input.id)
      ? feedingKey(input.id, 1, 0, input.transitionId)
      : '__invalid__'
    if (validPart(input.id) && this.matchesById[input.id]) return this.matchesById[input.id]
    if (this.hasKey(String(input.id ?? ''), key)) return null
    const match = createInvite({ ...input, updatedAt: input.updatedAt ?? this.now() })
    if (!match) return null
    return this.commit(null, match, {
      key,
      matchId: match.id,
      round: 1,
      attempt: 0,
      transitionId: input.transitionId,
      type: 'invite',
      at: match.updatedAt,
    })
  }

  acceptInvite(matchId: string, transitionId: string): FeedingMatch | null {
    return this.simple(matchId, transitionId, 'accept', (m, id, at) => acceptInvite(m, id, at))
  }

  applyCrop(matchId: string, input: CropInput): FeedingMatch | null {
    if (!isRecord(input) || !validPart(input.transitionId)) return null
    return this.simple(matchId, input.transitionId, 'crop', (m, _id, at) =>
      applyCrop(m, { ...input, updatedAt: input.updatedAt ?? at }),
    )
  }

  applyAnswer(matchId: string, input: AnswerInput): FeedingMatch | null {
    if (!isRecord(input) || !validPart(input.transitionId)) return null
    return this.simple(matchId, input.transitionId, 'answer', (m, _id, at) =>
      applyAnswer(m, { ...input, updatedAt: input.updatedAt ?? at }),
    )
  }

  applyVerdict(matchId: string, input: VerdictInput): FeedingMatch | null {
    if (!isRecord(input) || !validPart(input.transitionId)) return null
    return this.simple(matchId, input.transitionId, 'verdict', (m, _id, at) =>
      applyVerdict(m, { ...input, updatedAt: input.updatedAt ?? at }),
    )
  }

  advanceRound(matchId: string, transitionId: string): FeedingMatch | null {
    return this.simple(matchId, transitionId, 'advance', (m, id, at) => advanceRound(m, id, at))
  }

  /** The single inbound path for a sealed feeding transition. */
  ingest(transition: FeedingTransitionInput): FeedingMatch | null {
    if (!isRecord(transition)) return null
    switch (transition.type) {
      case 'invite':
        return this.createInvite(transition.input)
      case 'accept':
        return validPart(transition.matchId) && validPart(transition.transitionId)
          ? this.acceptInvite(transition.matchId, transition.transitionId)
          : null
      case 'crop':
        return validPart(transition.matchId) ? this.applyCrop(transition.matchId, transition.input) : null
      case 'answer':
        return validPart(transition.matchId) ? this.applyAnswer(transition.matchId, transition.input) : null
      case 'verdict':
        return validPart(transition.matchId) ? this.applyVerdict(transition.matchId, transition.input) : null
      case 'advance':
        return validPart(transition.matchId) && validPart(transition.transitionId)
          ? this.advanceRound(transition.matchId, transition.transitionId)
          : null
      default:
        return null
    }
  }

  private simple(
    matchId: string,
    transitionId: string,
    type: FeedingTransitionType,
    reduce: (match: FeedingMatch, id: string, at: number) => FeedingMatch | null,
  ): FeedingMatch | null {
    if (!validPart(matchId) || !validPart(transitionId)) return null
    const before = this.matchesById[matchId]
    if (!before) return null
    const key = feedingKey(matchId, before.round, before.attempts, transitionId)
    if (this.hasKey(matchId, key)) return before
    const at = this.now()
    const after = reduce(before, transitionId, at)
    if (!after || after === before) return before
    return this.commit(before, after, {
      key,
      matchId,
      round: before.round,
      attempt: before.attempts,
      transitionId,
      type,
      at: after.updatedAt,
    })
  }

  /**
   * Drop only finished matches past the retention window. Unfinished matches
   * are never forfeited — a peer that has been offline for a month still
   * resumes its exact round. The global W/L tally is never pruned.
   */
  prune(now: number = this.now()): void {
    let removed = false
    for (const [id, match] of Object.entries(this.matchesById)) {
      if (match.phase !== 'finished' || !Number.isFinite(now)) continue
      if (match.updatedAt < now - FEEDING_PRUNE_MS) {
        delete this.matchesById[id]
        delete this.logs[id]
        removed = true
      }
    }
    if (removed) this.persist() // silent: boot pruning is not a user-visible change
  }
}

/** Boot/read-side snapshot for a UI, without holding a store instance. */
export function loadFeedingChallenge(
  orbitId: string | null | undefined,
  now?: number,
): FeedingChallengeSnapshot {
  const store = new FeedingChallengeStore(orbitId, () => now ?? Date.now())
  return { matches: store.matches(), tally: store.tally() }
}
