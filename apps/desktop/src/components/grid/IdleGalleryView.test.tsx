// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import IdleGalleryView, { resolveGalleryTileUrl } from './IdleGalleryView'
import { useGame } from '../../game/store'
import type { GalleryImage } from '../../game/types'
import { ensurePermanentMedia } from '../../utils/mediaVault'

vi.mock('../../utils/mediaVault', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../utils/mediaVault')>()
  return { ...mod, ensurePermanentMedia: vi.fn(async () => ({ state: 'permanent' as const, ref: 'a'.repeat(64), via: 'vault' as const, reused: false })) }
})

vi.mock('../../utils/p2pSwarm', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../utils/p2pSwarm')>()
  return { ...mod, getLocalObject: vi.fn(async () => null) }
})

let vaultMap: Record<string, string> = {}
let vaultHttpMap: Record<string, string> = {}
vi.mock('../../services/vault', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/vault')>()
  return {
    ...mod,
    useVaultUrls: () => vaultMap,
    // The gallery reads the PER-MOUNT settled set: a url is only "settled"
    // once THIS mount's lookup answered. The mock answers immediately, so
    // every requested url is settled from the first render.
    useVaultUrlLookups: (urls: Array<string | null | undefined>) => ({
      urls: vaultMap,
      settled: new Set((urls ?? []).filter((u): u is string => !!u)),
    }),
    useVaultUrl: () => null,
    useVaultHttpUrls: () => vaultHttpMap,
  }
})

// Ownership spies only: resolution stays real, so the tests assert when the
// component claims/releases a minted URL (the semantics live in keepsake.test).
vi.mock('../../services/keepsake', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/keepsake')>()
  return {
    ...mod,
    releaseLocalUrl: vi.fn(),
    retainLocalUrl: vi.fn(),
    persistKeepsake: vi.fn(async () => ({ status: 'failed' as const, reason: 'no-bridge' })),
  }
})

function makeGalleryImages(count: number): GalleryImage[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `img-${i + 1}`,
    url: `https://example.com/img-${i + 1}.jpg`,
    tags: [i % 2 === 0 ? 'blonde' : 'brunette', `tag-${i + 1}`],
    rarityBase: i + 1,
    clicks: i * 5,
    rarity: i > 15 ? 'Diamond' : i > 8 ? 'Gold' : 'Common',
    kind: i === 3 ? 'video' : 'image',
    boughtAt: 1000 + i,
  }))
}

describe('IdleGalleryView', () => {
  beforeEach(async () => {
    vi.restoreAllMocks()
    vaultMap = {}
    vaultHttpMap = {}
    const { persistKeepsake } = await import('../../services/keepsake')
    vi.mocked(persistKeepsake).mockImplementation(async () => ({ status: 'failed', reason: 'no-bridge' }))
    useGame.setState({
      gallery: [],
      backgroundUrl: null,
    })
  })

  // FIRST on purpose: the gallery's boot repair runs once per module/session,
  // so this is the only test where the repair can overlap a manual view.
  it('persists one viewed keep exactly once when boot repair is still running', async () => {
    const hash = 'a'.repeat(64)
    type Permanent = Awaited<ReturnType<typeof ensurePermanentMedia>>
    let finish: (r: Permanent) => void = () => {}
    const gate = new Promise<Permanent>((res) => { finish = res })
    const { persistKeepsake } = await import('../../services/keepsake')
    vi.mocked(persistKeepsake).mockClear()
    vi.mocked(ensurePermanentMedia).mockImplementation(() => gate)
    const img: GalleryImage = {
      id: 'k-once', url: 'https://example.com/clip.mp4', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'video', saveState: 'failed',
    }
    useGame.setState({ gallery: [img] })
    const g = window as unknown as { gmatch?: unknown }
    const prevBridge = g.gmatch
    g.gmatch = { vaultPin: async () => null }
    vi.mocked(ensurePermanentMedia).mockClear()
    try {
      render(<IdleGalleryView />)
      await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])
      // Only boot repair may have started the pin while it was in flight.
      expect(ensurePermanentMedia).toHaveBeenCalledTimes(1)
      expect(persistKeepsake).not.toHaveBeenCalled()
      await act(async () => {
        finish({ state: 'permanent', ref: hash, via: 'vault', reused: false })
      })
      await waitFor(() => expect(useGame.getState().gallery[0].saveState).toBe('persisted'))
      // The viewer does not re-pin the keep once the repair lands.
      expect(ensurePermanentMedia).toHaveBeenCalledTimes(1)
      expect(persistKeepsake).not.toHaveBeenCalled()
    } finally {
      g.gmatch = prevBridge
    }
  })

  it('renders empty state when gallery has no items', () => {
    render(<IdleGalleryView />)
    expect(screen.getByText(/no keepsakes yet/i)).toBeInTheDocument()
  })

  it('paginates gallery at max 18 items per page', async () => {
    const images = makeGalleryImages(25)
    useGame.setState({ gallery: images })

    render(<IdleGalleryView />)

    // Header shows total count
    expect(screen.getByText(/Gallery \(25\)/i)).toBeInTheDocument()

    // Footer shows Page 1 of 2
    expect(screen.getByText(/of 2/i)).toBeInTheDocument()

    // Buttons for 18 keepsakes are rendered on page 1
    const viewButtons = screen.getAllByRole('button', { name: /^View /i })
    expect(viewButtons.length).toBe(18)

    // Navigate to page 2
    const nextBtn = screen.getByRole('button', { name: /Next →/i })
    await userEvent.click(nextBtn)

    expect(screen.getByText(/of 2/i)).toBeInTheDocument()
    const page2Buttons = screen.getAllByRole('button', { name: /^View /i })
    expect(page2Buttons.length).toBe(7)

    // Navigate back to page 1
    const prevBtn = screen.getByRole('button', { name: /← Prev/i })
    await userEvent.click(prevBtn)
    expect(screen.getByText(/of 2/i)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^View /i }).length).toBe(18)
  })

  it('filters by search text and resets page to 0', async () => {
    const images = makeGalleryImages(25)
    useGame.setState({ gallery: images })

    render(<IdleGalleryView />)

    const searchInput = screen.getByPlaceholderText(/Filter gallery…/i)
    await userEvent.type(searchInput, 'tag-25')

    // Only tag-25 should match
    expect(screen.getAllByRole('button', { name: /^View /i }).length).toBe(1)
    expect(screen.queryByRole('button', { name: /Next →/i })).not.toBeInTheDocument()
  })

  it('filters by media type (image vs video)', async () => {
    const images = makeGalleryImages(10) // img-4 is video
    useGame.setState({ gallery: images })

    render(<IdleGalleryView />)

    const videoFilterBtn = screen.getByRole('tab', { name: /^Videos$/i })
    await userEvent.click(videoFilterBtn)

    const videoItems = screen.getAllByRole('button', { name: /^View /i })
    expect(videoItems.length).toBe(1)

    const imageFilterBtn = screen.getByRole('tab', { name: /^Images$/i })
    await userEvent.click(imageFilterBtn)

    const imageItems = screen.getAllByRole('button', { name: /^View /i })
    expect(imageItems.length).toBe(9)
  })

  it('filters by tag pills and allows clearing', async () => {
    const images = makeGalleryImages(10) // half blonde, half brunette
    useGame.setState({ gallery: images })

    render(<IdleGalleryView />)

    const blondePill = screen.getByRole('button', { name: /^blonde/i })
    await userEvent.click(blondePill)

    // Should only show 5 blonde items
    expect(screen.getAllByRole('button', { name: /^View /i }).length).toBe(5)

    // Clear tag button
    const clearBtn = screen.getByRole('button', { name: /clear \(1\)/i })
    await userEvent.click(clearBtn)

    // Resets to all 10 items
    expect(screen.getAllByRole('button', { name: /^View /i }).length).toBe(10)
  })

  it('handles batch selection, select-all on page, delete, and escape key', async () => {
    const images = makeGalleryImages(20)
    useGame.setState({ gallery: images })
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    render(<IdleGalleryView />)

    // Click select-all on page
    const selectAllBtn = screen.getByRole('button', { name: /Select all on page/i })
    await userEvent.click(selectAllBtn)

    // Batch bar shows 18 selected (page 1 has 18 items)
    expect(screen.getByText(/18 selected/i)).toBeInTheDocument()

    // Press Escape to clear
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText(/18 selected/i)).not.toBeInTheDocument()

    // Select single item via checkbox
    const selectCheckbox = screen.getAllByLabelText(/Select image/i)[0]
    await userEvent.click(selectCheckbox)
    expect(screen.getByText(/^1 selected/i)).toBeInTheDocument()

    // Batch delete
    const deleteBtn = screen.getByRole('button', { name: /^Delete$/i })
    await userEvent.click(deleteBtn)

    // Gallery should have 19 items left
    expect(useGame.getState().gallery.length).toBe(19)
    expect(screen.getByText(/Gallery \(19\)/i)).toBeInTheDocument()
  })

  it('supports reposting to feed and adding to story from tiles and viewer modal', async () => {
    const images = makeGalleryImages(5)
    useGame.setState({ gallery: images })

    const onRepost = vi.fn()
    const onAddToStory = vi.fn()
    const onCreateCard = vi.fn()

    render(
      <IdleGalleryView
        onRepostImage={onRepost}
        onAddToStory={onAddToStory}
        onCreateCard={onCreateCard}
      />
    )

    // The tile menu is the shared context menu now: it asks through the
    // bridge, and the gallery runs the action against its own store.
    const last = images[images.length - 1]
    window.dispatchEvent(new CustomEvent('gmatch:gallery-action', { detail: { action: 'repost', keepsakeId: last.id } }))
    expect(onRepost).toHaveBeenCalledTimes(1)
    expect(onRepost).toHaveBeenCalledWith(expect.objectContaining({ url: last.url }))

    window.dispatchEvent(new CustomEvent('gmatch:gallery-action', { detail: { action: 'story', keepsakeId: last.id } }))
    expect(onAddToStory).toHaveBeenCalledTimes(1)

    // Click on thumbnail to open viewer modal
    const tileBtn = screen.getAllByRole('button', { name: /^View /i })[0]
    await userEvent.click(tileBtn)

    // In modal, action bar buttons are rendered
    const modalRepostBtn = screen.getByRole('button', { name: /^Repost$/i })
    await userEvent.click(modalRepostBtn)
    expect(onRepost).toHaveBeenCalledTimes(2)

    const modalStoryBtn = screen.getByRole('button', { name: /^Story$/i })
    await userEvent.click(modalStoryBtn)
    expect(onAddToStory).toHaveBeenCalledTimes(2)

    const modalCardBtn = screen.getByRole('button', { name: /^Card$/i })
    await userEvent.click(modalCardBtn)
    expect(onCreateCard).toHaveBeenCalledTimes(1)
  })

  it('forwards verified local bytes and the clicker flag to the card forge', async () => {
    const img: GalleryImage = {
      id: 'k-clicker', url: 'https://booru.example/foe.jpg', tags: ['hentai'], rarityBase: 1,
      clicks: 1, rarity: 'Common', boughtAt: 1, kind: 'image', saveState: 'persisted',
    }
    vaultMap[img.url] = 'vault://f/abc.jpg'
    useGame.setState({ gallery: [img] })
    const onCreateCard = vi.fn()
    render(<IdleGalleryView onCreateCard={onCreateCard} />)

    // Context menu action on a tile.
    window.dispatchEvent(new CustomEvent('gmatch:gallery-action', { detail: { action: 'card', keepsakeId: img.id } }))
    expect(onCreateCard).toHaveBeenCalledWith(expect.objectContaining({ url: 'vault://f/abc.jpg', clicker: true }))

    // Viewer's Card button takes the same honest path.
    await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])
    await userEvent.click(screen.getByRole('button', { name: /^Card$/i }))
    expect(onCreateCard).toHaveBeenCalledTimes(2)
    expect(onCreateCard).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'vault://f/abc.jpg', clicker: true }))
  })

  it('carries video kind + mime when reposting a video keepsake', async () => {
    // jsdom has no media playback: stub play() so the viewer video mounts.
    const playStub = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.HTMLMediaElement.prototype, 'play', {
      configurable: true,
      writable: true,
      value: playStub,
    });
    const images = makeGalleryImages(5) // img-4 is video
    useGame.setState({ gallery: images })

    const onRepost = vi.fn()
    render(<IdleGalleryView onRepostImage={onRepost} />)

    // Open the viewer on the video tile (img-4 renders 2nd in desc order) and hit Repost there.
    const tileBtns = screen.getAllByRole('button', { name: /^View /i })
    await userEvent.click(tileBtns[1])
    const modalRepostBtn = screen.getByRole('button', { name: /^Repost$/i })
    await userEvent.click(modalRepostBtn)

    expect(onRepost).toHaveBeenCalledTimes(1)
    expect(onRepost).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'video', mimeType: 'video/mp4' })
    )
  })

  it('slideshow plays verified local bytes only (skips remote-only keeps)', async () => {
    const images = makeGalleryImages(5)
    useGame.setState({ gallery: images })

    render(<IdleGalleryView />)

    // Click Slideshow in header toolbar
    const headerSlideshowBtn = screen.getByRole('button', { name: /Slideshow/i })
    await userEvent.click(headerSlideshowBtn)

    // Nothing local: no overlay, explicit notice instead of remote playback.
    expect(screen.queryByLabelText(/Close slideshow/i)).not.toBeInTheDocument()
    expect(screen.getByText(/nothing local to play yet/i)).toBeInTheDocument()
  })

  it('viewer opens verified local bytes and gates Browser on local-only', async () => {
    const blob = new Blob(['local-bytes'], { type: 'image/jpeg' })
    URL.createObjectURL = vi.fn(() => 'blob:local-test')
    URL.revokeObjectURL = vi.fn()
    const { getLocalObject } = await import('../../utils/p2pSwarm')
    // IDB has bytes only for the verified keep.
    vi.mocked(getLocalObject).mockImplementation(async (id: string) =>
      id === 'https://provider/x.jpg' ? blob : null,
    )
    const images = [
      {
        id: 'k-local', url: 'https://provider/x.jpg', tags: ['e2e'], rarityBase: 1,
        clicks: 1, rarity: 'Common', boughtAt: 1, kind: 'image', saveState: 'persisted',
      },
      {
        id: 'k-failed', url: 'https://provider/y.jpg', tags: ['e2e'], rarityBase: 1,
        clicks: 1, rarity: 'Common', boughtAt: 2, kind: 'image', saveState: 'failed',
      },
    ] as GalleryImage[]
    useGame.setState({ gallery: images })
    render(<IdleGalleryView />)

    // Local keep: viewer renders blob:, Browser enabled.
    const tiles = screen.getAllByRole('button', { name: /^View /i })
    await userEvent.click(tiles[tiles.length - 1])
    await waitFor(() => {
      const blobImgs = document.querySelectorAll('img[src="blob:local-test"]')
      expect(blobImgs.length).toBeGreaterThan(0)
    })
    expect(screen.getByRole('button', { name: /^Browser$/i })).toBeEnabled()
  })

  it('resolveGalleryTileUrl prefers vault SSD url, then preview, then inferred thumbnail', () => {
    const baseImg: GalleryImage = {
      id: 'test-1',
      url: 'https://img.booru.org/blacked//images/105/abcdef123456.png',
      tags: ['test'],
      rarityBase: 1,
      clicks: 0,
      rarity: 'Common',
    }

    // 1. Vault URL takes precedence when stored locally
    expect(resolveGalleryTileUrl(baseImg, 'vault://f/stored.png')).toBe('vault://f/stored.png')

    // 2. Pre-computed preview thumbnail is preferred over full remote URL
    const withPreview = { ...baseImg, preview: 'https://preview.com/thumb.jpg' }
    expect(resolveGalleryTileUrl(withPreview)).toBe('https://preview.com/thumb.jpg')

    // 3. booru.org full URLs infer the 18KB thumbnail to prevent multi-MB stalls
    expect(resolveGalleryTileUrl(baseImg)).toBe(
      'https://thumbs.booru.org/blacked/thumbnails//105/thumbnail_abcdef123456.png',
    )

    // 4. realbooru URLs infer the thumbnail
    const rbImg: GalleryImage = {
      ...baseImg,
      url: 'https://realbooru.com/images/38/f9/38f9dd17899412d912bc38fbe6916d35.jpeg',
    }
    expect(resolveGalleryTileUrl(rbImg)).toBe(
      'https://realbooru.com/thumbnails/38/f9/thumbnail_38f9dd17899412d912bc38fbe6916d35.jpg',
    )
  })

  it('shows live vault pin progress on a pending keep, then nothing when it lands', async () => {
    const img: GalleryImage = {
      id: 'k-pending',
      url: 'https://provider/clip.mp4',
      tags: ['e2e'],
      rarityBase: 1,
      clicks: 0,
      rarity: 'Common',
      boughtAt: 1,
      kind: 'video',
      saveState: 'downloading',
    }
    useGame.setState({ gallery: [img] })

    type ProgressCb = (p: { url: string; bytes: number; total: number }) => void
    let emit: ProgressCb | null = null
    const g = window as unknown as { gmatch?: unknown }
    const prevBridge = g.gmatch
    g.gmatch = { onVaultPinProgress: (cb: ProgressCb) => { emit = cb; return () => { emit = null } } }

    try {
      render(<IdleGalleryView />)
      expect(screen.getByText(/Saving permanently…$/)).toBeInTheDocument()

      // Mid-stream progress from the main process drives the badge.
      await act(async () => { emit?.({ url: img.url, bytes: 512, total: 1024 }) })
      expect(screen.getByText(/Saving permanently… 50%/)).toBeInTheDocument()
    } finally {
      g.gmatch = prevBridge
    }
  })

  it('releases each freshly minted local URL after a batch download (success and failure)', async () => {
    const blob = new Blob(['local-bytes'], { type: 'image/jpeg' })
    URL.createObjectURL = vi.fn(() => 'blob:fresh')
    URL.revokeObjectURL = vi.fn()
    const { getLocalObject } = await import('../../utils/p2pSwarm')
    vi.mocked(getLocalObject).mockImplementation(async () => blob)
    const { releaseLocalUrl } = await import('../../services/keepsake')
    vi.mocked(releaseLocalUrl).mockClear()
    useGame.setState({
      gallery: makeGalleryImages(2).map((img) => ({ ...img, saveState: 'persisted' as const })),
    })
    const fetchMock = vi.fn<() => Promise<{ ok: boolean; blob?: () => Promise<Blob> }>>(
      async () => ({ ok: true, blob: async () => blob }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(<IdleGalleryView />)
    await userEvent.click(screen.getByRole('button', { name: /Select all on page/i }))
    await userEvent.click(screen.getByRole('button', { name: /^Download$/i }))
    await waitFor(() => expect(vi.mocked(releaseLocalUrl)).toHaveBeenCalledTimes(2))

    // Source refuses: the URL is still released, so nothing is leaked.
    fetchMock.mockImplementation(async () => ({ ok: false }))
    vi.mocked(releaseLocalUrl).mockClear()
    await userEvent.click(screen.getByRole('button', { name: /^Download$/i }))
    await waitFor(() => expect(vi.mocked(releaseLocalUrl)).toHaveBeenCalledTimes(2))
    vi.unstubAllGlobals()
  })

  it('claims the blob URL when a keepsake opens in a new tab (never releases it)', async () => {
    const blob = new Blob(['local-bytes'], { type: 'image/jpeg' })
    URL.createObjectURL = vi.fn(() => 'blob:fresh')
    URL.revokeObjectURL = vi.fn()
    const { getLocalObject } = await import('../../utils/p2pSwarm')
    vi.mocked(getLocalObject).mockImplementation(async () => blob)
    const { releaseLocalUrl, retainLocalUrl } = await import('../../services/keepsake')
    vi.mocked(releaseLocalUrl).mockClear()
    vi.mocked(retainLocalUrl).mockClear()
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    useGame.setState({
      gallery: makeGalleryImages(1).map((img) => ({ ...img, saveState: 'persisted' as const })),
    })

    render(<IdleGalleryView />)
    await act(async () => {
      window.dispatchEvent(new CustomEvent('gmatch:open-keepsake', { detail: { keepsakeId: 'img-1' } }))
    })

    await waitFor(() => expect(vi.mocked(retainLocalUrl)).toHaveBeenCalledWith('blob:fresh'))
    // The tab keeps requesting the URL: no premature revoke.
    expect(vi.mocked(releaseLocalUrl)).not.toHaveBeenCalled()
    expect(openSpy).toHaveBeenCalledWith('blob:fresh', '_blank', 'noopener,noreferrer')
  })

  it('viewer Browser prefers the vault loopback URL and releases the orphaned blob', async () => {
    const blob = new Blob(['local-bytes'], { type: 'image/jpeg' })
    URL.createObjectURL = vi.fn(() => 'blob:fresh')
    URL.revokeObjectURL = vi.fn()
    const { getLocalObject } = await import('../../utils/p2pSwarm')
    vi.mocked(getLocalObject).mockImplementation(async () => blob)
    const { releaseLocalUrl, retainLocalUrl } = await import('../../services/keepsake')
    vi.mocked(releaseLocalUrl).mockClear()
    vi.mocked(retainLocalUrl).mockClear()
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const g = window as unknown as { gmatch?: unknown }
    const prevBridge = g.gmatch
    g.gmatch = { vaultHttpUrl: async () => ({ local: 'http://127.0.0.1:9/v/x' }) }
    useGame.setState({
      gallery: makeGalleryImages(1).map((img) => ({ ...img, saveState: 'persisted' as const })),
    })

    try {
      render(<IdleGalleryView />)
      await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])
      await userEvent.click(screen.getByRole('button', { name: /^Browser$/i }))

      await waitFor(() => expect(openSpy).toHaveBeenCalledWith('http://127.0.0.1:9/v/x', '_blank', 'noopener,noreferrer'))
      // The minted blob lost to the loopback URL: released, not leaked.
      expect(vi.mocked(releaseLocalUrl)).toHaveBeenCalledWith('blob:fresh')
      expect(vi.mocked(retainLocalUrl)).not.toHaveBeenCalled()
    } finally {
      g.gmatch = prevBridge
    }
  })

  it('plays a stored video inline from the vault loopback URL even without a kind flag', async () => {
    const playStub = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.HTMLMediaElement.prototype, 'play', {
      configurable: true,
      writable: true,
      value: playStub,
    })
    const hash = 'd'.repeat(64)
    const raw = `vault://f/${hash}`
    const loopback = `http://127.0.0.1:9/v/${hash}.mp4`
    const source = 'https://example.com/clip.mp4'
    vaultMap[source] = raw
    vaultHttpMap[raw] = loopback
    const keep: GalleryImage = {
      id: 'k-video-vault', url: source, tags: ['t'], rarityBase: 1, clicks: 0,
      rarity: 'Common', boughtAt: 1, saveState: 'persisted', localRef: hash,
      // no `kind`: keeps saved from the clicker cache before kind was recorded
    }
    useGame.setState({ gallery: [keep] })

    render(<IdleGalleryView />)
    await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])

    const dialog = screen.getByRole('dialog', { name: 'Keepsake viewer' })
    await waitFor(() => {
      expect(dialog.querySelector('video')?.getAttribute('src')).toBe(loopback)
    })
    const video = dialog.querySelector('video')!
    // Raw vault:// would not play inline; the loopback server speaks Range.
    expect(video.getAttribute('src')).not.toMatch(/^vault:/)
    expect(video.muted).toBe(true) // silent autoplay, controls still offer sound
    expect(video).toHaveAttribute('preload', 'auto')
    expect(video).toHaveAttribute('autoplay')
  })

  it('never hotlinks the provider for a keep verified local whose bytes are gone', () => {
    // A keep verified local is supposed to have bytes on disk; a remote
    // hotlink would hide a broken or evicted vault entry behind a working tile.
    const gone: GalleryImage = {
      id: 'local-gone',
      url: 'https://tbib.org/images/1/2/def.jpg',
      tags: ['t'],
      rarityBase: 1,
      clicks: 0,
      rarity: 'Common',
      preview: 'https://preview.example/thumb.jpg',
      saveState: 'persisted',
    }
    expect(resolveGalleryTileUrl(gone)).toBe('')
  })

  it('renders a persisted vault keep from the resolved localhost url, never src=""', async () => {
    const hash = 'a'.repeat(64)
    vaultHttpMap = { [`vault://f/${hash}`]: `http://127.0.0.1:9/v/${hash}` }
    const img: GalleryImage = {
      id: 'k-vault',
      url: 'https://example.com/x.jpg',
      tags: ['t'],
      rarityBase: 1,
      clicks: 0,
      rarity: 'Common',
      boughtAt: 1,
      kind: 'image',
      saveState: 'persisted',
      localRef: hash,
    }
    useGame.setState({ gallery: [img] })

    const { container } = render(<IdleGalleryView />)

    await waitFor(() => {
      expect(container.querySelector(`img[src="http://127.0.0.1:9/v/${hash}"]`)).not.toBeNull()
    })
    // The raw vault:// scheme and the empty string must never reach src.
    expect(container.querySelector('img[src^="vault://"]')).toBeNull()
    expect(container.querySelector('img[src=""]')).toBeNull()
  })

  it('never renders an empty src while a vault reference is unresolved', () => {
    const hash = 'b'.repeat(64)
    vaultHttpMap = {}
    const img: GalleryImage = {
      id: 'k-pending',
      url: 'https://example.com/pending.jpg',
      tags: ['t'],
      rarityBase: 1,
      clicks: 0,
      rarity: 'Common',
      boughtAt: 1,
      kind: 'image',
      saveState: 'persisted',
      localRef: hash,
    }
    useGame.setState({ gallery: [img] })

    const { container } = render(<IdleGalleryView />)

    expect(container.querySelector('img[src=""]')).toBeNull()
    expect(container.querySelector('video[src=""]')).toBeNull()
  })

  it('omits the src attribute on a video tile whose vault reference is unresolved', () => {
    const hash = 'c'.repeat(64)
    vaultHttpMap = {}
    const img: GalleryImage = {
      id: 'k-video-pending',
      url: 'https://example.com/pending.mp4',
      tags: ['t'],
      rarityBase: 1,
      clicks: 0,
      rarity: 'Common',
      boughtAt: 1,
      kind: 'video',
      saveState: 'persisted',
      localRef: hash,
    }
    useGame.setState({ gallery: [img] })

    const { container } = render(<IdleGalleryView />)

    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    // No src attribute at all (not ""): an empty string would make the browser
    // re-request the whole page.
    expect(video!.getAttribute('src')).toBeNull()
  })

  it('viewer renders keepsake bytes resolved by content ref when the source url drifted', async () => {
    // The bytes are on disk under the legacy sha256(url) name while the keep
    // points at sha256(BYTES): page-level url maps cannot resolve it, so the
    // viewer must attempt a fresh local lookup before declaring anything.
    const ref = 'a'.repeat(64)
    const loopback = `http://127.0.0.1:9/f/${ref}.jpg`
    const g = window as unknown as { gmatch?: unknown }
    const prevBridge = g.gmatch
    g.gmatch = {
      vaultGet: async (key: string) =>
        key === `vault://f/${ref}` ? { state: 'local', local: `vault://f/${ref}.jpg` } : { state: 'absent' },
      vaultHttpUrl: async () => ({ local: loopback }),
    }
    const img: GalleryImage = {
      id: 'k-drifted', url: 'https://old-host/gone.jpg', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'image',
      saveState: 'persisted', localRef: ref,
    }
    useGame.setState({ gallery: [img] })

    try {
      render(<IdleGalleryView />)
      await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])

      await waitFor(() => {
        expect(document.querySelector(`img[src="${loopback}"]`)).not.toBeNull()
      })
      expect(screen.queryByText(/Media unavailable locally/i)).toBeNull()
      expect(document.querySelector('img[src=""]')).toBeNull()
    } finally {
      g.gmatch = prevBridge
    }
  })

  it('viewer reports unreadable bytes as a read failure, never as a missing file', async () => {
    const ref = 'b'.repeat(64)
    const g = window as unknown as { gmatch?: unknown }
    const prevBridge = g.gmatch
    g.gmatch = { vaultGet: async () => ({ state: 'unreadable', reason: 'decrypt' }) }
    const img: GalleryImage = {
      id: 'k-unreadable', url: 'https://old-host/enc.jpg', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'image',
      saveState: 'persisted', localRef: ref,
    }
    useGame.setState({ gallery: [img] })

    try {
      render(<IdleGalleryView />)
      await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])

      await waitFor(() => {
        expect(screen.getByText(/could not read them \(decrypt\)/i)).toBeInTheDocument()
      })
      // The record exists and is diagnosable: not the "gone" message.
      expect(screen.queryByText(/Media unavailable locally/i)).toBeNull()
    } finally {
      g.gmatch = prevBridge
    }
  })

  it('viewer shows loading, then the missing state only after the lookup completes', async () => {
    const ref = 'c'.repeat(64)
    let release: (v: { state: 'absent' }) => void = () => {}
    const gate = new Promise<{ state: 'absent' }>((res) => { release = res })
    const g = window as unknown as { gmatch?: unknown }
    const prevBridge = g.gmatch
    g.gmatch = { vaultGet: () => gate }
    const img: GalleryImage = {
      id: 'k-slow', url: 'https://old-host/slow.jpg', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'image',
      saveState: 'persisted', localRef: ref,
    }
    useGame.setState({ gallery: [img] })

    try {
      render(<IdleGalleryView />)
      await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])

      // While the probe is in flight the viewer must not claim the bytes are
      // gone: it owes the attempt first.
      expect(screen.getByText(/Checking the permanent copy/i)).toBeInTheDocument()
      expect(screen.queryByText(/Media unavailable locally/i)).toBeNull()

      await act(async () => { release({ state: 'absent' }) })
      await waitFor(() => {
        expect(screen.getByText(/Media unavailable locally/i)).toBeInTheDocument()
      })
    } finally {
      g.gmatch = prevBridge
    }
  })

  it('does not print a Permanent label on a vault-held keepsake, nor call it uncached', () => {
    const img: GalleryImage = {
      id: 'k-permanent', url: 'https://example.com/p.jpg', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'image',
      saveState: 'persisted', localRef: 'a'.repeat(64),
    }
    useGame.setState({ gallery: [img] })
    render(<IdleGalleryView />)
    expect(screen.queryByTitle(/Saved permanently in the local vault/i)).toBeNull()
    expect(screen.queryByText(/Not cached/i)).toBeNull()
  })

  it('a retry on a keep whose bytes the vault holds does not re-download', async () => {
    const hash = 'a'.repeat(64)
    const img: GalleryImage = {
      id: 'k-vault-held', url: 'https://example.com/p.jpg', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'image',
      saveState: 'failed', localRef: hash,
    }
    useGame.setState({ gallery: [img] })
    const { persistKeepsake } = await import('../../services/keepsake')
    vi.mocked(persistKeepsake).mockClear()
    vi.mocked(ensurePermanentMedia).mockClear()
    render(<IdleGalleryView />)
    await userEvent.click(screen.getByRole('button', { name: /not saved · retry/i }))
    await waitFor(() => expect(useGame.getState().gallery[0].saveState).toBe('persisted'))
    expect(vi.mocked(ensurePermanentMedia)).toHaveBeenCalledWith(
      img.url,
      img.kind,
      expect.objectContaining({ persist: expect.any(Function) }),
    )
    expect(persistKeepsake).not.toHaveBeenCalled()
  })

  it('a retry resolves from the object store without any network or vault write', async () => {
    // IndexedDB IS the vault in browser/dev: bytes this device already holds
    // must satisfy a retry locally. The old path probed only the
    // Electron-backed vault (absent here), so it re-downloaded pictures that
    // were already on disk.
    const hash = 'b'.repeat(64)
    const img: GalleryImage = {
      id: 'k-object-store', url: 'https://example.com/held.jpg', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'image',
      saveState: 'failed', localRef: hash,
    }
    useGame.setState({ gallery: [img] })
    const { getLocalObject } = await import('../../utils/p2pSwarm')
    vi.mocked(getLocalObject).mockImplementation(async (id) => (id === hash ? new Blob(['held-bytes']) : null))
    const { persistKeepsake } = await import('../../services/keepsake')
    vi.mocked(persistKeepsake).mockClear()
    vi.mocked(ensurePermanentMedia).mockClear()
    render(<IdleGalleryView />)
    await userEvent.click(screen.getByRole('button', { name: /not saved · retry/i }))
    await waitFor(() => expect(useGame.getState().gallery[0].saveState).toBe('persisted'))
    expect(useGame.getState().gallery[0].localRef).toBe(hash)
    expect(vi.mocked(ensurePermanentMedia)).not.toHaveBeenCalled()
    expect(persistKeepsake).not.toHaveBeenCalled()
  })

  it('a vault:// reference the http converter cannot play still renders local object-store bytes', async () => {
    // The vault lookup answered with a scheme reference and no http
    // conversion exists in this runtime. Without the local fallback the tile
    // painted the offline placeholder forever while the bytes sat in the
    // object store.
    const hash = 'c'.repeat(64)
    const url = 'https://example.com/dead-ref.jpg'
    const img: GalleryImage = {
      id: 'k-dead-vault-ref', url, tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'image',
      saveState: 'persisted', localRef: hash,
    }
    vaultMap[url] = 'vault://f/dead'
    URL.createObjectURL = vi.fn(() => 'blob:local-test')
    URL.revokeObjectURL = vi.fn()
    const { getLocalObject } = await import('../../utils/p2pSwarm')
    vi.mocked(getLocalObject).mockImplementation(async (id) => (id === hash ? new Blob(['held-bytes']) : null))
    useGame.setState({ gallery: [img] })
    const { container } = render(<IdleGalleryView />)
    await waitFor(() =>
      expect(container.querySelector('img[data-keepsake-id="k-dead-vault-ref"]')?.getAttribute('src')).toBe('blob:local-test'),
    )
    expect(container.querySelector('img[src^="vault://"]')).toBeNull()
  })

  it('opens ONE viewer over the whole sorted gallery; arrows step through every keep', async () => {
    const images = makeGalleryImages(4)
    useGame.setState({ gallery: images })
    render(<IdleGalleryView />)

    const firstTile = screen.getAllByRole('button', { name: /^View /i })[0]
    await userEvent.click(firstTile)
    // Newest first: img-4, then img-3, img-2, img-1.
    const panel = () => screen.getByRole('dialog', { name: 'Keepsake viewer' })
    const shownId = () => panel().querySelector('[data-keepsake-id]')?.getAttribute('data-keepsake-id')
    // Compact viewer controls keep their visual size but expose a 44px tap
    // layer; the marker lets the parent browse modal stand down on Escape.
    expect(panel()).toHaveAttribute('data-gmatch-nested-viewer')
    for (const name of ['Previous keepsake', 'Next keepsake', 'Close viewer']) {
      const control = screen.getByRole('button', { name })
      expect(control).toHaveAttribute('data-hit', '44')
      expect(control.className).toContain('after:-inset-2')
      expect(control.className).toMatch(name === 'Close viewer' ? /h-7 w-7/ : /h-8 w-8/)
    }
    expect(shownId()).toBe('img-4')
    expect(panel().textContent).toContain('1/4')

    await userEvent.click(screen.getByRole('button', { name: 'Next keepsake' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1) // still the SAME panel
    expect(shownId()).toBe('img-3')
    expect(panel().textContent).toContain('2/4')

    await userEvent.click(screen.getByRole('button', { name: 'Previous keepsake' }))
    expect(shownId()).toBe('img-4')

    // Arrows wrap, so a single panel traverses all keepsakes without ever
    // mounting a second, differently-filled one.
    await userEvent.click(screen.getByRole('button', { name: 'Previous keepsake' }))
    expect(shownId()).toBe('img-1')
    expect(panel().textContent).toContain('4/4')
  })

  it('viewer Escape closes the panel and returns focus to the tile that opened it', async () => {
    useGame.setState({ gallery: makeGalleryImages(3) })
    render(<IdleGalleryView />)
    const tile = screen.getAllByRole('button', { name: /^View /i })[0]
    await userEvent.click(tile)
    expect(screen.getByRole('dialog', { name: 'Keepsake viewer' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keepsake viewer' })).not.toBeInTheDocument())
    expect(document.activeElement).toBe(tile)
  })

  it('a manual view writes the permanent vault once and reports the real outcome', async () => {
    const img: GalleryImage = {
      id: 'k-manual', url: 'https://example.com/clip.mp4', tags: ['t'], rarityBase: 1,
      clicks: 0, rarity: 'Common', boughtAt: 1, kind: 'video', saveState: 'failed',
    }
    useGame.setState({ gallery: [img] })
    const g = window as unknown as { gmatch?: unknown }
    const prevBridge = g.gmatch
    g.gmatch = { vaultPin: async () => null }
    vi.mocked(ensurePermanentMedia).mockClear()
    try {
      render(<IdleGalleryView />)
      await userEvent.click(screen.getAllByRole('button', { name: /^View /i })[0])
      await waitFor(() => expect(screen.getByText(/Saved permanently to this device/i)).toBeTruthy())
      expect(ensurePermanentMedia).toHaveBeenCalledTimes(1)
      expect(ensurePermanentMedia).toHaveBeenCalledWith(img.url, 'video')
      expect(useGame.getState().gallery[0].saveState).toBe('persisted')
    } finally {
      g.gmatch = prevBridge
    }
  })
})
