// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, cleanup, act } from '@testing-library/react'

// The LRU in useObjectImage caps at 24 entries. A feed with more than 24
// object-backed posts evicts the earlier ones — and the current eviction path
// calls URL.revokeObjectURL unconditionally, killing the blob URL that a
// mounted <img>/<video> is still pointing at. That is the "loads, then flips
// to Image unavailable / No preview" report.
const identity = { orbitId: 'me', publicKeyHex: 'p', privateKeyHex: 'k' }

vi.mock('../utils/api', () => ({
  orbitFetch: vi.fn(async (url: string) => {
    const id = String(url).split('/').pop() || 'x'
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': 'image/png' }),
      blob: async () => new Blob([id], { type: 'image/png' }),
    }
  }),
}))

let blobSeq = 0
const createSpy = vi.fn(() => `blob:obj-${++blobSeq}`)
const revokeSpy = vi.fn()

beforeEach(async () => {
  blobSeq = 0
  createSpy.mockClear()
  revokeSpy.mockClear()
  const { __resetObjectImageCacheForTests } = await import('./useObjectImage')
  __resetObjectImageCacheForTests()
  // jsdom has no createObjectURL. Assign onto the existing URL object — do NOT
  // replace the global, `new URL()` must keep working for the other modules.
  ;(URL as unknown as { createObjectURL: unknown }).createObjectURL = createSpy
  ;(URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = revokeSpy
})

afterEach(() => {
  cleanup()
})

describe('useObjectImage failed-resolution TTL', () => {
  it('a failed object is retried after the TTL instead of staying failed forever', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const orbitFetch = (await import('../utils/api')).orbitFetch as ReturnType<typeof vi.fn>
    // Keep the module's default mock implementation for the other tests in this
    // file; override only this case and restore it afterwards.
    const defaultImpl = orbitFetch.getMockImplementation()
    orbitFetch.mockClear()
    // First call fails definitively (404) -> cached as FAILED.
    orbitFetch.mockResolvedValueOnce({ ok: false, status: 404, headers: new Headers(), json: async () => ({}) })
    let h = renderHook(() => useObjectImage('ttl-404', identity))
    await waitFor(() => expect(h.result.current.failed).toBe(true))
    h.unmount()
    expect(orbitFetch).toHaveBeenCalledTimes(1)

    // Immediately remounting must use the cached failure — no new request.
    h = renderHook(() => useObjectImage('ttl-404', identity))
    await waitFor(() => expect(h.result.current.failed).toBe(true))
    h.unmount()
    expect(orbitFetch).toHaveBeenCalledTimes(1)

    // After the TTL the cached failure expires and the tile retries.
    const realNow = Date.now
    Date.now = () => realNow() + 60_000
    try {
      orbitFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'image/png' }),
        blob: async () => new Blob(['ok'], { type: 'image/png' }),
      })
      h = renderHook(() => useObjectImage('ttl-404', identity))
      await waitFor(() => expect(h.result.current.failed).toBe(false))
      h.unmount()
      expect(orbitFetch).toHaveBeenCalledTimes(2)
    } finally {
      Date.now = realNow
      if (defaultImpl) orbitFetch.mockImplementation(defaultImpl)
    }
  })

  it('retries an adopted cached transient failure after the remaining TTL, still mounted', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const orbitFetch = (await import('../utils/api')).orbitFetch as ReturnType<typeof vi.fn>
    const defaultImpl = orbitFetch.getMockImplementation()
    orbitFetch.mockClear()
    orbitFetch.mockResolvedValueOnce({ ok: false, status: 404, headers: new Headers(), json: async () => ({}) })
    const first = renderHook(() => useObjectImage('adopted-fail-1', identity))
    await waitFor(() => expect(first.result.current.failed).toBe(true))
    first.unmount()
    expect(orbitFetch).toHaveBeenCalledTimes(1)

    vi.useFakeTimers()
    try {
      orbitFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'image/png' }),
        blob: async () => new Blob(['ok'], { type: 'image/png' }),
      })
      const h = renderHook(() => useObjectImage('adopted-fail-1', identity))
      expect(h.result.current.failed).toBe(true)
      await act(async () => { await vi.advanceTimersByTimeAsync(31_000) })
      expect(h.result.current.failed).toBe(false)
      expect(h.result.current.url).toMatch(/^blob:/)
      expect(orbitFetch).toHaveBeenCalledTimes(2)
      h.unmount()
    } finally {
      vi.useRealTimers()
      if (defaultImpl) orbitFetch.mockImplementation(defaultImpl)
    }
  })
})

describe('useObjectImage magic-byte video sniffing', () => {
  it('marks typeless local bytes with mp4 magic as video', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { registerLocalObject } = await import('../utils/p2pSwarm')
    const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0])
    registerLocalObject('vid-sniff-1', new Blob([mp4], { type: '' }))

    const h = renderHook(() => useObjectImage('vid-sniff-1', identity))
    await waitFor(() => expect(h.result.current.url).toMatch(/^blob:/))
    expect(h.result.current.isVideo).toBe(true)
    expect(h.result.current.failed).toBe(false)
    h.unmount()
  })

  it('keeps concrete image bytes as image (no sniff override)', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { registerLocalObject } = await import('../utils/p2pSwarm')
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    registerLocalObject('img-sniff-1', new Blob([png], { type: 'image/png' }))

    const h = renderHook(() => useObjectImage('img-sniff-1', identity))
    await waitFor(() => expect(h.result.current.url).toMatch(/^blob:/))
    expect(h.result.current.isVideo).toBe(false)
    h.unmount()
  })
})

/**
 * A cache hit on a MOUNTED consumer must render the cached bytes.
 *
 * The effect used to `return` on a cache hit without calling setImg, so only
 * the FIRST mount (whose useState initialiser reads the cache) ever showed a
 * warm object. Recycle the hook to another id — a feed tile the window
 * reuses, a story tray advance — and `img` still pointed at the previous
 * cardId, so the `img.cardId !== normalized` branch fell through to EMPTY and
 * the tile sat on "Loading media..." until an unrelated retry.
 */
describe('useObjectImage warm cache on a recycled consumer', () => {
  it('renders a cached object after cardId changes to one already resolved', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { orbitFetch } = await import('../utils/api')

    // Resolve A first so its bytes land in the LRU.
    const a = renderHook(() => useObjectImage('warm-a', identity))
    await waitFor(() => expect(a.result.current.url).toMatch(/^blob:/))
    a.unmount()

    // Now mount on B, then switch to A: A is warm, B is not.
    const h = renderHook(
      ({ id }) => useObjectImage(id, identity),
      { initialProps: { id: 'warm-b' } },
    )
    await waitFor(() => expect(h.result.current.url).toMatch(/^blob:/))

    vi.mocked(orbitFetch).mockClear()
    h.rerender({ id: 'warm-a' })

    // The cached A must render immediately, with no network call at all.
    await waitFor(() => expect(h.result.current.url).toMatch(/^blob:/))
    expect(h.result.current.failed).toBe(false)
    expect(orbitFetch).not.toHaveBeenCalled()
    h.unmount()
  })
})

describe('useObjectImage transient gateway retry', () => {
  it('retries a 502 response instead of poisoning the media cache', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { orbitFetch } = await import('../utils/api')
    vi.mocked(orbitFetch)
      .mockResolvedValueOnce({ ok: false, status: 502 } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'image/png' }),
        blob: async () => new Blob(['recovered'], { type: 'image/png' }),
      } as Response)

    const h = renderHook(() => useObjectImage('gateway-card', identity))
    await waitFor(() => expect(h.result.current.url).toMatch(/^blob:/))
    expect(h.result.current.failed).toBe(false)
    expect(orbitFetch).toHaveBeenCalledTimes(2)
    h.unmount()
  })
})

describe('useObjectImage eviction (signed media vanish)', () => {
  it('never revokes the blob URL of a still-mounted entry when the cap overflows', async () => {
    const { useObjectImage } = await import('./useObjectImage')

    const pinned = renderHook(() => useObjectImage('obj-000', identity))
    await waitFor(() => expect(pinned.result.current.url).toMatch(/^blob:/))
    const liveUrl = pinned.result.current.url as string

    // Overflow the 24-slot LRU with 40 other objects. Each is unmounted right
    // after it resolves, so only the first one stays mounted.
    for (let i = 1; i <= 40; i += 1) {
      const h = renderHook(() =>
        useObjectImage(`obj-${String(i).padStart(3, '0')}`, identity),
      )
      await waitFor(() =>
        expect(Boolean(h.result.current.url) || h.result.current.failed).toBe(true),
      )
      h.unmount()
    }

    // The mounted entry still points at liveUrl — it must never have been revoked.
    expect(revokeSpy).not.toHaveBeenCalledWith(liveUrl)

    pinned.unmount()
  })
})

describe('useObjectImage resolveObject edge cases (Fase 4)', () => {
  const identity = { orbitId: 'me', publicKeyHex: 'p', privateKeyHex: 'k' }

  beforeEach(async () => {
    const { __resetObjectImageCacheForTests } = await import('./useObjectImage')
    __resetObjectImageCacheForTests()
    ;(URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => 'blob:test-url')
    ;(URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    cleanup()
  })

  it('magnet/urn descriptor never touches the network', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { orbitFetch } = await import('../utils/api')
    vi.mocked(orbitFetch).mockClear()

    const h = renderHook(() => useObjectImage('magnet:?xt=urn:btih:abc123def456', identity))
    await waitFor(() => expect(h.result.current.failed).toBe(true))

    expect(orbitFetch).not.toHaveBeenCalled()
    h.unmount()
  })

  it('urn:sha256 descriptor never touches the network', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { orbitFetch } = await import('../utils/api')
    vi.mocked(orbitFetch).mockClear()

    const h = renderHook(() => useObjectImage('urn:sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789ab', identity))
    await waitFor(() => expect(h.result.current.failed).toBe(true))

    expect(orbitFetch).not.toHaveBeenCalled()
    h.unmount()
  })

  it('retries a cold-dyno 503 until a 200 arrives', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { orbitFetch } = await import('../utils/api')
    const calls: number[] = []
    vi.mocked(orbitFetch).mockImplementation(async () => {
      calls.push(calls.length)
      if (calls.length === 1) return { ok: false, status: 503 } as Response
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'image/png' }),
        blob: async () => new Blob(['recovered'], { type: 'image/png' }),
      } as Response
    })

    const h = renderHook(() => useObjectImage('cold-dyno-card', identity))
    await waitFor(() => expect(h.result.current.url).toMatch(/^blob:/))
    expect(h.result.current.failed).toBe(false)
    expect(calls).toHaveLength(2)
    h.unmount()
  })

  it('404 without swarm bytes fails honestly without poisoning the cache', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const { orbitFetch } = await import('../utils/api')
    const defaultImpl = vi.mocked(orbitFetch).getMockImplementation()
    vi.mocked(orbitFetch).mockResolvedValue({ ok: false, status: 404 } as Response)
    try {
      const h = renderHook(() => useObjectImage('dead-card', identity))
      await waitFor(() => expect(h.result.current.failed).toBe(true))
      // The miss was probed on the wire before giving up.
      expect(vi.mocked(orbitFetch)).toHaveBeenCalledWith(
        '/api/objects/dead-card',
        { method: 'GET' },
        identity,
      )
      h.unmount()
    } finally {
      if (defaultImpl) vi.mocked(orbitFetch).mockImplementation(defaultImpl)
    }
  })
})

describe('useObjectImage bounded object fetches', () => {
  it('never holds more than 3 signed object streams at once', async () => {
    // Media keeps the long 120s budget, and a grid used to start one fetch per
    // tile. Chromium only opens six connections per host, so every other call
    // (feed, lobby, DELETE) queued behind the media and timed out.
    const { useObjectImage } = await import('./useObjectImage')
    const orbitFetch = (await import('../utils/api')).orbitFetch as ReturnType<typeof vi.fn>
    const defaultImpl = orbitFetch.getMockImplementation()
    const releases: Array<() => void> = []
    let active = 0
    let peak = 0
    orbitFetch.mockImplementation(async (url: string) => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise<void>((resolve) => {
        releases.push(() => { active -= 1; resolve() })
      })
      const id = String(url).split('/').pop() || 'x'
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'image/png' }),
        blob: async () => new Blob([id], { type: 'image/png' }),
      }
    })
    try {
      const hooks = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) =>
        renderHook(() => useObjectImage(`slot-${id}`, identity)),
      )
      await waitFor(() => expect(orbitFetch).toHaveBeenCalled())
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(peak).toBe(3)

      // Draining one slot lets the next queued fetch start, never more than 3.
      for (let round = 0; round < 12; round++) {
        releases.splice(0).forEach((release) => release())
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      expect(peak).toBeLessThanOrEqual(3)
      hooks.forEach((hook) => hook.unmount())
    } finally {
      releases.splice(0).forEach((release) => release())
      if (defaultImpl) orbitFetch.mockImplementation(defaultImpl)
    }
  })

  it('a queued fetch that times out never starts when a slot frees', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const orbitFetch = (await import('../utils/api')).orbitFetch as ReturnType<typeof vi.fn>
    const defaultImpl = orbitFetch.getMockImplementation()
    const releases = new Map<string, () => void>()
    orbitFetch.mockClear()
    orbitFetch.mockImplementation((url: string) => {
      const id = String(url).split('/').pop() || 'x'
      if (id.startsWith('block-')) {
        return new Promise<Response>((resolve) => {
          releases.set(id, () => resolve({
            ok: true,
            status: 200,
            headers: new Headers({ 'Content-Type': 'image/png' }),
            blob: async () => new Blob([id], { type: 'image/png' }),
          } as Response))
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'image/png' }),
        blob: async () => new Blob([id], { type: 'image/png' }),
      } as Response)
    })
    try {
      const blockers = ['block-1', 'block-2', 'block-3'].map((id) =>
        renderHook(() => useObjectImage(id, identity)),
      )
      await waitFor(() => expect(orbitFetch).toHaveBeenCalledTimes(3))

      vi.useFakeTimers()
      const victim = renderHook(() => useObjectImage('queue-victim', identity))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
      expect(victim.result.current.failed).toBe(true)
      vi.useRealTimers()

      orbitFetch.mockClear()
      releases.get('block-1')?.()
      await waitFor(() => expect(blockers[0].result.current.url).toMatch(/^blob:/))
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(orbitFetch).not.toHaveBeenCalledWith('/api/objects/queue-victim', expect.anything(), expect.anything())

      victim.unmount()
      blockers.forEach((hook) => hook.unmount())
    } finally {
      vi.useRealTimers()
      releases.forEach((release) => release())
      if (defaultImpl) orbitFetch.mockImplementation(defaultImpl)
    }
  })
})

describe('useObjectImage blob URL pins', () => {
  it('does not revoke a URL another mounted consumer still uses', async () => {
    const { useObjectImage, evictObjectImage } = await import('./useObjectImage')

    const h1 = renderHook(() => useObjectImage('pin-shared-1', identity))
    await waitFor(() => expect(typeof h1.result.current.url).toBe('string'))
    expect(h1.result.current.url).toMatch(/^blob:/)
    const url = h1.result.current.url as string
    const h2 = renderHook(() => useObjectImage('pin-shared-1', identity))
    await waitFor(() => expect(h2.result.current.url).toBe(url))

    revokeSpy.mockClear()
    evictObjectImage('pin-shared-1')
    expect(revokeSpy).not.toHaveBeenCalledWith(url)
    h1.unmount()
    expect(revokeSpy).not.toHaveBeenCalledWith(url)
    h2.unmount()
    expect(revokeSpy).toHaveBeenCalledWith(url)
  })

  it('revokes the previous URL on replace when unpinned', async () => {
    const { useObjectImage } = await import('./useObjectImage')
    const otherIdentity = { orbitId: 'other', publicKeyHex: 'p2', privateKeyHex: 'k2' }

    const h1 = renderHook(() => useObjectImage('pin-replace-1', identity))
    await waitFor(() => expect(typeof h1.result.current.url).toBe('string'))
    expect(h1.result.current.url).toMatch(/^blob:/)
    const oldUrl = h1.result.current.url as string
    h1.unmount()
    revokeSpy.mockClear()

    const h2 = renderHook(() => useObjectImage('pin-replace-1', otherIdentity))
    await waitFor(() => expect(typeof h2.result.current.url).toBe('string'))
    expect(h2.result.current.url).toMatch(/^blob:/)
    expect(h2.result.current.url).not.toBe(oldUrl)
    expect(revokeSpy).toHaveBeenCalledWith(oldUrl)
    h2.unmount()
  })
})
