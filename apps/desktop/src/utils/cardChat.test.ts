import { describe, it, expect } from 'vitest'
import {
  cardShareFromCanonical,
  decodeCardToken,
  encodeCardToken,
  normalizeCardShare,
  parseCardText,
  type CardShare,
} from './cardChat'
import type { CanonicalCard } from './cardCollection'

const card: CardShare = {
  id: 'card-1',
  mediaId: 'a'.repeat(64),
  name: 'Dragon',
  tags: ['fire', 'rare'],
  description: 'A hot one',
  rarity: 'gold',
  value: 2500,
  creatorId: 'creator-1',
}

describe('cardChat strict share codec', () => {
  it('round-trips a bounded share through the text token', () => {
    const token = encodeCardToken(card)
    expect(token.startsWith('gmatch:card:v1:')).toBe(true)
    expect(decodeCardToken(token)).toEqual(card)
  })

  it('rejects unknown prefixes and oversized tokens as plain text', () => {
    expect(decodeCardToken('hello world')).toBeNull()
    expect(decodeCardToken('gmatch:card:v2:' + encodeCardToken(card).slice(15))).toBeNull()
    expect(decodeCardToken('gmatch:card:v1:' + 'x'.repeat(3000))).toBeNull()
    expect(parseCardText('plain:card:token').text).toBe('plain:card:token')
  })

  it('extracts a token from a caption and leaves the rest untouched', () => {
    const token = encodeCardToken(card)
    const parsed = parseCardText(`look ${token} now`)
    expect(parsed.card).toEqual(card)
    expect(parsed.text).toBe('look now')
  })

  it('normalizeCardShare refuses malformed and unbounded fields', () => {
    const valid = normalizeCardShare(card)
    expect(valid).toEqual(card)
    expect(normalizeCardShare({ ...card, id: '' })).toBeNull()
    expect(normalizeCardShare({ ...card, value: -1 })).toBeNull()
    expect(normalizeCardShare({ ...card, value: Number.NaN })).toBeNull()
    expect(normalizeCardShare({ ...card, name: 'x'.repeat(200) })).toBeNull()
    expect(normalizeCardShare({ ...card, tags: Array(20).fill('tag') })).toBeNull()
    expect(normalizeCardShare({ ...card, tags: [42] })).toBeNull()
    expect(normalizeCardShare(null)).toBeNull()
    expect(normalizeCardShare({ ...card, mediaId: 42 })).toEqual({ ...card, mediaId: '' })
    expect(normalizeCardShare({ ...card, description: undefined })).toEqual({ ...card, description: '' })
  })

  it('clamps description length and projects a canonical card', () => {
    const long = normalizeCardShare({ ...card, description: 'x'.repeat(500) })
    expect(long?.description).toHaveLength(240)
    const canonical = {
      id: 'c-2', creatorId: 'me', mediaObjectId: 'media-2', name: 'Fox', tags: ['cute'],
      description: null, frame: 'chrome', accentColor: '#fff', rarity: 'common', value: 100,
      likeCount: 0, marketStatus: 'listed', moderationState: 'ok', ownerId: 'me',
      createdAt: '', updatedAt: '',
    } as CanonicalCard
    expect(cardShareFromCanonical(canonical)).toEqual({
      id: 'c-2', mediaId: 'media-2', name: 'Fox', tags: ['cute'], description: '',
      rarity: 'common', value: 100, creatorId: 'me',
    })
  })
})
