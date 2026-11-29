// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import type { MediaThumbState } from '../hooks/useMediaThumb'

const thumbState: MediaThumbState = { url: null, pending: false }
vi.mock('../hooks/useMediaThumb', () => ({
  useMediaThumb: () => thumbState,
}))
const cacheMock = vi.hoisted(() => ({
  warm: null as string | null,
  resolve: (url: string): Promise<string | null> => Promise.resolve(null),
}))
vi.mock('../services/imageCache', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/imageCache')>()
  return {
    ...mod,
    cachedImageFor: () => cacheMock.warm,
    resolveImage: (url: string) => cacheMock.resolve(url),
  }
})

// A controllable decoder for the remote lane of the race. jsdom's Image never
// fires load/error, so without this the race could only settle on its cap.
const probes: FakeImage[] = []
class FakeImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  src = ''
  constructor() { probes.push(this) }
  load() { this.onload?.() }
  error() { this.onerror?.() }
}

import CachedImg from './CachedImg'

beforeEach(() => {
  thumbState.url = null
  thumbState.pending = false
  cacheMock.warm = null
  cacheMock.resolve = () => Promise.resolve(null)
  probes.length = 0
  vi.stubGlobal('Image', FakeImage)
})

describe('CachedImg thumbnails', () => {
  it('asks the main-process route for gmcache media', () => {
    const { container } = render(<CachedImg src="gmcache://f/k.jpg" alt="a" thumb />)
    expect(container.querySelector('img')).toHaveAttribute('src', 'gmcache://thumb/k.jpg')
  })

  it('does not paint the full blob while its thumbnail is generated', () => {
    thumbState.pending = true
    const { container, rerender } = render(<CachedImg src="blob:full" alt="b" thumb />)
    expect(container.querySelector('img')).not.toHaveAttribute('src')

    thumbState.url = 'blob:small'
    thumbState.pending = false
    rerender(<CachedImg src="blob:full" alt="b" thumb />)
    expect(container.querySelector('img')).toHaveAttribute('src', 'blob:small')
  })

  it('drops to the full original when the thumbnail fails', () => {
    thumbState.url = 'blob:small'
    const { container, rerender } = render(<CachedImg src="blob:full" alt="c" thumb />)
    fireEvent.error(container.querySelector('img')!)
    rerender(<CachedImg src="blob:full" alt="c" thumb />)
    expect(container.querySelector('img')).toHaveAttribute('src', 'blob:full')
  })

  it('leaves ordinary consumers on the original source', () => {
    const { container } = render(<CachedImg src="blob:full" alt="d" />)
    expect(container.querySelector('img')).toHaveAttribute('src', 'blob:full')
  })
})

describe('CachedImg asks local storage first, then probes the remote', () => {
  it('paints a warm local copy and never even starts the remote probe', async () => {
    let release!: (url: string | null) => void
    cacheMock.resolve = () => new Promise<string | null>((resolve) => { release = resolve })
    const onError = vi.fn()
    const { container } = render(<CachedImg src="https://hot.example/p.jpg" alt="x" onError={onError} />)
    const img = container.querySelector('img')!

    // The bare hotlink is not mounted while the local lookup is unresolved.
    expect(img).not.toHaveAttribute('src')
    await act(async () => { release('gmcache://f/k.jpg') })
    await waitFor(() => expect(img).toHaveAttribute('src', 'gmcache://f/k.jpg'))
    expect(probes.length).toBe(0)
    expect(onError).not.toHaveBeenCalled()
  })

  it('only probes the remote after local reports a miss, then paints it', async () => {
    let release!: (url: string | null) => void
    cacheMock.resolve = () => new Promise<string | null>((resolve) => { release = resolve })
    const { container } = render(<CachedImg src="https://hot.example/p.jpg" alt="x" />)
    const img = container.querySelector('img')!

    // A fast remote can no longer beat a slow local IPC: no decoder is created
    // until the local lookup has actually reported "no bytes".
    expect(probes.length).toBe(0)
    await act(async () => { release(null) })
    await waitFor(() => expect(probes.length).toBe(1))
    await act(async () => { probes.at(-1)?.load() })
    expect(img).toHaveAttribute('src', 'https://hot.example/p.jpg')
  })

  it('paints this node\'s own /api/objects media on the first frame', () => {
    const { container } = render(<CachedImg src="/api/objects/avatar-uuid-1" alt="avatar" />)
    const src = container.querySelector('img')?.getAttribute('src')
    expect(src).toBeTruthy()
    expect(src).toContain('/api/objects/avatar-uuid-1')
  })

  it('skips the race for a warm session hit', () => {
    cacheMock.warm = 'gmcache://f/warm.jpg'
    const { container } = render(<CachedImg src="https://hot.example/p.jpg" alt="x" />)
    expect(container.querySelector('img')).toHaveAttribute('src', 'gmcache://f/warm.jpg')
  })

  it('ends a hung race with the honest no-image state instead of a spinner', async () => {
    vi.useFakeTimers()
    try {
      cacheMock.resolve = () => new Promise<string | null>(() => {})
      const onError = vi.fn()
      const { container } = render(<CachedImg src="https://hot.example/p.jpg" alt="x" onError={onError} />)
      expect(container.querySelector('img')).not.toHaveAttribute('src')
      await act(async () => { vi.advanceTimersByTime(8_000) })
      expect(container.querySelector('img')).not.toHaveAttribute('src')
      expect(onError).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('never mounts a urn/magnet descriptor as a bare node path', async () => {
    cacheMock.resolve = vi.fn(() => Promise.resolve(null))
    const onError = vi.fn()
    const { container } = render(
      <CachedImg src="urn:sha256:e66d0889-8c2a-4bd3-84d5-a7a29273db0f" alt="x" onError={onError} />,
    )
    expect(container.querySelector('img')).not.toHaveAttribute('src')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(cacheMock.resolve).not.toHaveBeenCalled()
  })
})

describe('CachedImg terminal errors (no broken images)', () => {
  it('calls onError once, stops painting the bad source, and never retries it', async () => {
    const onError = vi.fn()
    const { container } = render(<CachedImg src="https://bad.example/x.jpg" alt="x" onError={onError} />)
    const img = container.querySelector('img')!
    await waitFor(() => expect(probes.length).toBe(1))
    await act(async () => { probes.at(-1)?.error() })

    expect(onError).toHaveBeenCalledTimes(1)
    // The broken url was never painted, so no broken-image icon appears.
    expect(img).not.toHaveAttribute('src')

    fireEvent.error(img)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('uses a non-broken fallback once instead of the dead source', async () => {
    const onError = vi.fn()
    const { container } = render(
      <CachedImg src="https://bad.example/x.jpg" alt="x" fallbackSrc="data:image/svg+xml,<svg/>" onError={onError} />,
    )
    const img = container.querySelector('img')!
    await waitFor(() => expect(probes.length).toBe(1))
    await act(async () => { probes.at(-1)?.error() })
    expect(onError).not.toHaveBeenCalled()
    expect(img).toHaveAttribute('src', 'data:image/svg+xml,<svg/>')

    // The fallback fails too: terminal, no broken icon, one honest onError.
    fireEvent.error(img)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(img).not.toHaveAttribute('src')
  })
})
