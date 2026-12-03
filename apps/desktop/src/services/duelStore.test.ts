import { describe, expect, it, beforeEach } from 'vitest'
import { applyDuelBody, loadDuels, saveDuel } from './duelStore'
import { createDuel } from './duelEngine'

const store: Record<string, string> = {}
beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k]
  ;(globalThis as any).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v },
    removeItem: (k: string) => { delete store[k] },
  }
})

describe('duelStore', () => {
  it('persists and reloads a duel', () => {
    saveDuel(createDuel('m1', 'host', 'guest'))
    expect(loadDuels().m1.matchId).toBe('m1')
  })

  it('applies a card from the sender and a reveal from the host', () => {
    let s = createDuel('m2', 'host', 'guest')
    s = applyDuelBody(s, 'guest', { k: 'duel_card', id: 'x', m: 'm2', t: 't1', r: 1, ref: 'a'.repeat(64), value: 40 })
    expect(s.cards.guest?.value).toBe(40)
    // A reveal from the guest is ignored (host-only).
    expect(applyDuelBody(s, 'guest', { k: 'duel_reveal', id: 'y', m: 'm2', t: 't2', r: 1 })).toBe(s)
  })

  it('ignores a frame for another match', () => {
    const s = createDuel('m3', 'host', 'guest')
    expect(applyDuelBody(s, 'host', { k: 'duel_card', id: 'z', m: 'other', t: 't', r: 1, ref: 'a'.repeat(64), value: 1 })).toBe(s)
  })
})