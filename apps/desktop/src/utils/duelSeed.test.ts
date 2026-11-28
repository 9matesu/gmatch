import { describe, it, expect, vi } from 'vitest'
import {
  challengerOf,
  commit,
  encodeCommitToken,
  encodeRevealToken,
  matchIdFor,
  parseDuelToken,
  randomSeed,
  verify,
  winner,
} from './duelSeed'

const MATCH = matchIdFor('aaa', 'bbb', 1700000000000)
const A = 'a'.repeat(32)
const B = 'b'.repeat(32)

describe('duelSeed commit / reveal', () => {
  it('generates 32-hex seeds from the CSPRNG', () => {
    const spy = vi.spyOn(crypto, 'getRandomValues')
    const seed = randomSeed()
    expect(seed).toMatch(/^[0-9a-f]{32}$/)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('commit binds the seed and match id; verify is exact', () => {
    const c = commit(A, MATCH)
    expect(c).toMatch(/^[0-9a-f]{64}$/)
    expect(commit(A, MATCH)).toBe(c)
    expect(verify(A, MATCH, c!)).toBe(true)
    expect(verify(B, MATCH, c!)).toBe(false)
    expect(verify(A, matchIdFor('aaa', 'bbb', 1), c!)).toBe(false)
    expect(verify(A, MATCH, 'deadbeef')).toBe(false)
    expect(commit('nope', MATCH)).toBeNull()
    expect(commit(A, 'bad')).toBeNull()
  })

  it('winner is deterministic and role-stable, never caller-stable', () => {
    const w = winner(A, B, MATCH)
    expect(['A', 'B']).toContain(w)
    expect(winner(A, B, MATCH)).toBe(w)
    expect(winner('x', B, MATCH)).toBeNull()
    expect(winner(A, B, 'bad')).toBeNull()
  })

  it('match id fixes the challenger regardless of argument order', () => {
    expect(matchIdFor('aaa', 'bbb', 5)).toBe(matchIdFor('bbb', 'aaa', 5))
    expect(challengerOf(MATCH)).toBe('aaa')
    expect(challengerOf('bad')).toBeNull()
  })

  it('sealed-lane tokens round-trip; unknown text stays plain', () => {
    const c = commit(A, MATCH)!
    const commitToken = encodeCommitToken(MATCH, c)
    const revealToken = encodeRevealToken(MATCH, A)
    expect(parseDuelToken(commitToken)).toEqual({ kind: 'commit', matchId: MATCH, value: c })
    expect(parseDuelToken(revealToken)).toEqual({ kind: 'reveal', matchId: MATCH, value: A })
    expect(parseDuelToken('hello')).toBeNull()
    expect(parseDuelToken('gmatch:duel:commit:v1:bad')).toBeNull()
    expect(parseDuelToken(encodeRevealToken(MATCH, 'short'))).toBeNull()
  })
})
