import { describe, expect, it } from 'vitest'
import { createDuel, playCard, revealRound, type DuelState } from './duelEngine'

const card = (value: number) => ({ ref: `ref-${value}`, value })

describe('duelEngine', () => {
  it('plays a best-of-5 round and advances', () => {
    let s: DuelState = createDuel('m1', 'host', 'guest')
    s = playCard(s, 'host', card(80))
    s = playCard(s, 'guest', card(40))
    s = revealRound(s, 'host')
    expect(s.wins.host).toBe(1)
    expect(s.round).toBe(2)
    expect(s.phase).toBe('card')
    expect(s.cards).toEqual({})
  })

  it('first to 3 round wins takes the match', () => {
    let s: DuelState = createDuel('m2', 'host', 'guest')
    for (let i = 0; i < 3; i++) {
      s = playCard(s, 'host', card(90))
      s = playCard(s, 'guest', card(10))
      s = revealRound(s, 'host')
    }
    expect(s.phase).toBe('result')
    expect(s.winner).toBe('host')
    expect(s.wins.host).toBe(3)
  })

  it('ignores a non-host reveal and a second card', () => {
    let s: DuelState = createDuel('m3', 'host', 'guest')
    s = playCard(s, 'host', card(50))
    s = playCard(s, 'host', card(60)) // second card ignored
    expect(s.cards.host?.value).toBe(50)
    expect(revealRound(s, 'guest')).toBe(s) // guest cannot reveal
  })

  it('a 5-round cap with no 3-win ends in a draw', () => {
    let s: DuelState = createDuel('m4', 'host', 'guest')
    for (let i = 0; i < 5; i++) {
      s = playCard(s, 'host', card(50))
      s = playCard(s, 'guest', card(50))
      s = revealRound(s, 'host')
    }
    expect(s.phase).toBe('result')
    expect(s.winner).toBe('draw')
  })
})