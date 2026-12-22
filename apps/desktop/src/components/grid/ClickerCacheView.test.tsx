// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { ClickerCacheView } from './ClickerCacheView'
import { clearImageCache, isCacheAvailable, listCachedPictures, onCacheUpdated } from '../../services/imageCache'
import { useGame } from '../../game/store'
import { __resetUserExcludes, setUserExcludes } from '../../game/tagFilter'
import type { CachedPicture } from '../../types/gmatch-bridge'

vi.mock('../../services/imageCache', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/imageCache')>()
  return {
    ...mod,
    listCachedPictures: vi.fn(async () => []),
    onCacheUpdated: vi.fn(() => () => {}),
    // preload.cjs maps clearCache -> ipcRenderer.invoke('cache:clear'). The
    // viewer can only reach that channel through this service method.
    clearImageCache: vi.fn(async () => ({ files: 0, bytes: 0, backend: 'disk' as const })),
    isCacheAvailable: vi.fn(() => true),
  }
})

const mockedList = vi.mocked(listCachedPictures)
const mockedSubscribe = vi.mocked(onCacheUpdated)
const mockedClear = vi.mocked(clearImageCache)
const mockedAvailable = vi.mocked(isCacheAvailable)

function pic(url: string, mime = 'image/jpeg', tags?: string[]): CachedPicture {
  return { url, local: `gmcache://f/${url.slice(-8)}`, mime, bytes: 1024, ts: Date.now(), tags: tags ?? ['safe_tag'] }
}

describe('ClickerCacheView', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockedList.mockReset()
    mockedList.mockResolvedValue([])
    mockedSubscribe.mockReset()
    mockedSubscribe.mockImplementation(() => () => {})
    mockedClear.mockReset()
    mockedClear.mockResolvedValue({ files: 0, bytes: 0, backend: 'disk' })
    mockedAvailable.mockReset()
    mockedAvailable.mockReturnValue(true)
    __resetUserExcludes()
    useGame.setState({ gallery: [], past: [], queue: [], grid: [], current: null } as never)
  })

  it('shows one honest empty line with a Refresh action', async () => {
    render(<ClickerCacheView />)
    await waitFor(() => expect(screen.getByText('No cached pictures on this device')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Refresh cache list' })).toBeTruthy()
    expect(screen.queryByText(/play a few rounds/i)).toBeNull()
    expect(screen.queryByText(/keepsakes you saved are in the Gallery/i)).toBeNull()
  })

  it('says the cache is unavailable in browser dev instead of showing a fake empty grid', async () => {
    mockedAvailable.mockReturnValue(false)
    render(<ClickerCacheView />)
    expect(await screen.findByText('Cache unavailable in browser dev')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Refresh cache list' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear picture cache' })).toBeNull()
  })

  it('keeps Refresh and Clear as 32px controls with a 44px invisible hit box', async () => {
    render(<ClickerCacheView />)
    await screen.findByText('No cached pictures on this device')
    for (const name of ['Refresh cache list', 'Clear picture cache']) {
      const btn = screen.getByRole('button', { name }) as HTMLButtonElement
      expect(btn.className).toContain('size-8')
      expect(btn.className).toContain('after:-inset-[6px]')
      expect(btn.className).toContain('after:content-[""]')
      expect(btn.querySelector('svg')).toBeTruthy()
    }
  })

  it('Clear calls the cache:clear route and reloads the list', async () => {
    mockedList.mockResolvedValueOnce([pic('https://x/a.jpg')]).mockResolvedValue([])
    render(<ClickerCacheView />)
    await waitFor(() => expect(screen.getByLabelText('Save to gallery: https://x/a.jpg')).toBeTruthy())
    expect(mockedList).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Clear picture cache' }))
    await waitFor(() => expect(mockedClear).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('No cached pictures on this device')).toBeTruthy()
  })

  it('lists the cached pictures', async () => {
    mockedList.mockResolvedValue([pic('https://x/a.jpg'), pic('https://x/b.jpg')])
    render(<ClickerCacheView />)
    await waitFor(() => expect(screen.getByText(/Temporary picture cache/)).toBeTruthy())
    expect(screen.getByLabelText('Save to gallery: https://x/a.jpg')).toBeTruthy()
    expect(screen.getByLabelText('Save to gallery: https://x/b.jpg')).toBeTruthy()
  })

  it('saves a clicked picture to the gallery', async () => {
    mockedList.mockResolvedValue([pic('https://x/a.jpg')])
    const addGalleryImage = vi.fn(() => true)
    useGame.setState({ addGalleryImage } as never)
    render(<ClickerCacheView />)
    await waitFor(() => expect(screen.getByLabelText('Save to gallery: https://x/a.jpg')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('Save to gallery: https://x/a.jpg'))
    expect(addGalleryImage).toHaveBeenCalledWith('https://x/a.jpg')
  })

  it('hides cached pictures whose tags hit the hard blocklist or user excludes', async () => {
    setUserExcludes(['feet'])
    mockedList.mockResolvedValue([
      pic('https://x/a.jpg'),
      pic('https://x/b.jpg'),
      pic('https://x/c.jpg'),
    ])
    useGame.setState({ past: [
      { id: 'a', url: 'https://x/a.jpg', tags: ['gangbang'] },
      { id: 'b', url: 'https://x/b.jpg', tags: ['lolicon'] },
      { id: 'c', url: 'https://x/c.jpg', tags: ['bare_feet'] },
    ] } as never)
    render(<ClickerCacheView />)
    await waitFor(() => expect(screen.getByLabelText('Save to gallery: https://x/a.jpg')).toBeTruthy())
    expect(screen.queryByLabelText('Save to gallery: https://x/b.jpg')).toBeNull()
    expect(screen.queryByLabelText('Save to gallery: https://x/c.jpg')).toBeNull()
  })

  it('hides a cached row by its PERSISTED tags after a restart', async () => {
    mockedList.mockResolvedValue([
      pic('https://x/safe.jpg', 'image/jpeg', ['blonde']),
      pic('https://x/banned.jpg', 'image/jpeg', ['lolicon']),
    ])
    render(<ClickerCacheView />)
    await waitFor(() => expect(screen.getByLabelText('Save to gallery: https://x/safe.jpg')).toBeTruthy())
    expect(screen.queryByLabelText('Save to gallery: https://x/banned.jpg')).toBeNull()
  })

  it('shows a cached row with no recorded tags instead of hiding the whole cache', async () => {
    mockedList.mockResolvedValue([{ ...pic('https://x/unknown.jpg'), tags: [] }])
    render(<ClickerCacheView />)
    await waitFor(() => expect(screen.getByText('Temporary picture cache (1)')).toBeTruthy())
    expect(screen.getByLabelText('Save to gallery: https://x/unknown.jpg')).toBeTruthy()
  })

  it('keeps a legal cached tag that merely contains a banned substring', async () => {
    mockedList.mockResolvedValue([pic('https://x/f.jpg')])
    useGame.setState({ past: [
      { id: 'f', url: 'https://x/f.jpg', tags: ['fifteen', 'scrape'] },
    ] } as never)
    render(<ClickerCacheView />)
    expect(await screen.findByLabelText('Save to gallery: https://x/f.jpg')).toBeTruthy()
  })

  it('renders a video as a video tile', async () => {
    mockedList.mockResolvedValue([pic('https://x/a.mp4', 'video/mp4')])
    const { container } = render(<ClickerCacheView />)
    await waitFor(() => expect(container.querySelector('video')).toBeTruthy())
  })

  it('refreshes the list on demand', async () => {
    mockedList.mockResolvedValue([pic('https://x/a.jpg')])
    render(<ClickerCacheView />)
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByLabelText('Refresh cache list'))
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2))
  })

  it('re-lists in place on refresh — no loading text, no layout jump', async () => {
    mockedList.mockResolvedValue([pic('https://x/a.jpg')])
    render(<ClickerCacheView />)
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByLabelText('Refresh cache list'))
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('Reading cache…')).toBeNull()
    expect(screen.getByLabelText('Save to gallery: https://x/a.jpg')).toBeTruthy()
  })

  it('mounts a bounded 60-tile window with Show more for the rest', async () => {
    mockedList.mockResolvedValue(Array.from({ length: 61 }, (_, i) => pic(`https://x/${i}.jpg`)))
    render(<ClickerCacheView />)
    const more = await screen.findByTestId('cache-show-more')
    expect(screen.getAllByLabelText(/^Save to gallery:/)).toHaveLength(60)
    expect(more.textContent).toContain('1 left')
    fireEvent.click(more)
    expect(screen.getAllByLabelText(/^Save to gallery:/)).toHaveLength(61)
  })

  it('re-lists once on cache:updated and unsubscribes on unmount', async () => {
    let notify: (() => void) | undefined
    const unsubscribe = vi.fn(() => { notify = undefined }) // like removeListener
    mockedSubscribe.mockImplementation((cb) => {
      notify = cb
      return unsubscribe
    })
    const { unmount } = render(<ClickerCacheView />)
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(1))
    expect(mockedSubscribe).toHaveBeenCalledTimes(1)

    // The event only re-LISTS: no second data source, no download.
    act(() => { notify?.() })
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2))

    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    act(() => { notify?.() })
    await Promise.resolve()
    expect(mockedList).toHaveBeenCalledTimes(2)
  })
})
