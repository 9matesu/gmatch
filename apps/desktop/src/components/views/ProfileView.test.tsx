// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import userEvent from '@testing-library/user-event'
import { ProfileView } from './ProfileView'
import { useGame } from '../../game/store'

vi.mock('../../hooks/useCropper', () => ({
  useCropper: () => ({ crop: vi.fn().mockResolvedValue({ dataUrl: '', file: null }), cropper: null }),
}))
vi.mock('../../utils/sounds', () => ({ playPress: vi.fn(), playWin: vi.fn() }))
vi.mock('../../utils/profile', () => ({ saveUserProfile: vi.fn() }))

vi.mock('../../game/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../game/store')>()
  // Reactive snapshot: a claim writes to the real store, so the shelf must see
  // the new claimed id without a manual re-render.
  let cached: any = null
  let cachedBase: any = null
  const getSnapshot = () => {
    const base = actual.useGame.getState()
    if (cached === null || cachedBase !== base) {
      cachedBase = base
      cached = { ...base }
    }
    return cached
  }
  const useGame = Object.assign(
    (selector: (s: any) => unknown) => selector(useSyncExternalStore(actual.useGame.subscribe, getSnapshot)),
    {
      getState: actual.useGame.getState,
      setState: actual.useGame.setState,
      subscribe: actual.useGame.subscribe,
    },
  )
  return { ...actual, useGame }
})
vi.mock('../cards/GameCard', () => ({
  GameCard: ({ name, clicker, interactive }: any) => (
    <div data-testid="shelf-card" data-clicker={clicker ? 'true' : 'false'} data-interactive={String(interactive)}>{name}</div>
  ),
}))

const identity = { orbitId: 'me', publicKey: 'pk' } as any
const post = {
  id: 'profile-text-1', author_id: 'me', author_name: 'Me', caption: 'Words to repost',
  url: '', created_at: '2026-10-26T12:00:00.000Z', like_count: 0, comment_count: 0,
} as any

beforeEach(() => {
  useGame.getState().resetGame()
})

function renderProfile(onRepostPost: (p: any) => void, cards: any[] = []) {
  const noop = vi.fn()
  render(
    <ProfileView
      identity={identity}
      myUser={{ id: 'me', display_name: 'Me' } as any}
      profilePics={{}}
      feedPosts={[post]}
      savedPosts={[]}
      myCards={cards}
      repostedPosts={[]}
      followingIds={[]}
      myProfile={{ displayName: 'Me', tags: [], isAdmin: false, pfpUrl: '', bio: '', website: '' }}
      toast={noop}
      setShowSettingsModal={noop}
      setFollowersModalState={noop as any}
      setExpandedItemId={noop}
      setMyProfile={noop as any}
      setProfilePics={noop as any}
      loadUsers={noop}
      setArchivedPostIds={noop as any}
      setDeletedPostIds={noop as any}
      deletePostOnServer={vi.fn().mockResolvedValue('deleted')}
      users={[]}
      onSendDm={vi.fn().mockResolvedValue(true)}
      onPersistLike={vi.fn().mockResolvedValue(undefined)}
      onPersistSave={noop}
      onPersistComment={vi.fn().mockResolvedValue(null)}
      onSelectUser={noop}
      onOpenNetwork={noop}
      shareGroups={[]}
      onRepostPost={onRepostPost}
    />,
  )
}

describe('ProfileView repost prop chain', () => {
  it('passes onRepostPost to the profile text card as exactly one action', async () => {
    const onRepostPost = vi.fn()
    renderProfile(onRepostPost)
    const actions = screen.getAllByRole('button', { name: 'Repost to Profile' })
    expect(actions).toHaveLength(1)
    await userEvent.click(actions[0])
    expect(onRepostPost).toHaveBeenCalledTimes(1)
    expect(onRepostPost).toHaveBeenCalledWith(post)
  })
})

describe('ProfileView collections shelf', () => {
  const collectionCards = [
    { id: 'obj-1', card_id: 'card-1', name: 'Alpha', tags: ['space', 'neon'], creator_id: 'alice',
      rarity: 'common', value: 0, content_url: 'https://example.test/a.jpg', mime_type: 'image/jpeg',
      created_at: '2026-01-01T00:00:00Z', owner_id: 'me', size_bytes: 1 },
    { id: 'obj-2', card_id: 'card-2', name: 'Beta', tags: ['space', 'neon'], creator_id: 'bob',
      rarity: 'copper', value: 0, content_url: 'https://example.test/b.jpg', mime_type: 'image/jpeg',
      created_at: '2026-01-01T00:00:00Z', owner_id: 'me', size_bytes: 1 },
    { id: 'obj-3', card_id: 'card-3', name: 'Gamma', tags: ['space', 'neon'], creator_id: 'carol',
      rarity: 'silver', value: 0, content_url: 'https://example.test/c.jpg', mime_type: 'image/jpeg',
      created_at: '2026-01-01T00:00:00Z', owner_id: 'me', size_bytes: 1 },
  ]

  it('shows the real local bonus and flips to claimed on one click', async () => {
    renderProfile(vi.fn(), collectionCards)
    const shelf = screen.getByLabelText('Profile collections')
    expect(within(shelf).getByText('Collections (1)')).toBeInTheDocument()
    // weights 1+2+3 = 6 -> 600 pts, floor(6/3)=2 shards; g$ value is 0.
    expect(within(shelf).getByText('+600 pts · +2 shards')).toBeInTheDocument()
    const claim = within(shelf).getByRole('button', { name: /^Claim set / })
    await userEvent.click(claim)
    expect(within(shelf).getByRole('button', { name: /claimed$/ })).toBeDisabled()
    expect(within(shelf).getByText('Claimed')).toBeInTheDocument()

    const s = useGame.getState()
    expect(s.points).toBe(600)
    expect(s.shards).toBe(2)
    expect(s.claimedCollections).toHaveLength(1)
  })
})
