import { describe, it, expect } from 'vitest'
import { computeCardRarity } from '@orbit/shared'
import {
  collectionBonus,
  collectionSetId,
  collectionValue,
  COLLECTION_MAX_PTS,
  COLLECTION_MAX_SHARDS,
  groupIntoCollections,
  rarityScore,
  type CollectionCard,
} from './collections'

const card = (
  id: string,
  tags: string[],
  creatorId: string | null | undefined,
  rarity = 'common',
  value = 0,
): CollectionCard => ({ id, tags, creatorId, rarity, value } as CollectionCard)

const THEME = ['space', 'neon']

describe('groupIntoCollections', () => {
  it('groups cards sharing >=2 normalized tags, min size 3, >=2 known creators', () => {
    const cards = [
      card('a', THEME, 'alice'),
      card('b', THEME, 'bob'),
      card('c', THEME, 'carol'),
    ]
    const sets = groupIntoCollections(cards)
    expect(sets).toHaveLength(1)
    expect(sets[0].setId).toBe('a|b|c')
    expect(sets[0].tags).toEqual(['neon', 'space'])
    expect(sets[0].creators).toBe(3)
    expect(sets[0].cards).toHaveLength(3)
  })

  it('refuses a pair (min group size 3)', () => {
    expect(groupIntoCollections([card('a', THEME, 'alice'), card('b', THEME, 'bob')])).toEqual([])
  })

  it('requires >=2 DISTINCT creators even when the group is big enough', () => {
    const cards = [
      card('a', THEME, 'alice'),
      card('b', THEME, 'alice'),
      card('c', THEME, 'alice'),
    ]
    expect(groupIntoCollections(cards)).toEqual([])
  })

  it('never lets unknown creators vouch for the different-creators rule', () => {
    const allUnknown = [card('a', THEME, null), card('b', THEME, null), card('c', THEME, undefined)]
    expect(groupIntoCollections(allUnknown)).toEqual([])

    // One known + two unknown is still only ONE known creator.
    const oneKnown = [card('a', THEME, 'alice'), card('b', THEME, null), card('c', THEME, undefined)]
    expect(groupIntoCollections(oneKnown)).toEqual([])

    // Two known distinct creators qualify; the unknown card rides along but
    // does not inflate the distinct count.
    const twoKnown = [card('a', THEME, 'alice'), card('b', THEME, 'bob'), card('c', THEME, null)]
    const sets = groupIntoCollections(twoKnown)
    expect(sets).toHaveLength(1)
    expect(sets[0].creators).toBe(2)
  })

  it('normalizes case and comma lists before comparing tags', () => {
    const cards = [
      card('a', ['Space', 'NEON'], 'alice'),
      card('b', ['space,neon'], 'bob'),
      card('c', ['space', 'neon'], 'carol'),
    ]
    expect(groupIntoCollections(cards)).toHaveLength(1)
  })

  it('treats hyphen and underscore forms of a tag as the same tag', () => {
    const cards = [
      card('a', ['sci-fi', 'retro'], 'alice'),
      card('b', ['sci_fi', 'retro'], 'bob'),
      card('c', ['SCI-FI', 'retro'], 'carol'),
    ]
    expect(groupIntoCollections(cards)).toHaveLength(1)
  })

  it('keeps separate themes as separate sets', () => {
    const cards = [
      card('a', THEME, 'alice'), card('b', THEME, 'bob'), card('c', THEME, 'carol'),
      card('x', ['ocean', 'waves'], 'x'), card('y', ['ocean', 'waves'], 'y'), card('z', ['ocean', 'waves'], 'z'),
    ]
    expect(groupIntoCollections(cards).map((s) => s.setId)).toEqual(['a|b|c', 'x|y|z'])
  })
})

describe('collectionSetId', () => {
  it('is stable regardless of input order', () => {
    const forward = [card('a', THEME, 'x'), card('b', THEME, 'y'), card('c', THEME, 'z')]
    const reversed = [forward[2], forward[0], forward[1]]
    expect(collectionSetId(forward)).toBe('a|b|c')
    expect(collectionSetId(reversed)).toBe(collectionSetId(forward))
  })
})

describe('collectionValue (local rarity only, never g$)', () => {
  it('ignores the card.value g$ field entirely', () => {
    const cheap = [card('a', THEME, 'x', 'common', 0), card('b', THEME, 'y', 'common', 1)]
    const rich = [card('a', THEME, 'x', 'common', 999_999), card('b', THEME, 'y', 'common', 42)]
    expect(collectionValue(cheap)).toBe(2)
    expect(collectionValue(rich)).toBe(2)
  })

  it('sums local rarity weights; unknown rarity contributes nothing', () => {
    const cards = [
      card('a', THEME, 'x', 'copper'),
      card('b', THEME, 'y', 'gold'),
      card('c', THEME, 'z', 'mystery'),
    ]
    expect(collectionValue(cards)).toBe(6) // 2 + 4 + 0
  })

  it('rarityScore paints the same tier through computeCardRarity', () => {
    expect(computeCardRarity(rarityScore('common')).rarity).toBe('common')
    expect(computeCardRarity(rarityScore('copper')).rarity).toBe('copper')
    expect(computeCardRarity(rarityScore('silver')).rarity).toBe('silver')
    expect(computeCardRarity(rarityScore('gold')).rarity).toBe('gold')
    expect(computeCardRarity(rarityScore('diamond')).rarity).toBe('diamond')
  })
})

describe('collectionBonus', () => {
  it('returns real local numbers for a set', () => {
    const cards = [
      card('a', THEME, 'x', 'common'),
      card('b', THEME, 'y', 'common'),
      card('c', THEME, 'z', 'copper'),
    ]
    // value 1+1+2 = 4 -> pts 400, shards floor(4/3)=1
    expect(collectionBonus(cards)).toEqual({ pts: 400, shards: 1 })
  })

  it('is bounded even for an enormous high-rarity set', () => {
    const huge = Array.from({ length: 200 }, (_, i) => card(`c${i}`, THEME, `u${i}`, 'diamond', 1e9))
    const bonus = collectionBonus(huge)
    expect(bonus.pts).toBe(COLLECTION_MAX_PTS)
    expect(bonus.shards).toBe(COLLECTION_MAX_SHARDS)
  })

  it('never pays zero shards for a real set', () => {
    expect(collectionBonus([card('a', THEME, 'x'), card('b', THEME, 'y'), card('c', THEME, 'z')]).shards).toBe(1)
  })
})
