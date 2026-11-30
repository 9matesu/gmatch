import { describe, expect, it, vi } from 'vitest'
import { mediaUrlToCachedFile } from './cacheMedia'

// The vault resolver fails for a streamed video (no loopback URL, vaultGet
// hands back another vault:// string), but the shared keepsake resolver
// recovers the bytes — exactly the repost-from-vault case.
vi.mock('../services/vault', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/vault')>()
  return { ...mod, vaultHttpUrl: vi.fn(async () => null), vaultGet: vi.fn(async () => null) }
})
vi.mock('../services/keepsake', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/keepsake')>()
  return {
    ...mod,
    resolveFreshLocalUrl: vi.fn(async () => 'http://127.0.0.1:8790/vault-loopback/video.mp4'),
  }
})

function mockFetch(map: Record<string, { ok: boolean; type?: string; bytes?: number }>) {
  return vi.fn(async (input: string) => {
    const key = String(input)
    const hit = Object.entries(map).find(([k]) => key.includes(k))
    if (!hit) return { ok: false, blob: async () => new Blob() }
    const { ok, type = 'image/jpeg', bytes = 10 } = hit[1]
    return { ok, blob: async () => new Blob([new Uint8Array(bytes)], { type }) }
  }) as unknown as typeof fetch
}

describe('mediaUrlToCachedFile', () => {
  it('uploads a proxied image as a File', async () => {
    globalThis.fetch = mockFetch({ '/px': { ok: true } })
    const f = await mediaUrlToCachedFile('https://realbooru.com/images/1.jpeg')
    expect(f).toBeInstanceOf(File)
    expect(f.type).toBe('image/jpeg')
  })

  it('throws when every candidate refuses', async () => {
    globalThis.fetch = mockFetch({})
    await expect(mediaUrlToCachedFile('https://blocked.example/x.jpg')).rejects.toThrow(/cache/i)
  })

  it('rejects non-media content types', async () => {
    globalThis.fetch = mockFetch({ 'blocked.example': { ok: true, type: 'text/html' } })
    await expect(mediaUrlToCachedFile('https://blocked.example/x')).rejects.toThrow(/cache/i)
  })

  it('accepts gmcache:// and recovers image mime from octet-stream', async () => {
    globalThis.fetch = mockFetch({ 'gmcache://f/sample.jpg': { ok: true, type: 'application/octet-stream' } })
    const f = await mediaUrlToCachedFile('gmcache://f/sample.jpg')
    expect(f).toBeInstanceOf(File)
    expect(f.type).toBe('image/jpeg')
  })

  it('recovers a vault:// video via the keepsake resolver when vaultHttpUrl fails', async () => {
    // The vault bridge yields no fetchable loopback URL, so the direct fetch
    // of vault://... fails; the shared keepsake resolver returns a loopback
    // URL whose bytes are a real MP4.
    globalThis.fetch = mockFetch({ '127.0.0.1:8790/vault-loopback/video.mp4': { ok: true, type: 'video/mp4', bytes: 64 } })
    const f = await mediaUrlToCachedFile('vault://f/deadbeef.mp4')
    expect(f).toBeInstanceOf(File)
    expect(f.type).toBe('video/mp4')
    expect(f.size).toBe(64)
  })
})
