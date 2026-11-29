import { describe, expect, it, vi } from 'vitest'
import { CARD_DROP_RATE, rollCardDrop, type CardFrame } from './cardDrop'
import type { Rarity } from './types'

/** The two catalogues this module must not drift from. */
const RARITIES: Rarity[] = ['Common', 'Copper', 'Silver', 'Gold', 'Diamond']
const FRAMES: CardFrame[] = ['chrome', 'holo', 'carbon', 'neon']

/** Strict script: a 4th call is a bug, not a free retry. */
function seq(values: number[]): () => number {
  let i = 0
  return () => {
    if (i >= values.length) throw new Error('rand called more times than needed')
    return values[i++]
  }
}

describe('CARD_DROP_RATE (visible, honest, no pity)', () => {
  it('is 20%', () => {
    expect(CARD_DROP_RATE).toBe(0.2)
  })
})

describe('rollCardDrop rate boundary', () => {
  it('drops below the rate (0.19) and nothing at the rate (0.20)', () => {
    expect(rollCardDrop(seq([0.19, 0, 0]))).not.toBeNull()
    expect(rollCardDrop(seq([0.2]))).toBeNull()
  })

  it('calls rand exactly once when there is no drop', () => {
    let calls = 0
    const drop = rollCardDrop(() => { calls++; return 0.2 })
    expect(drop).toBeNull()
    expect(calls).toBe(1)
  })

  it('calls rand exactly three times on a hit: gate, rarity, frame', () => {
    const drop = rollCardDrop(seq([0.19, 0.5, 0.5]))
    expect(drop).not.toBeNull()
  })
})

describe('rollCardDrop fields come from the app catalog', () => {
  it('uses only the real rarity ladder and the four accepted frames, with an honest label', () => {
    for (let r = 0; r < RARITIES.length; r++) {
      for (let f = 0; f < FRAMES.length; f++) {
        const drop = rollCardDrop(seq([0.19, (r + 0.5) / RARITIES.length, (f + 0.5) / FRAMES.length]))
        const label = FRAMES[f].charAt(0).toUpperCase() + FRAMES[f].slice(1)
        expect(drop).toEqual({
          rarity: RARITIES[r],
          frame: FRAMES[f],
          name: `${RARITIES[r]} ${label} Find`,
        })
        expect(drop!.name).toMatch(/^[A-Za-z ]+$/)
      }
    }
  })

  it('never repeats a name across a full deterministic sample', () => {
    const names: string[] = []
    for (let r = 0; r < RARITIES.length; r++) {
      for (let f = 0; f < FRAMES.length; f++) {
        const drop = rollCardDrop(seq([0.19, (r + 0.5) / RARITIES.length, (f + 0.5) / FRAMES.length]))
        names.push(drop!.name)
      }
    }
    expect(names).toHaveLength(20)
    expect(new Set(names).size).toBe(20)
  })

  it('does not touch Math.random when a rand is injected', () => {
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => { throw new Error('global rand used') })
    try {
      expect(rollCardDrop(seq([0.19, 0, 0]))).not.toBeNull()
      expect(rollCardDrop(seq([0.2]))).toBeNull()
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('defaults to Math.random', () => {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.2)
    try {
      expect(rollCardDrop()).toBeNull()
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })
})
