// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

// Signed objects render from a fetched blob; the placeholder must not claim
// "No preview" while that fetch is simply still in flight (T-W3).
const hookState = {
  url: null as string | null,
  failed: false,
  isVideo: false,
  isLink: false,
  linkUrl: null as string | null,
  awaitingSeeder: false,
}
// Records the cardId the component hands to the hook. The point of the
// objectId-only and bare-uuid cases is whether the id REACHES the signed
// fetch at all — the blank placeholder looks identical either way.
const rec = { cardId: null as string | null }
vi.mock('../hooks/useObjectImage', () => ({
  useObjectImage: (cardId: string | null) => {
    rec.cardId = cardId
    return hookState
  },
}))
vi.mock('../services/vault', () => ({
  useVaultUrl: () => null,
  // ONE lookup drives both the URL and the reveal gate. The vault is off in
  // these tests, so the lookup is settled with no local copy from the start.
  useVaultLookup: () => ({ local: null, settled: true }),
  useVaultHttpUrls: () => ({}),
  vaultGet: async () => null,
  vaultOptIn: () => false,
}))

import { ObjectImage } from './ObjectImage'

const identity = { orbitId: 'me', publicKeyHex: 'p', privateKeyHex: 'k' }

beforeEach(() => {
  hookState.url = null
  hookState.failed = false
  hookState.awaitingSeeder = false
})

describe('ObjectImage placeholder (T-W3)', () => {
  it('does not flash "No preview" while a signed image is still loading', () => {
    render(<ObjectImage contentUrl="/api/objects/abc" identity={identity} />)
    expect(screen.queryByText('No preview')).toBeNull()
  })

  it('keeps a 40-hex legacy content address resolvable (not hidden as unavailable)', () => {
    const hash = 'a'.repeat(40)
    const { container } = render(
      <ObjectImage contentUrl={`urn:sha256:${hash}`} contentHash={hash} identity={identity} hideUnavailable />,
    )
    expect(container.firstChild).not.toBeNull()
  })

  it('shows "No preview" only once the signed fetch has failed', () => {
    hookState.failed = true
    render(<ObjectImage contentUrl="/api/objects/abc" identity={identity} />)
    expect(screen.getByText('No preview')).toBeInTheDocument()
  })

  it('replaces "Waiting for poster…" with an honest miss on first paint', () => {
    // A bounded ladder reports the terminal miss in the same commit — no
    // waiting strip that persists for 8s and then disappears tile by tile.
    hookState.failed = true
    hookState.awaitingSeeder = true
    render(<ObjectImage contentUrl="/api/objects/abc" identity={identity} />)
    expect(screen.queryByText('Waiting for poster…')).toBeNull()
    expect(screen.getByText('No preview')).toBeInTheDocument()
  })

  it('renders the fetched blob once the signed image resolves', () => {
    hookState.url = 'blob:resolved'
    render(<ObjectImage contentUrl="/api/objects/abc" identity={identity} alt="shot" />)
    expect(screen.getByAltText('shot')).toHaveAttribute('src', 'blob:resolved')
  })

  it('feeds the objectId to the signed fetch when contentUrl is empty (T-W3b)', () => {
    rec.cardId = null
    render(<ObjectImage objectId="abc-123" identity={identity} />)
    expect(rec.cardId).toBe('abc-123')
  })

  it('treats a bare uuid contentUrl as signed object media, never a raw img src (T-W3c)', () => {
    const uuid = 'e66d0889-8c2a-4bd3-84d5-a7a29273db0f'
    rec.cardId = null
    hookState.url = null
    hookState.failed = false
    const { container } = render(<ObjectImage contentUrl={uuid} identity={identity} />)
    // A raw <img> would carry the unauthenticated /api/objects/<uuid> url.
    expect(container.querySelector('img')).toBeNull()
    expect(rec.cardId).toBe(uuid)
  })

  it('does not apply crossOrigin="anonymous" on direct external images', () => {
    const { container } = render(<ObjectImage contentUrl="https://cdn.example.com/art.jpg" identity={identity} alt="art" />)
    const img = container.querySelector('img')
    expect(img).toBeInTheDocument()
    expect(img).not.toHaveAttribute('crossorigin')
  })

  it('clears a stale load error when media resolves to a different local URL', async () => {
    const { container, rerender } = render(<ObjectImage contentUrl="https://cdn.example.com/first.jpg" identity={identity} />)
    fireEvent.error(container.querySelector('img')!)
    expect(screen.getByText('Image unavailable')).toBeInTheDocument()
    rerender(<ObjectImage contentUrl="gmcache://f/recovered.jpg" identity={identity} />)
    await waitFor(() => expect(container.querySelector('img')).toBeInTheDocument())
  })

  it('hides component cleanly when hideUnavailable is true and image failed', () => {
    hookState.failed = true
    const { container } = render(
      <ObjectImage contentUrl="/api/objects/missing" identity={identity} hideUnavailable />
    )
    expect(screen.queryByText('No preview')).toBeNull()
    expect(container.firstChild).toBeNull()
  })

  it('says "No preview" (never an endless "Loading media...") for a descriptor with no id', () => {
    rec.cardId = null
    // A magnet is a descriptor, not an id: there is nothing to request, so
    // the tile must state the terminal truth instead of spinning forever.
    const { container } = render(
      <ObjectImage contentUrl="magnet:?xt=urn:btih:abc123def456" identity={identity} />
    )
    expect(screen.getByText('No preview')).toBeInTheDocument()
    expect(screen.queryByText('Loading media...')).toBeNull()
    expect(rec.cardId).toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  it('addresses the node local copy by the id inside a urn:sha256 descriptor', () => {
    const uuid = 'e66d0889-8c2a-4bd3-84d5-a7a29273db0f'
    rec.cardId = null
    render(<ObjectImage contentUrl={`urn:sha256:${uuid}`} identity={identity} />)
    // The urn carries the canonical object id; the raw urn is not requestable.
    expect(rec.cardId).toBe(uuid)
  })

  it('treats a bare content hash as signed media, never a raw /api/objects img', () => {
    // A DM card / poster may arrive as the sha256 itself. resolveMediaUrl
    // would turn it into /api/objects/<hash> — a doomed request on a node
    // that does not hold the row, and a broken <img>. The signed ladder owns it.
    rec.cardId = null
    const { container } = render(
      <ObjectImage contentUrl={'a'.repeat(64)} identity={identity} alt="card" />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(rec.cardId).toBe('a'.repeat(64))
  })

  it('addresses a sha256-hex urn by its hex object id', () => {
    const hex = 'a'.repeat(64)
    rec.cardId = null
    render(<ObjectImage contentUrl={`urn:sha256:${hex}`} identity={identity} />)
    expect(rec.cardId).toBe(hex)
  })
})

describe('ObjectImage availability is immediate, never staged', () => {
  it('keeps a zero-height mounted ref while a signed fetch is in flight', () => {
    // ChatMedia relies on this branch: no empty strip, but the element stays
    // mounted so a late peer / resumed transfer can promote it in place.
    const gone = vi.fn()
    const { container } = render(
      <ObjectImage contentUrl="/api/objects/pending" identity={identity} hideUnavailable onMediaUnavailable={gone} />,
    )
    expect(screen.queryByText('Loading media...')).toBeNull()
    expect(container.querySelector('.h-0')).not.toBeNull()
    expect(gone).not.toHaveBeenCalled()
  })

  it('reports a terminal miss on FIRST paint — no waiting strip, no 8s timer', () => {
    // The user sees rows vanish one-by-one when every tile starts its own
    // availability clock. The decision must be deterministic and immediate.
    hookState.failed = true
    hookState.awaitingSeeder = true
    const unavailable = vi.fn()
    render(
      <ObjectImage contentUrl="urn:sha256:poster-hash" identity={identity} onMediaUnavailable={unavailable} />,
    )
    expect(screen.queryByText('Waiting for poster…')).toBeNull()
    expect(screen.getByText('No preview')).toBeInTheDocument()
    expect(unavailable).toHaveBeenCalledTimes(1)
  })

  it('hides a dead DM attachment immediately — no broken img, no empty strip', () => {
    hookState.failed = true
    const { container } = render(
      <ObjectImage contentUrl="magnet:?xt=urn:btih:abc" identity={identity} hideUnavailable alt="dm" />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(screen.queryByText('No preview')).toBeNull()
    // Pending tiles keep the zero-height mounted ref (asserted above) — a
    // terminally failed descriptor is simply absent, never a visible stub.
  })
})

describe('ObjectImage non-default availability budget', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('reports the miss once when a non-default budget expires with no bytes', () => {
    const unavailable = vi.fn()
    render(
      <ObjectImage
        contentUrl="/api/objects/pending"
        identity={identity}
        unavailableTimeoutMs={8000}
        onMediaUnavailable={unavailable}
      />,
    )
    expect(unavailable).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(7999) })
    expect(unavailable).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(unavailable).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(20000) })
    expect(unavailable).toHaveBeenCalledTimes(1)
  })

  it('keeps the default path immediate — no budget clock to wait on', () => {
    hookState.failed = true
    const unavailable = vi.fn()
    render(<ObjectImage contentUrl="/api/objects/dead" identity={identity} onMediaUnavailable={unavailable} />)
    expect(unavailable).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(20000) })
    expect(unavailable).toHaveBeenCalledTimes(1)
  })
})
