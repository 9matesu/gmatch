// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { FeedPost } from './GMatchFeed'

/**
 * The detail sheet states peer-confirmed durability — and stays silent when
 * only this device holds the bytes.
 *
 * The count is read from the swarm's receipt roles (mocked here; the hook and
 * the label rule have their own unit tests). What this pins is the PRODUCT
 * wiring: `content_hash` is the object the receipt is keyed by, and a count of
 * one (this node alone) must not claim "replicated".
 */
const state = vi.hoisted(() => ({ holders: new Map<string, number>() }))

vi.mock('../../utils/p2pSwarm', () => ({
  DURABLE_REPLICATION_EVENT: 'orbit-durable-replication',
  // Avatar (via useObjectImage) subscribes to peer-online retries.
  PEER_ONLINE_EVENT: 'orbit-peer-online',
  durableCustodyHolders: (id: string) => state.holders.get(id) ?? 1,
}))
vi.mock('../ObjectImage', () => ({
  ObjectImage: (props: any) => (
    <>
      <div data-testid="object-image" />
      <button type="button" data-testid="media-miss" onClick={() => props.onMediaUnavailable?.()} />
      <button type="button" data-testid="media-hit" onClick={() => props.onLoad?.()} />
    </>
  ),
}))
vi.mock('../media/NativeVideoPlayer', () => ({ NativeVideoPlayer: () => <div data-testid="video" /> }))
vi.mock('./PostComments', () => ({ PostComments: () => <div data-testid="comments" /> }))
vi.mock('../../utils/sounds', () => ({ playPress: vi.fn() }))

import { ProfileExpandedPost } from './ProfileExpandedPost'
import { __resetPresenceForTests, ingestSnapshot } from '../../game/presenceStore'

const HASH = 'a'.repeat(64)
const fresh = () => new Date().toISOString()

function post(overrides: Partial<FeedPost> = {}): FeedPost {
  return {
    id: 'object-1',
    author_id: 'author-1',
    author_name: 'Tester',
    author_avatar: null,
    url: `/api/objects/object-1`,
    mime_type: 'image/png',
    content_hash: HASH,
    caption: 'hello',
    created_at: new Date().toISOString(),
    like_count: 0,
    comment_count: 0,
    is_liked: false,
    is_saved: false,
    ...overrides,
  } as FeedPost
}

function renderPost(p: FeedPost) {
  return render(
    <ProfileExpandedPost post={p} onClose={() => {}} identity={null} />,
  )
}

describe('ProfileExpandedPost · peer-confirmed durability', () => {
  beforeEach(() => state.holders.clear())

  it('stays silent when only this device holds the bytes', () => {
    state.holders.set(HASH, 1)
    renderPost(post())
    expect(screen.queryByText(/Stored on/)).toBeNull()
  })

  it('speaks when a peer signed a receipt for the bytes', () => {
    state.holders.set(HASH, 3)
    renderPost(post())
    expect(screen.getByText('Stored on 3 devices')).toBeTruthy()
  })

  it('keys custody by the content hash, not the row id', () => {
    // The peer fetched by the bytes' hash, so the receipt lives there.
    state.holders.set(HASH, 2)
    renderPost(post())
    expect(screen.getByText('Stored on 2 devices')).toBeTruthy()
  })
})

describe('ProfileExpandedPost post model', () => {
  it('renders a text-only post with no media panel or placeholder', () => {
    renderPost(post({ id: 'text-1', caption: 'words on their own', url: '', mime_type: undefined }))
    expect(screen.getByText('words on their own')).toBeTruthy()
    expect(screen.queryByTestId('object-image')).toBeNull()
    expect(screen.queryByText(/No preview|Loading media/i)).toBeNull()
  })

  it('renders an image post with its media and its caption', () => {
    renderPost(post())
    expect(screen.getByTestId('object-image')).toBeTruthy()
    expect(screen.getByText('hello')).toBeTruthy()
  })

  it('clicking the image inside the open post does not open the fullscreen viewer', () => {
    const onOpenImage = vi.fn()
    window.addEventListener('gmatch-open-image', onOpenImage)
    try {
      renderPost(post())
      fireEvent.click(screen.getByTestId('object-image'))
      expect(onOpenImage).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('gmatch-open-image', onOpenImage)
    }
  })
})

describe('ProfileExpandedPost · feed overlay two columns', () => {
  it('hides the likes line at zero, like the timeline', () => {
    render(<ProfileExpandedPost post={post()} columns onClose={() => {}} identity={null} />)
    expect(screen.queryByRole('button', { name: 'View who liked this post' })).toBeNull()
    expect(screen.queryByText('0 likes')).toBeNull()
  })

  it('puts the media on the left and the words, actions and comments on the right', () => {
    const { container } = render(<ProfileExpandedPost post={post()} columns onClose={() => {}} identity={null} likeCount={3} />)
    const article = container.querySelector('article') as HTMLElement
    expect(article.className).toContain('md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]')
    const media = article.querySelector('[data-expanded-media]') as HTMLElement
    const right = media?.nextElementSibling as HTMLElement
    expect(media).toContainElement(screen.getByTestId('object-image'))
    expect(right).toContainElement(screen.getByTestId('comments'))
    expect(right).toContainElement(screen.getByLabelText('Like'))
    expect(right).toContainElement(screen.getByRole('button', { name: 'View who liked this post' }))
  })

  it('hides a terminal media miss without unmounting the resolver, and restores on load', () => {
    const { container } = render(<ProfileExpandedPost post={post()} columns onClose={() => {}} identity={null} />)
    fireEvent.click(screen.getByTestId('media-miss'))
    const media = container.querySelector('[data-expanded-media]') as HTMLElement
    expect(media.firstElementChild?.className).toContain(' hidden')
    // Text is still content; no empty frame is painted for the dead bytes.
    expect(screen.getByText('hello')).toBeTruthy()
    expect(screen.queryByText(/No preview|Loading media/i)).toBeNull()
    fireEvent.click(screen.getByTestId('media-hit'))
    expect(media.firstElementChild?.className).not.toContain(' hidden')
  })
})

describe('ProfileExpandedPost · save to Vault', () => {
  it('wires the Vault action when the caller offers it', () => {
    const onSaveToVault = vi.fn()
    const p = post()
    render(<ProfileExpandedPost post={p} onClose={() => {}} identity={null} onSaveToVault={onSaveToVault} />)
    fireEvent.click(screen.getByLabelText('Save to Vault'))
    expect(onSaveToVault).toHaveBeenCalledWith(p)
  })

  it('has no Vault action for a text-only post', () => {
    render(
      <ProfileExpandedPost
        post={post({ id: 'text-2', caption: 'just words', url: '', mime_type: undefined })}
        onClose={() => {}} identity={null} onSaveToVault={vi.fn()}
      />,
    )
    expect(screen.queryByLabelText('Save to Vault')).toBeNull()
  })
})

describe('ProfileExpandedPost · author header', () => {
  beforeEach(() => __resetPresenceForTests())

  it('shows a green dot only when the author is genuinely online', () => {
    ingestSnapshot([{ id: 'author-1', last_seen: fresh(), online: true }])
    renderPost(post())
    expect(screen.getByLabelText('Author online')).toBeTruthy()
  })

  it('never invents an offline state for an author nobody has seen', () => {
    renderPost(post())
    expect(screen.queryByLabelText('Author online')).toBeNull()
  })

  it('aligns avatar, name and time on one row with a readable, tabular timestamp', () => {
    renderPost(post({ location: 'Berlin' }))
    const name = screen.getByText('Tester')
    expect(name.className).toContain('truncate')
    const time = screen.getByText(/Berlin/)
    expect(time.className).toContain('tabular-nums')
    // The avatar is the 32px (w-8 h-8) ring; the name/time sit beside it.
    const avatar = name.closest('button')?.querySelector('.w-8.h-8')
    expect(avatar).not.toBeNull()
  })
})

describe('ProfileExpandedPost · post options', () => {
  it('opens the shared menu from the header three-dots button', () => {
    const onOptionsClick = vi.fn()
    const p = post()
    render(<ProfileExpandedPost post={p} onClose={() => {}} identity={null} onOptionsClick={onOptionsClick} />)

    const button = screen.getByLabelText('Post options') as HTMLElement
    expect(button.getAttribute('title')).toBe('Post options')
    fireEvent.click(button)

    expect(onOptionsClick).toHaveBeenCalledTimes(1)
    expect(onOptionsClick.mock.calls[0][0]).toBe(p)
    expect(onOptionsClick.mock.calls[0][1]).toEqual({ x: expect.any(Number), y: expect.any(Number) })
  })
})
