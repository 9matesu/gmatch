import { describe, it, expect, vi, beforeEach } from 'vitest'
import { detectMailMode, staticMailMode, cachedMailMode, _resetMailModeCache } from './mail-mode'

function fetchReturning(status: number) {
  return vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch
}

beforeEach(() => _resetMailModeCache())

describe('courier-mode detection', () => {
  it('404 on /api/pm (inbox route deleted, v1.2.4+) means courier', async () => {
    expect(await detectMailMode('http://site.test', fetchReturning(404))).toBe('courier')
    expect(cachedMailMode('http://site.test/')).toBe('courier')
  })

  it('OLD node still mounting /api/pm (401/200/403) keeps the legacy inbox', async () => {
    for (const status of [200, 401, 403]) {
      _resetMailModeCache()
      expect(await detectMailMode('http://host.test', fetchReturning(status))).toBe('legacy')
    }
  })

  it('network failure falls back to courier (the only mail path on current nodes)', async () => {
    const boom = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch
    expect(await detectMailMode('http://down.test', boom)).toBe('courier')
  })

  it('result is cached after a successful probe', async () => {
    const f = fetchReturning(404)
    await detectMailMode('http://site.test', f)
    await detectMailMode('http://site.test', fetchReturning(200))
    expect(cachedMailMode('http://site.test')).toBe('courier')
  })

  it('concurrent detects share one request', async () => {
    const slowFn = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20))
      return new Response('{}', { status: 401 })
    }) as unknown as typeof fetch
    const [a, b] = await Promise.all([
      detectMailMode('http://x.test', slowFn),
      detectMailMode('http://x.test', slowFn),
    ])
    expect(a).toBe('legacy')
    expect(b).toBe('legacy')
    expect(slowFn).toHaveBeenCalledTimes(1)
  })

  it('the retired Pages origin is NOT special-cased — it goes to the wire like any other host', async () => {
    // The Pages origin used to run the blind courier. It is a STATIC release
    // page now: there is no mailbox behind it. Short-circuiting it as a
    // courier claimed a service that does not exist, so it is probed like
    // anything else (and a stale pointer to it is dropped upstream).
    const fetchFn = vi.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch
    expect(await detectMailMode('https://gmatch.pages.dev', fetchFn)).toBe('courier')
    expect(await detectMailMode('https://preview.gmatch.pages.dev/', fetchFn)).toBe('courier')
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('loopback (bundled sidecar / dev node) is courier without probing', async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch
    for (const base of ['http://127.0.0.1:8790', 'http://localhost:8790']) {
      _resetMailModeCache()
      expect(await detectMailMode(base, fetchFn)).toBe('courier')
      expect(staticMailMode(base)).toBe('courier')
    }
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('a bare/relative base is courier without probing (dev proxy fronts the bundled current-code sidecar)', async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch
    expect(staticMailMode('')).toBe('courier')
    expect(await detectMailMode('', fetchFn)).toBe('courier')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('an unknown remote host still goes to the wire', async () => {
    expect(staticMailMode('http://node.example')).toBeUndefined()
    expect(await detectMailMode('http://node.example', fetchReturning(404))).toBe('courier')
  })
})
