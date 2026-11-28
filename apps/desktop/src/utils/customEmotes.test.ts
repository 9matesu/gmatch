// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import {
  EMOTE_MAX_BYTES,
  emoteCode,
  hashEmoteBytes,
  loadEmotes,
  normaliseEmoteKey,
  sanitizeEmoteRegistry,
  saveEmote,
  validateEmoteBlob,
} from './customEmotes'

const storage: Record<string, string> = {}
globalThis.localStorage = {
  getItem: (k: string) => storage[k] || null,
  setItem: (k: string, v: string) => { storage[k] = String(v) },
  removeItem: (k: string) => { delete storage[k] },
  clear: () => { for (const k of Object.keys(storage)) delete storage[k] },
  key: () => null,
  length: 0,
} as Storage

const HASH = 'a'.repeat(64)

describe('customEmotes strict validation', () => {
  beforeEach(() => localStorage.clear())

  it('normalises short ascii keys and fits the reaction codec (≤16)', () => {
    expect(normaliseEmoteKey(' :Fire_1: ')).toBe('fire_1')
    expect(emoteCode('fire_1')).toBe(':fire_1:')
    expect(emoteCode('fire_1').length).toBeLessThanOrEqual(16)
    expect(normaliseEmoteKey('x'.repeat(13))).toBeNull()
    expect(normaliseEmoteKey(':)')).toBeNull()
    expect(normaliseEmoteKey('á')).toBeNull()
  })

  it('accepts only small jpegs', () => {
    expect(validateEmoteBlob({ type: 'image/jpeg', size: 1024 })).toBeNull()
    expect(validateEmoteBlob({ type: 'image/jpeg', size: EMOTE_MAX_BYTES })).toBeNull()
    expect(validateEmoteBlob({ type: 'image/png', size: 10 })).toContain('JPEG')
    expect(validateEmoteBlob({ type: 'image/jpeg', size: EMOTE_MAX_BYTES + 1 })).toContain('10 KB')
    expect(validateEmoteBlob({ type: 'image/jpeg', size: 0 })).toContain('empty')
  })

  it('hashes bytes deterministically', () => {
    expect(hashEmoteBytes(new Uint8Array([1, 2, 3]))).toBe(hashEmoteBytes(new Uint8Array([1, 2, 3])))
    expect(hashEmoteBytes(new Uint8Array([1, 2, 3]))).not.toBe(hashEmoteBytes(new Uint8Array([3, 2, 1])))
    expect(hashEmoteBytes(new Uint8Array([1]))).toMatch(/^[0-9a-f]{64}$/)
  })

  it('persists per identity and rejects duplicates / bad hashes', () => {
    const first = saveEmote('me', { key: 'fire', hash: HASH, bytes: 512 })
    expect(first?.[ ':fire:' ]).toEqual({ key: 'fire', code: ':fire:', hash: HASH, mime: 'image/jpeg', bytes: 512 })
    expect(loadEmotes('me')[':fire:']?.hash).toBe(HASH)
    expect(loadEmotes('you')[':fire:']).toBeUndefined()
    expect(saveEmote('me', { key: 'fire', hash: 'b'.repeat(64), bytes: 100 })).toBeNull()
    expect(saveEmote('me', { key: 'smile', hash: 'nope', bytes: 100 })).toBeNull()
    expect(saveEmote('me', { key: 'smile', hash: HASH, bytes: EMOTE_MAX_BYTES + 1 })).toBeNull()
  })

  it('sanitizes a corrupt registry instead of trusting it', () => {
    const clean = sanitizeEmoteRegistry({
      good: { key: 'ok', hash: HASH, bytes: 100 },
      badKey: { key: 'a'.repeat(40), hash: HASH, bytes: 100 },
      badHash: { key: 'bad', hash: 'x', bytes: 100 },
      huge: { key: 'huge', hash: HASH, bytes: 10 ** 9 },
    })
    expect(Object.keys(clean)).toEqual([':ok:'])
  })
})
