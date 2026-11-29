// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import TagBrowser from './TagBrowser'
import { useGame } from '../../game/store'
import type { OwnedTag } from '../../game/types'

const { fetchPostsMock } = vi.hoisted(() => ({ fetchPostsMock: vi.fn() }))
vi.mock('../../services/booru', () => ({ fetchPosts: fetchPostsMock }))

const ownedTag = (name: string, level = 1): OwnedTag => ({ name, level, base: 10, income: 1, weight: 1 })

describe('TagBrowser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fetchPostsMock.mockResolvedValue({ posts: [], source: 'tbib', ok: true })
    // Only level>0 tags belong in the picker; level 0 is an unbought market offer.
    useGame.setState({ tags: [ownedTag('wet_ass', 3), ownedTag('blonde', 1), ownedTag('offer_only', 0)] })
  })

  it('shows only owned tags in the picker, not unbought market offers', () => {
    render(<TagBrowser />)
    expect(screen.getByRole('button', { name: /wet_ass/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /blonde/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /offer_only/i })).not.toBeInTheDocument()
  })

  it('does not fetch until a tag is picked', () => {
    render(<TagBrowser />)
    expect(fetchPostsMock).not.toHaveBeenCalled()
    expect(screen.getByText(/no tags picked/i)).toBeInTheDocument()
  })

  it('fetches silently when a tag is picked, so browsing never consumes the feed pool', async () => {
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    await waitFor(() => expect(fetchPostsMock).toHaveBeenCalledTimes(1))
    expect(fetchPostsMock.mock.calls[0][0]).toMatchObject({ tags: 'wet_ass', silent: true })
  })

  it('AND-joins multiple picks into one query', async () => {
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    fireEvent.click(screen.getByRole('button', { name: /blonde/i }))
    await waitFor(() => expect(fetchPostsMock).toHaveBeenLastCalledWith(expect.objectContaining({ tags: 'wet_ass blonde' })))
  })

  it('renders results deduped by id', async () => {
    fetchPostsMock.mockResolvedValue({
      posts: [
        { id: 'a', url: 'https://e.test/a.jpg', tags: ['wet_ass'] },
        { id: 'a', url: 'https://e.test/a-dup.jpg', tags: ['wet_ass'] },
        { id: 'b', url: 'https://e.test/b.jpg', tags: ['wet_ass'] },
      ],
      source: 'tbib',
      ok: true,
    })
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    const tiles = await screen.findAllByRole('button', { name: /view image tagged/i })
    expect(tiles).toHaveLength(2)
  })

  it('states provenance under the grid instead of failing silently', async () => {
    fetchPostsMock.mockResolvedValue({
      posts: [{ id: 'a', url: 'https://e.test/a.jpg', tags: ['wet_ass'] }],
      source: 'xbooru',
      ok: true,
    })
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    expect(await screen.findByText('1 from xbooru')).toBeInTheDocument()
  })

  it('says offline when the providers are unreachable', async () => {
    fetchPostsMock.mockResolvedValue({ posts: [], source: null, ok: false, offline: true })
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    expect(await screen.findByText(/offline/i)).toBeInTheDocument()
  })

  it('clears loading and offers retry when the provider call rejects', async () => {
    fetchPostsMock.mockRejectedValueOnce(new Error('gateway error')).mockResolvedValueOnce({
      posts: [{ id: 'retry', url: 'https://e.test/retry.jpg', tags: ['wet_ass'] }], source: 'tbib', ok: true,
    })
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    expect(await screen.findByText('Sources offline')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('1 from tbib')).toBeInTheDocument()
  })

  it('gives an empty picker ONE honest state and a working Add a tag action', async () => {
    useGame.setState({ tags: [], addCustomTag: vi.fn(async () => ({ added: true, message: 'added' })) })
    const addCustomTag = vi.mocked(useGame.getState().addCustomTag)
    render(<TagBrowser />)
    expect(screen.getByText('No owned tags yet')).toBeInTheDocument()
    // No dead button: the one action runs the same validated store path the
    // Tags tab uses, so the tag really joins the picker (or reports why not).
    fireEvent.change(screen.getByLabelText('New tag'), { target: { value: 'fresh_tag' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add a tag' }))
    await waitFor(() => expect(addCustomTag).toHaveBeenCalledWith('fresh_tag'))
  })

  it('shows a single Sources offline state with Retry — not placeholders or a spinner', async () => {
    fetchPostsMock.mockReset()
    fetchPostsMock.mockResolvedValue({ posts: [], source: null, ok: false, offline: true })
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    expect(await screen.findByText('Sources offline')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByText(/showing placeholders/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/play a few rounds/i)).not.toBeInTheDocument()
  })

  it('drops a stale response so a slow round cannot overwrite a newer query', async () => {
    let resolveFirst: (v: unknown) => void = () => {}
    fetchPostsMock
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockResolvedValueOnce({ posts: [{ id: 'new', url: 'https://e.test/new.jpg', tags: ['blonde'] }], source: 'tbib', ok: true })

    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i })) // slow request
    fireEvent.click(screen.getByRole('button', { name: /blonde/i })) // newer request

    // The slow first request finally answers with different data and must be ignored.
    resolveFirst({ posts: [{ id: 'stale', url: 'https://e.test/stale.jpg', tags: ['wet_ass'] }], source: 'tbib', ok: true })
    await waitFor(() => expect(screen.getAllByRole('button', { name: /view image tagged/i })).toHaveLength(1))
    expect(screen.queryByRole('button', { name: /tagged wet_ass/i })).not.toBeInTheDocument()
  })

  it('tells the player to own tags when the picker is empty', () => {
    useGame.setState({ tags: [ownedTag('offer_only', 0)] })
    render(<TagBrowser />)
    expect(screen.getByText(/no owned tags yet/i)).toBeInTheDocument()
  })

  it('plays the clip in the viewer, and only on hover in the grid', async () => {
    // The grid tile was already muted, but the VIEWER was `muted={false}`.
    // Chromium refuses to autoplay an unmuted video without a user gesture,
    // so opening a clip showed a black, paused first frame with controls —
    // exactly the "the video does not play in the tag browser" complaint.
    fetchPostsMock.mockResolvedValue({
      posts: [
        { id: 'v1', url: 'https://e.test/v1.mp4', kind: 'video', preview: 'https://e.test/v1.jpg', tags: ['wet_ass'] },
      ],
      source: 'redgifs',
      ok: true,
    })
    render(<TagBrowser />)
    fireEvent.click(screen.getByRole('button', { name: /wet_ass/i }))
    const tiles = await screen.findAllByRole('button', { name: /view image tagged/i })
    fireEvent.click(tiles[0])

    // One video in the grid tile, one in the portaled viewer.
    await waitFor(() => expect(document.querySelectorAll('video').length).toBe(2))
    const videos = Array.from(document.querySelectorAll('video')) as HTMLVideoElement[]
    // The tile is a POSTER until the pointer is over it: a grid of decoders
    // was the single biggest GPU/energy cost in the app.
    const tile = videos.find((v) => v.getAttribute('preload') === 'none')
    const viewer = videos.find((v) => v.getAttribute('preload') === 'auto')
    expect(tile).toBeTruthy()
    expect(tile?.autoplay).toBe(false)
    expect(tile?.muted).toBe(true)
    // The clip the player explicitly opened still plays by itself.
    expect(viewer).toBeTruthy()
    expect(viewer?.autoplay).toBe(true)
    expect(viewer?.muted).toBe(true)
  })
})
