// @vitest-environment jsdom
// Instagram-style card preview: the latest comment shows on the card without
// opening the post first.
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { GMatchFeed, type FeedPost } from './GMatchFeed'

vi.mock('../../utils/api', async (importActual) => ({
  ...(await importActual<typeof import('../../utils/api')>()),
  orbitFetch: vi.fn(),
}))
vi.mock('../../utils/sounds', () => ({
  playPress: vi.fn(), playWin: vi.fn(), playMsgReceive: vi.fn(), playLikeOnce: vi.fn(),
}))
vi.mock('../../services/imageCache', () => ({
  resolveImage: vi.fn(async (u: string) => u),
  devFetchable: vi.fn(() => null),
  cachedImageFor: vi.fn(() => undefined),
}))

import { orbitFetch } from '../../utils/api'

global.IntersectionObserver = vi.fn().mockImplementation((cb) => ({
  observe: vi.fn((el) => cb([{ isIntersecting: true, target: el }])),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
})) as any

const identity = { orbitId: 'me', publicKeyHex: 'aa', privateKeyHex: 'bb' } as never

const post: FeedPost = {
  id: 'preview-post',
  author_id: 'peer-1',
  author_name: 'Peer One',
  created_at: new Date().toISOString(),
  caption: 'A post with comments',
  url: '',
  like_count: 0,
  comment_count: 2,
}

describe('GMatchFeed card comment preview', () => {
  it('fetches and shows the latest comment on the card without opening it', async () => {
    vi.mocked(orbitFetch).mockResolvedValue({
      ok: true,
      json: async () => ([
        { id: 'c1', author_id: 'a', author_name: 'First', text: 'earlier', created_at: new Date().toISOString(), like_count: 0 },
        { id: 'c2', author_id: 'b', author_name: 'Latest', text: 'nice shot', created_at: new Date().toISOString(), like_count: 0 },
      ]),
    } as Response)
    const { container } = render(<GMatchFeed identity={identity} posts={[post]} stories={[]} users={[]} />)
    expect(await screen.findByText('nice shot')).toBeInTheDocument()
    expect(screen.getAllByText('Latest').length).toBeGreaterThan(0)
    expect(vi.mocked(orbitFetch)).toHaveBeenCalledWith('/api/posts/preview-post/comments', {}, identity)
    // Still on the card, not expanded.
    expect(container.querySelector('[data-post-id="preview-post"]')).toBeTruthy()
    expect(document.querySelector('[data-expanded-post="preview-post"]')).toBeNull()
  })
})
