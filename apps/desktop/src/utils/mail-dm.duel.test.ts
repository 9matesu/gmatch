import { describe, expect, it } from 'vitest'
import { decodeBody, encodeDuelBody, type DuelDmBody } from './mail-dm'

const base = <K extends 'duel_card' | 'duel_reveal'>(k: K) => ({ k, id: 'msg-1', m: 'match-1', t: 'tr-1', r: 1 })
const hash = 'a'.repeat(64)

describe('duel sealed body', () => {
  it('round-trips a card and a reveal', () => {
    const bodies: DuelDmBody[] = [
      { ...base('duel_card'), ref: hash, value: 80 },
      { ...base('duel_reveal') },
    ]
    for (const b of bodies) expect(decodeBody(encodeDuelBody(b))).toEqual(b)
  })

  it('drops malformed duel bodies', () => {
    const bad = [
      { ...base('duel_card'), ref: 'not-a-hash', value: 80 },
      { ...base('duel_card'), ref: hash, value: 101 },
      { ...base('duel_card'), ref: hash, value: 1.5 },
      { ...base('duel_reveal'), r: 6 },
      { ...base('duel_reveal'), r: 0 },
    ]
    for (const b of bad) expect(decodeBody(JSON.stringify(b))).toBeNull()
  })

  it('an older client ignores an unknown duel kind', () => {
    expect(decodeBody(JSON.stringify({ k: 'duel_future', id: 'x', m: 'y', t: 'z', r: 1 }))).toBeNull()
  })
})