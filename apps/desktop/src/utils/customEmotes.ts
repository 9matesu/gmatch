/**
 * Custom chat emotes: short `:key:` codes bound to ≤10 KB JPEG bytes.
 *
 * Only the hash is persisted (per identity, world-scoped like the other chat
 * state). The bytes live in the existing local object store under that hash, so
 * a missing picture renders as the short code — never a fabricated image and
 * never an upload to a hosted service.
 */
import { sha256Hex } from '@orbit/protocol'
import { readScopedJson, writeScopedJson } from './scopedSeen'

export const EMOTE_MAX_BYTES = 10 * 1024
export const EMOTE_MIME = 'image/jpeg'
const BASE = 'gmatch_custom_emotes_v1'
const KEY_RE = /^[a-z0-9_]{1,12}$/
const HASH_RE = /^[0-9a-f]{64}$/
const MAX_EMOTES = 20

export interface CustomEmote {
  key: string
  /** `:key:` — at most 14 chars, so it fits the DM reaction codec's ≤16. */
  code: string
  hash: string
  mime: string
  bytes: number
}

/** Accept a bare key or a `:key:` code; lower-case, no Unicode. */
export function normaliseEmoteKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const key = raw.trim().replace(/^:+|:+$/g, '').toLowerCase()
  return KEY_RE.test(key) ? key : null
}

export function emoteCode(key: string): string {
  return `:${key}:`
}

/** null when the blob may be used; otherwise the reason to show the player. */
export function validateEmoteBlob(blob: { type?: string; size: number }): string | null {
  if (!(blob.size > 0)) return 'That image is empty.'
  if (blob.size > EMOTE_MAX_BYTES) return 'Emotes must be 10 KB or smaller.'
  if ((blob.type || '').toLowerCase() !== EMOTE_MIME) return 'Emotes must be JPEG images.'
  return null
}

export function hashEmoteBytes(bytes: Uint8Array): string {
  return sha256Hex(bytes)
}

export function isValidEmoteHash(hash: unknown): hash is string {
  return typeof hash === 'string' && HASH_RE.test(hash)
}

/** Narrow persisted state; corrupt rows are dropped, the cap is enforced. */
export function sanitizeEmoteRegistry(raw: unknown): Record<string, CustomEmote> {
  const out: Record<string, CustomEmote> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const value of Object.values(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const r = value as Record<string, unknown>
    const key = normaliseEmoteKey(r.key)
    const hash = typeof r.hash === 'string' && HASH_RE.test(r.hash) ? r.hash : null
    const size = typeof r.bytes === 'number' && Number.isFinite(r.bytes) && r.bytes > 0 && r.bytes <= EMOTE_MAX_BYTES
      ? Math.floor(r.bytes)
      : null
    if (!key || !hash || !size) continue
    out[emoteCode(key)] = { key, code: emoteCode(key), hash, mime: EMOTE_MIME, bytes: size }
    if (Object.keys(out).length >= MAX_EMOTES) break
  }
  return out
}

export function loadEmotes(orbitId: string | null | undefined): Record<string, CustomEmote> {
  return sanitizeEmoteRegistry(readScopedJson<unknown>(BASE, orbitId, {}))
}

/** Add one emote and persist. Null when the entry is invalid or the key is taken. */
export function saveEmote(orbitId: string | null | undefined, emote: {
  key: unknown; hash: unknown; bytes: unknown
}): Record<string, CustomEmote> | null {
  const key = normaliseEmoteKey(emote.key)
  const hash = typeof emote.hash === 'string' && HASH_RE.test(emote.hash) ? emote.hash : null
  const bytes = typeof emote.bytes === 'number' && emote.bytes > 0 && emote.bytes <= EMOTE_MAX_BYTES ? emote.bytes : null
  if (!key || !hash || !bytes) return null
  const code = emoteCode(key)
  const current = loadEmotes(orbitId)
  if (current[code]) return null
  current[code] = { key, code, hash, mime: EMOTE_MIME, bytes }
  writeScopedJson(BASE, orbitId, current)
  return current
}
