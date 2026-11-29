import { describe, expect, it } from 'vitest'
import type { CardDrop } from './cardDrop'
import { nextDryKos, type MintRarity, type MintTicket } from './mint'

const ALL: MintRarity[] = ['Common', 'Copper', 'Silver', 'Gold', 'Diamond']

function ticket(id: string, rarity: MintRarity = 'Common'): MintTicket {
  return { id, rarity }
}

describe('nextDryKos (streak counter, floored at 0)', () => {
  it('resets to 0 when a card was minted', () => {
    expect(nextDryKos(7, true)).toBe(0)
    expect(nextDryKos(0, true)).toBe(0)
  })

  it('increments by one when nothing was minted', () => {
    expect(nextDryKos(0, false)).toBe(1)
    expect(nextDryKos(4, false)).toBe(5)
  })

  it('floors a negative streak at 0 before counting', () => {
    expect(nextDryKos(-3, false)).toBe(1)
    expect(nextDryKos(-3, true)).toBe(0)
  })
})

describe('MintTicket (backwards compatible)', () => {
  const drop: CardDrop = { rarity: 'Gold', frame: 'holo', name: 'Gold Holo Find' }

  it('carries an optional drop without changing the base shape', () => {
    const tickets: MintTicket[] = [ticket('a'), { ...ticket('b', 'Diamond'), drop }]
    expect(tickets[1].drop).toEqual(drop)
    for (const rarity of ALL) {
      expect(ticket('x', rarity).rarity).toBe(rarity)
    }
  })

  it('leaves tickets without a drop identical to before', () => {
    const plain: MintTicket = ticket('a')
    expect(plain.drop).toBeUndefined()
    expect(plain).toEqual({ id: 'a', rarity: 'Common' })
  })
})
