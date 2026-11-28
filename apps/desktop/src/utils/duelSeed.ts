/**
 * Commit / reveal winner for a chat wager. Offline, deterministic and local:
 * both sides send the SAME sealed DM lane, so no node or hosted service ever
 * holds a seed. A commitment binds (matchId, seed); the reveal is checked
 * against it before a winner is named.
 *
 * Role rule: a match id carries both orbit ids in canonical order, so each side
 * derives the same (challenger, responder) seed order. `winner(seedA, seedB,
 * matchId)` returns 'A' (challenger) or 'B' (responder); it is NOT a function of
 * who called it. No bytes, cards or currency change here — the UI says so.
 */
import { sha256Hex } from '@orbit/protocol'

const PREFIX = 'gmatch-duel-v1'
const SEED_RE = /^[0-9a-f]{32}$/
const HASH_RE = /^[0-9a-f]{64}$/
export const MATCH_ID_RE = /^[a-z0-9_-]{1,80}\|[a-z0-9_-]{1,80}\|\d{1,16}$/

const COMMIT_PREFIX = 'gmatch:duel:commit:v1:'
const REVEAL_PREFIX = 'gmatch:duel:reveal:v1:'

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(`${PREFIX}|${text}`)
}

/** 16 fresh random bytes, hex. Throws only when the platform has no CSPRNG. */
export function randomSeed(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Canonical match id for two peers: lower orbit id is the challenger. */
export function matchIdFor(a: string, b: string, at = Date.now()): string {
  const lo = a < b ? a : b
  const hi = a < b ? b : a
  return `${lo}|${hi}|${at}`
}

/** Who owns role A for this match id (the lexicographically smaller id). */
export function challengerOf(matchId: string): string | null {
  if (!MATCH_ID_RE.test(matchId)) return null
  const [lo, hi] = matchId.split('|')
  return lo < hi ? lo : hi
}

/** Hiding + binding commitment. Null on malformed inputs. */
export function commit(seed: string, matchId: string): string | null {
  if (!SEED_RE.test(seed) || !MATCH_ID_RE.test(matchId)) return null
  return sha256Hex(encode(`commit|${matchId}|${seed}`))
}

/** True only when the reveal really matches the earlier commitment. */
export function verify(seed: string, matchId: string, commitment: string): boolean {
  const expected = commit(seed, matchId)
  return !!expected && HASH_RE.test(commitment) && expected === commitment
}

/** Deterministic result: 'A' = challenger, 'B' = responder, null on bad input. */
export function winner(seedA: string, seedB: string, matchId: string): 'A' | 'B' | null {
  if (!SEED_RE.test(seedA) || !SEED_RE.test(seedB) || !MATCH_ID_RE.test(matchId)) return null
  const digest = sha256Hex(encode(`win|${matchId}|${seedA}|${seedB}`))
  return parseInt(digest.slice(0, 2), 16) % 2 === 0 ? 'A' : 'B'
}

export function encodeCommitToken(matchId: string, commitment: string): string {
  return `${COMMIT_PREFIX}${matchId}:${commitment}`
}

export function encodeRevealToken(matchId: string, seed: string): string {
  return `${REVEAL_PREFIX}${matchId}:${seed}`
}

export type DuelToken =
  | { kind: 'commit'; matchId: string; value: string }
  | { kind: 'reveal'; matchId: string; value: string }

/** Strict token parse. Unknown prefixes and malformed fields return null. */
export function parseDuelToken(text: unknown): DuelToken | null {
  if (typeof text !== 'string') return null
  if (text.startsWith(COMMIT_PREFIX)) {
    const rest = text.slice(COMMIT_PREFIX.length)
    const cut = rest.lastIndexOf(':')
    if (cut < 0) return null
    const matchId = rest.slice(0, cut)
    const value = rest.slice(cut + 1)
    return MATCH_ID_RE.test(matchId) && HASH_RE.test(value) ? { kind: 'commit', matchId, value } : null
  }
  if (text.startsWith(REVEAL_PREFIX)) {
    const rest = text.slice(REVEAL_PREFIX.length)
    const cut = rest.lastIndexOf(':')
    if (cut < 0) return null
    const matchId = rest.slice(0, cut)
    const value = rest.slice(cut + 1)
    return MATCH_ID_RE.test(matchId) && SEED_RE.test(value) ? { kind: 'reveal', matchId, value } : null
  }
  return null
}
