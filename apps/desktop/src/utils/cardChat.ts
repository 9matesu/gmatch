/**
 * Strict, bounded card-share codec for the chat lane.
 *
 * A share is DISPLAY-ONLY: it carries the card's printed facts (name, tags,
 * description, rarity, value, creator) so the recipient can render the same
 * GameCard. It is never an ownership claim and never moves a card — the only
 * real transfer is the existing consented SendCardModal/transferCard path.
 *
 * One codec serves both surfaces: the sealed DM body carries the structured
 * object (`c` in mail-dm), and the node-hosted card_queue carries the same
 * object as a text token. An unknown prefix is left as ordinary text.
 */
import type { CanonicalCard } from './cardCollection'

export interface CardShare {
  /** Canonical card id (display + the consented gift target). */
  id: string
  /** Object id with the artwork bytes; empty when the card has no art. */
  mediaId: string
  name: string
  tags: string[]
  description: string
  rarity: string
  /** Printed valuation. Display only — never credited or debited here. */
  value: number
  creatorId: string
}

const LIMITS = {
  id: 96,
  mediaId: 160,
  name: 80,
  description: 240,
  rarity: 24,
  creatorId: 96,
  tags: 12,
  tag: 32,
  value: 1e12,
  token: 2048,
} as const

const TOKEN_PREFIX = 'gmatch:card:v1:'

function bounded(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const s = value.trim()
  return s.length > 0 && s.length <= max ? s : null
}

/** Narrow an untrusted payload to a CardShare. Null on any bad field. */
export function normalizeCardShare(raw: unknown): CardShare | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const id = bounded(r.id, LIMITS.id)
  const name = bounded(r.name, LIMITS.name)
  const creatorId = bounded(r.creatorId, LIMITS.creatorId)
  const rarity = bounded(r.rarity, LIMITS.rarity)
  const description = typeof r.description === 'string'
    ? r.description.trim().slice(0, LIMITS.description)
    : ''
  const mediaId = typeof r.mediaId === 'string' ? bounded(r.mediaId, LIMITS.mediaId) ?? '' : ''
  const value = typeof r.value === 'number' && Number.isFinite(r.value) && r.value >= 0 && r.value <= LIMITS.value
    ? Math.floor(r.value)
    : null
  const rawTags = Array.isArray(r.tags) ? r.tags : []
  if (!id || !name || !creatorId || !rarity || value === null || rawTags.length > LIMITS.tags) return null
  const tags: string[] = []
  for (const t of rawTags) {
    const tag = bounded(t, LIMITS.tag)
    if (!tag) return null
    tags.push(tag)
  }
  return { id, mediaId, name, tags, description, rarity, value, creatorId }
}

/** Project an owned canonical card into a shareable display payload. */
export function cardShareFromCanonical(card: CanonicalCard): CardShare | null {
  return normalizeCardShare({
    id: card.id,
    mediaId: card.mediaObjectId,
    name: card.name || 'Untitled Card',
    tags: Array.isArray(card.tags) ? card.tags : [],
    description: card.description || '',
    rarity: card.rarity || '',
    value: Number(card.value) || 0,
    creatorId: card.creatorId,
  })
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(part: string): string | null {
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(b64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Encode a share as one bounded text token (used by the card_queue lane). */
export function encodeCardToken(share: CardShare): string {
  return TOKEN_PREFIX + toBase64Url(JSON.stringify(share))
}

/** Decode exactly one token. Any other prefix returns null (plain text). */
export function decodeCardToken(text: unknown): CardShare | null {
  if (typeof text !== 'string' || !text.startsWith(TOKEN_PREFIX) || text.length > LIMITS.token) return null
  const json = fromBase64Url(text.slice(TOKEN_PREFIX.length))
  if (!json) return null
  let parsed: unknown
  try { parsed = JSON.parse(json) } catch { return null }
  return normalizeCardShare(parsed)
}

/**
 * Split a chat line into its card share and the remaining plain text. A token
 * may share a line with a caption; an unknown prefix is never consumed.
 */
export function parseCardText(text: string): { card: CardShare | null; text: string } {
  if (typeof text !== 'string' || !text) return { card: null, text: text || '' }
  const parts = text.split(/\s+/)
  const kept: string[] = []
  let card: CardShare | null = null
  for (const part of parts) {
    const found = part.startsWith(TOKEN_PREFIX) ? decodeCardToken(part) : null
    if (found && !card) card = found
    else kept.push(part)
  }
  return { card, text: kept.join(' ').trim() }
}
