import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PREFETCH_AHEAD, PREFETCH_BACK, PREFETCH_MAX_URLS, clearImageCache, devFetchable,
  firstValidImage, imageCacheStats, isCacheAvailable, prefetchImages, prefetchWindow,
  resolveImage, resolveImageNow, _test,
} from './imageCache'

afterEach(() => {
  vi.unstubAllGlobals()
  _test.resetSessionCache()
})

describe('imageCache (no backends)', () => {
  it('falls through to the remote URL when nothing is available', async () => {
    vi.stubGlobal('window', undefined)
    vi.stubGlobal('indexedDB', undefined)
    await expect(resolveImage('https://x/1.png')).resolves.toBe('https://x/1.png')
  })

  it('prefetch never throws', () => {
    vi.stubGlobal('window', undefined)
    vi.stubGlobal('indexedDB', undefined)
    expect(() => prefetchImages(['https://x/1.png', 'https://x/2.png'])).not.toThrow()
  })

  it('bounds concurrent prefetch so a sweep cannot starve the on-demand path', async () => {
    // A queue update can produce 27 prefetches at once. Firing them all
    // straight at the IPC bridge means the picture the player is actually
    // waiting on queues behind 26 speculative ones.
    let inFlight = 0
    let peak = 0
    const release: Array<() => void> = []
    const cacheImage = vi.fn(
      () =>
        new Promise<{ local: string | null }>((r) => {
          inFlight++
          peak = Math.max(peak, inFlight)
          release.push(() => {
            inFlight--
            r({ local: null })
          })
        }),
    )
    vi.stubGlobal('window', { gmatch: { cacheImage } })

    const urls = Array.from({ length: 12 }, (_, i) => `https://x/${i}.png`)
    prefetchImages(urls, 12)
    // Only the bounded number start immediately.
    await Promise.resolve()
    expect(peak).toBeLessThanOrEqual(2)

    // Draining lets the rest through.
    for (let i = 0; i < 40 && release.length; i++) {
      const next = release.shift()
      next?.()
      await new Promise((r) => setTimeout(r, 0))
    }
    await new Promise((r) => setTimeout(r, 20))
    expect(cacheImage).toHaveBeenCalledTimes(12)
    expect(peak).toBeLessThanOrEqual(2)
  })

  it('prefetch caches bytes without eagerly decoding full-size bitmaps', async () => {
    // The 5-up/5-down window must warm BYTES for instant skip/back. Decoding
    // every prefetched picture pinned full-size bitmaps for the whole session.
    const decoded: string[] = []
    class SpyImage {
      decoding = ''
      set src(value: string) { decoded.push(value) }
    }
    vi.stubGlobal('Image', SpyImage)
    const cacheImage = vi.fn(async () => ({ local: 'gmcache://f/a.png' }))
    vi.stubGlobal('window', { gmatch: { cacheImage } })

    prefetchImages(['https://x/a.png'], 1)
    await new Promise((r) => setTimeout(r, 20))
    expect(cacheImage).toHaveBeenCalledTimes(1)
    expect(decoded).toEqual([])
  })

  it('resolveImageNow bypasses the prefetch queue', async () => {
    // The current picture must never wait behind speculative fetches. Only
    // the PREFETCH urls hang here; the urgent one answers immediately, which
    // is the whole claim being tested.
    const hold: Array<() => void> = []
    const cacheImage = vi.fn((url: string) => {
      if (url.endsWith('urgent.png')) return Promise.resolve({ local: 'gmcache://now.png' })
      return new Promise<{ local: string | null }>((r) => hold.push(() => r({ local: null })))
    })
    vi.stubGlobal('window', { gmatch: { cacheImage } })

    // Occupy both background lanes.
    prefetchImages(['https://x/a.png', 'https://x/b.png', 'https://x/c.png'], 3)
    await new Promise((r) => setTimeout(r, 0))
    expect(hold.length).toBeGreaterThan(0)

    // Even with both lanes busy, the on-demand resolve returns immediately.
    await expect(resolveImageNow('https://x/urgent.png')).resolves.toBe('gmcache://now.png')
    for (const h of hold) h()
  })

  it('dedupes a URL that is already being prefetched', async () => {
    const cacheImage = vi.fn(() => new Promise<{ local: string | null }>(() => {}))
    vi.stubGlobal('window', { gmatch: { cacheImage } })
    prefetchImages(['https://x/1.png'], 1)
    await Promise.resolve()
    prefetchImages(['https://x/1.png'], 1)
    await Promise.resolve()
    expect(cacheImage).toHaveBeenCalledTimes(1)
  })

  it('stats report no backend, clear is a no-op', async () => {
    vi.stubGlobal('window', undefined)
    vi.stubGlobal('indexedDB', undefined)
    await expect(imageCacheStats()).resolves.toEqual({ files: 0, bytes: 0, backend: 'none' })
    expect(isCacheAvailable()).toBe(false)
    await expect(clearImageCache()).resolves.toEqual({ files: 0, bytes: 0, backend: 'disk' })
  })

  it('reveals a bridge-less browser dev build so the viewer can say so', () => {
    vi.stubGlobal('window', { gmatch: {} })
    expect(isCacheAvailable()).toBe(false)
    vi.stubGlobal('window', { gmatch: { cacheList: vi.fn(async () => ({ items: [] })) } })
    expect(isCacheAvailable()).toBe(true)
  })

  it('Clear invokes the preload clearCache method wired to cache:clear', async () => {
    // preload.cjs: clearCache: () => ipcRenderer.invoke('cache:clear'). The
    // renderer can only reach that channel through this bridge method, so a
    // Clear button that does not call it is a dead control.
    const clearCache = vi.fn(async () => ({ files: 0, bytes: 0 }))
    vi.stubGlobal('window', { gmatch: { clearCache } })
    await clearImageCache()
    expect(clearCache).toHaveBeenCalledTimes(1)
  })

  it('uses the Electron memory bridge when present', async () => {
    const cacheImage = vi.fn().mockResolvedValue({ local: 'gmcache://f/abc.png' })
    vi.stubGlobal('window', { gmatch: { cacheImage } })
    await expect(resolveImage('https://x/1.png')).resolves.toBe('gmcache://f/abc.png')
    expect(cacheImage).toHaveBeenCalledWith('https://x/1.png')
  })

  it('falls back to remote when the bridge misses', async () => {
    const cacheImage = vi.fn().mockResolvedValue({ local: null })
    const cacheStats = vi.fn().mockResolvedValue({ files: 3, bytes: 42 })
    vi.stubGlobal('window', { gmatch: { cacheImage, cacheStats } })
    await expect(resolveImage('https://x/1.png')).resolves.toBe('https://x/1.png')
    await expect(imageCacheStats()).resolves.toEqual({ files: 3, bytes: 42, backend: 'disk' })
  })
})

describe('firstValidImage (local bytes first, remote only on a miss)', () => {
  it('a warm local copy always wins over a fast remote', async () => {
    await expect(firstValidImage([
      async () => 'gmcache://warm.jpg',
      async () => 'https://cdn.test/remote.jpg',
    ])).resolves.toBe('gmcache://warm.jpg')
  })

  it('does not even start the remote lane until a slow local IPC reports a miss', async () => {
    let releaseLocal!: (url: string | null) => void
    const localLane = new Promise<string | null>((r) => { releaseLocal = r })
    const remote = vi.fn(async () => 'https://cdn.test/remote.jpg')
    const chain = firstValidImage([() => localLane, remote])
    await Promise.resolve()
    // The remote hotlink is NOT racing here: a slow local lookup must get the
    // chance to win before any network work is started.
    expect(remote).not.toHaveBeenCalled()
    releaseLocal('gmcache://warm.jpg')
    await expect(chain).resolves.toBe('gmcache://warm.jpg')
    expect(remote).not.toHaveBeenCalled()
  })

  it('does not let a fast empty answer beat a slower valid one', async () => {
    let slow!: (url: string | null) => void
    const slowP = new Promise<string | null>((r) => { slow = r })
    const race = firstValidImage([async () => null, () => slowP])
    slow('gmcache://bytes.jpg')
    await expect(race).resolves.toBe('gmcache://bytes.jpg')
  })

  it('only reports no-image when BOTH lanes failed', async () => {
    await expect(firstValidImage([
      async () => null,
      async () => { throw new Error('host rejected hotlink') },
    ])).resolves.toBeNull()
  })

  it('a hard cap ends a hung lane instead of spinning forever', async () => {
    vi.useFakeTimers()
    try {
      let finished: string | null | undefined
      void firstValidImage([() => new Promise<string | null>(() => {})], { capMs: 8_000 })
        .then((url) => { finished = url })
      vi.advanceTimersByTime(8_000)
      await Promise.resolve()
      await Promise.resolve()
      expect(finished).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('prefetchWindow (deduped, ~10 ahead / ~5 back, bounded)', () => {
  it('keeps the current picture and grid first, then 10 ahead and 5 back', () => {
    const post = (id: string) => ({ url: `https://x/${id}.jpg`, preview: `https://x/${id}-p.jpg` })
    const urls = prefetchWindow({
      current: post('now'),
      grid: [{ post: post('cell') }],
      queue: Array.from({ length: 3 }, (_, i) => post(`ahead-${i}`)),
      past: Array.from({ length: 8 }, (_, i) => post(`back-${i}`)),
    })
    expect(urls[0]).toBe('https://x/now.jpg')
    expect(urls[1]).toBe('https://x/now-p.jpg')
    expect(urls).toContain('https://x/ahead-2.jpg')
    expect(urls).not.toContain('https://x/ahead-3.jpg')
    // Only ~5 back foes are considered (url+preview each), before the cap.
    expect(urls).toContain('https://x/back-7.jpg')
    expect(urls).not.toContain('https://x/back-2.jpg')
    expect(new Set(urls).size).toBe(urls.length)

    // A huge queue is capped so one prefetch sweep cannot flood the lane.
    const capped = prefetchWindow({
      queue: Array.from({ length: 30 }, (_, i) => post(`many-${i}`)),
    })
    // Ten foes ahead (url+preview each) is already bounded below the cap.
    expect(capped.length).toBe(PREFETCH_AHEAD * 2)
    expect(capped.length).toBeLessThanOrEqual(PREFETCH_MAX_URLS)
  })

  it('dedupes a url shared by the head, a grid square and the queue', () => {
    const urls = prefetchWindow({
      current: { url: 'https://x/same.jpg' },
      grid: [{ post: { url: 'https://x/same.jpg' } }],
      queue: [{ url: 'https://x/same.jpg' }],
    })
    expect(urls).toEqual(['https://x/same.jpg'])
  })

  it('exposes the window bounds', () => {
    expect(PREFETCH_AHEAD).toBe(10)
    expect(PREFETCH_BACK).toBe(5)
  })
})

describe('devFetchable (vite-dev same-origin bytes)', () => {
  it('maps known image hosts to local proxies', () => {
    expect(devFetchable('https://tbib.org/images/1/a.jpg')).toBe('/booru/tbib/images/1/a.jpg')
    expect(devFetchable('https://xbooru.com/images/2/b.png')).toBe('/booru/xbooru/images/2/b.png')
    expect(devFetchable('https://img.xbooru.com/images/235/f58df51bba880e6f880c14ec46c87401.jpeg')).toBe(
      '/px?u=https%3A%2F%2Fimg.xbooru.com%2Fimages%2F235%2Ff58df51bba880e6f880c14ec46c87401.jpeg'
    )
    expect(devFetchable('https://media.redgifs.com/Foo.mp4')).toBe('/rg-media/Foo.mp4')
    expect(devFetchable('https://m11.imhentai.xxx/1728478/1.jpg')).toBe(
      '/px?u=https%3A%2F%2Fm11.imhentai.xxx%2F1728478%2F1.jpg',
    )
    // yande.re 302s to files.yande.re — /px follows server-side (vite proxy passes the 302 to the browser, which dies on CORS)
    expect(devFetchable('https://yande.re/image/abc/x.jpg')).toBe('/px?u=https%3A%2F%2Fyande.re%2Fimage%2Fabc%2Fx.jpg')
    expect(devFetchable('https://files.yande.re/image/abc/x.jpg')).toBe(
      '/px?u=https%3A%2F%2Ffiles.yande.re%2Fimage%2Fabc%2Fx.jpg',
    )
  })

  it('null for unknown hosts and junk', () => {
    expect(devFetchable('https://x/1.png')).toBeNull()
    expect(devFetchable('not a url')).toBeNull()
  })
})
