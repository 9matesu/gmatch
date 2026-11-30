import { describe, it, expect, beforeEach } from 'vitest'
import { mediaKeysFor, projectFeed, requiresLocalBytes } from './feedProjection'
import type { FeedPost } from '../../components/feed/GMatchFeed'
import type { OrbitObject } from '@orbit/shared'
import { __resetNameDirectoryForTests, rememberName, rememberSignedName } from '../../game/nameDirectory'

/**
 * Feed projection contract tests.
 *
 * The rules the timeline must keep, independent of React:
 *  - one row per post id, no fabricated rows;
 *  - a source that cannot be identified is absent, never invented;
 *  - an unverified owner claim may not borrow another user's name/avatar;
 *  - a fresh publish outranks the server snapshot until the node indexes it;
 *  - a deleted post never appears from any source.
 */

const me = { orbitId: 'self' }
const base = {
  users: [
    { id: 'peer-1', publicKey: 'pk1', createdAt: '', display_name: 'Peer One' },
  ],
  profilePics: {} as Record<string, string>,
  identity: me,
  myProfile: { displayName: 'Me' },
  items: [] as OrbitObject[],
  deletedPostIds: new Set<string>(),
  archivedPostIds: new Set<string>(),
  optimisticPosts: [] as FeedPost[],
  localPending: [] as FeedPost[],
  pinnedPosts: [] as FeedPost[],
  peerFeedPosts: [] as FeedPost[],
  serverPosts: [] as FeedPost[],
  repostedPosts: [] as FeedPost[],
  myProfilePosts: [] as FeedPost[],
}

function post(id: string, over: Partial<FeedPost> = {}): FeedPost {
  return {
    id,
    author_id: 'peer-1',
    author_name: 'Peer One',
    author_avatar: null,
    url: `https://cdn.test/${id}.jpg`,
    mime_type: 'image/jpeg',
    caption: '',
    created_at: '2026-01-01T00:00:00.000Z',
    like_count: 0,
    comment_count: 0,
    is_liked: false,
    is_saved: false,
    ...over,
  }
}

describe('projectFeed', () => {
  beforeEach(() => __resetNameDirectoryForTests())

  it('dedupes the same id coming from two sources', () => {
    const rows = projectFeed({
      ...base,
      serverPosts: [post('a')],
      optimisticPosts: [post('a')],
    })
    expect(rows.map((r) => r.id)).toEqual(['a'])
  })

  it('paints a locally-held row on FIRST paint, with no empty frame', () => {
    const hash = 'a'.repeat(64)
    const own = post('own-media', {
      author_id: 'self',
      url: `urn:sha256:${hash}`,
      mime_type: 'image/jpeg',
      content_hash: hash,
    } as Partial<FeedPost>)
    // availableMedia is built synchronously from this device's local object
    // store, so the row is in the projection on the very first render.
    const rows = projectFeed({
      ...base, serverPosts: [own], availableMedia: new Set(['own-media', hash]), itemsHydrated: true,
    })
    expect(rows.map((r) => r.id)).toEqual(['own-media'])
    expect(mediaKeysFor(own)).toContain(hash)
    expect(requiresLocalBytes(own)).toBe(true)
  })

  it('keeps a node-served /api/objects row while the local store is still loading', () => {
    // The synchronous gate used to run on `items` alone, which starts [] and
    // hydrates async — so a node with REAL posts painted an empty timeline on
    // first render. Before hydration the gate must not run at all, and a
    // /api/objects row must survive even once it does: the node answers it.
    const nodeRow = post('node-post', {
      url: '/api/objects/2f2a1e7c-6c5f-4f0a-9c2f-9f2b0f1c8a44',
      mime_type: 'image/jpeg',
    })
    expect(projectFeed({
      ...base,
      serverPosts: [nodeRow],
      availableMedia: new Set<string>(),
      itemsHydrated: false,
    }).map((r) => r.id)).toEqual(['node-post'])
    // Once hydrated with an empty set the node row still survives (the node
    // can stream the bytes), as does any content-addressed row whose bytes the
    // swarm ladder can still resolve.
    expect(projectFeed({
      ...base,
      serverPosts: [nodeRow],
      availableMedia: new Set<string>(),
      itemsHydrated: true,
    }).map((r) => r.id)).toEqual(['node-post'])
  })

  it('keeps a bare content address after hydration — ObjectImage owns the reversible hide', () => {
    const cid = 'd'.repeat(64)
    const row = post('cid-post', { url: cid, content_hash: cid } as Partial<FeedPost>)
    // A content hash is resolvable by the swarm/by-hash ladder regardless of
    // the url shape. Dropping it synchronously hid real peer posts forever
    // (there is no event to bring back a row that was never mounted). The
    // tile's own terminal-miss → PEER_ONLINE retry is the reversible path.
    for (const availableMedia of [new Set<string>(), new Set([cid])]) {
      expect(projectFeed({
        ...base, serverPosts: [row], availableMedia, itemsHydrated: true,
      }).map((r) => r.id)).toEqual(['cid-post'])
    }
  })

  it('keeps a descriptor/cid row so its reversible media ladder can run', () => {
    const hash = 'b'.repeat(64)
    const peer = post('peer-media', { url: `magnet:?xt=urn:btih:${'c'.repeat(40)}`, content_hash: hash } as Partial<FeedPost>)
    // The row survives the synchronous gate. If no seeder answers, ObjectImage
    // reports a terminal miss and the tile hides itself reversibly — but that
    // decision belongs to the tile, not the projection.
    expect(projectFeed({ ...base, peerFeedPosts: [peer], availableMedia: new Set<string>(), itemsHydrated: true }).map((r) => r.id)).toEqual(['peer-media'])
    // A text-only post is content and always renders, even with no bytes.
    const text = post('words', { caption: 'just words', url: '', mime_type: 'text/plain' })
    expect(projectFeed({ ...base, serverPosts: [text], availableMedia: new Set<string>(), itemsHydrated: true }).map((r) => r.id)).toEqual(['words'])
    // An http(s) row paints from the network and needs no local proof.
    expect(projectFeed({ ...base, serverPosts: [post('remote')], availableMedia: new Set<string>(), itemsHydrated: true }).map((r) => r.id)).toEqual(['remote'])
  })

  it('shows the current profile name on my own server rows (live rename)', () => {
    const rows = projectFeed({
      ...base,
      serverPosts: [post('mine', { author_id: 'self', author_name: 'Old Name' })],
    })
    expect(rows[0].author_name).toBe('Me')
  })

  it('shows the directory name on a known peer row (live rename)', () => {
    const rows = projectFeed({
      ...base,
      serverPosts: [post('peer', { author_id: 'peer-1', author_name: 'Stale Name' })],
    })
    expect(rows[0].author_name).toBe('Peer One')
  })

  it('lets a fresh publish outrank the server snapshot until the node indexes it', () => {
    const rows = projectFeed({
      ...base,
      serverPosts: [post('old')],
      optimisticPosts: [post('new')],
    })
    expect(rows.map((r) => r.id)).toEqual(['new', 'old'])
  })

  it('keeps a local outbox post while the node has not indexed it yet', () => {
    // The outbox is the render source for the window BEFORE the node echoes
    // the post back. It must still render there.
    const rows = projectFeed({
      ...base,
      serverPosts: [],
      localPending: [post('mine-1', { author_id: 'self', caption: 'from the outbox' })],
    })
    expect(rows.map((r) => r.id)).toEqual(['mine-1'])
    expect(rows[0].caption).toBe('from the outbox')
  })

  it('lets the node row win over the local outbox copy once the node has it', () => {
    // The caption-edit bug: the local outbox copy of a post shadowed the
    // node's edited row, so "Edit post" looked like it did nothing — the
    // server had the new caption and the tile still showed the old one.
    // The node is the authority for node-hosted content; the outbox only
    // covers the window before the node carries the row.
    const rows = projectFeed({
      ...base,
      serverPosts: [post('mine-1', { author_id: 'self', caption: 'edited' })],
      localPending: [post('mine-1', { author_id: 'self', caption: 'stale' })],
    })
    expect(rows.map((r) => r.id)).toEqual(['mine-1'])
    expect(rows[0].caption).toBe('edited')
  })

  it('keeps my own local posts when the node snapshot is empty (offline / timeout)', () => {
    // The "go to profile, come back, everything is gone" bug: the local posts
    // stayed in myProfilePosts but the node snapshot was empty (a timed-out
    // /api/posts request). They must still render.
    const rows = projectFeed({
      ...base,
      serverPosts: [],
      myProfilePosts: [post('mine-1', { author_id: 'self' })],
    })
    expect(rows.map((r) => r.id)).toEqual(['mine-1'])
  })

  it('drops a deleted post from every source', () => {
    const rows = projectFeed({
      ...base,
      serverPosts: [post('a'), post('b')],
      optimisticPosts: [post('a')],
      deletedPostIds: new Set(['a']),
    })
    expect(rows.map((r) => r.id)).toEqual(['b'])
  })

  it('drops a deleted post from the own-profile list', () => {
    // The profile grid is fed by this same projection. A deleted post that
    // survives here is one the user still sees on their profile.
    const rows = projectFeed({
      ...base,
      myProfilePosts: [post('mine-1', { author_id: 'self' }), post('mine-2', { author_id: 'self' })],
      deletedPostIds: new Set(['mine-1']),
    })
    expect(rows.map((r) => r.id)).toEqual(['mine-2'])
  })

  it('drops a deleted local object (the P2P gallery mirror of an old post)', () => {
    const rows = projectFeed({
      ...base,
      items: [{
        id: 'mine-1', owner_id: 'self', is_public: 1,
        mime_type: 'image/jpeg', created_at: '2026-01-01T00:00:00.000Z',
      } as unknown as OrbitObject],
      deletedPostIds: new Set(['mine-1']),
    })
    expect(rows).toHaveLength(0)
  })

  it('never lets an unverified owner claim borrow a directory name or avatar', () => {
    const rows = projectFeed({
      ...base,
      items: [{
        id: 'obj-1', owner_id: 'peer-1', is_public: 1, owner_verified: false,
        mime_type: 'image/jpeg', created_at: '2026-01-01T00:00:00.000Z',
      } as unknown as OrbitObject],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].author_name).toBe('Player')
    expect(rows[0].author_avatar).toBeNull()
  })

  it('resolves the author from the directory for a verified local object', () => {
    const rows = projectFeed({
      ...base,
      items: [{
        id: 'obj-1', owner_id: 'peer-1', is_public: true,
        mime_type: 'image/jpeg', created_at: '2026-01-01T00:00:00.000Z',
      } as unknown as OrbitObject],
    })
    expect(rows[0].author_name).toBe('Peer One')
  })

  it('marks own local objects as "You" and the peer projection keeps its own name', () => {
    const rows = projectFeed({
      ...base,
      items: [{
        id: 'obj-1', owner_id: 'self', is_public: true,
        mime_type: 'image/jpeg', created_at: '2026-01-01T00:00:00.000Z',
      } as unknown as OrbitObject],
    })
    expect(rows[0].author_name).toBe('Me')
  })

  it('keeps a pinned deep-link row that the snapshot does not carry', () => {
    const rows = projectFeed({
      ...base,
      serverPosts: [post('a')],
      pinnedPosts: [post('deep')],
    })
    expect(rows.map((r) => r.id)).toEqual(['deep', 'a'])
  })

  it('flattens a server media array into mediaUrls', () => {
    const withMedia = post('a', {
      media: [{ url: 'one' }, { url: 'two' }],
    } as Partial<FeedPost>)
    const rows = projectFeed({
      ...base,
      serverPosts: [withMedia],
      normalizePost: (p) => {
        const media = (p as unknown as { media?: { url: string }[] }).media
        if (Array.isArray(media) && media.length > 1) {
          return { ...p, mediaUrls: media.map((m) => m.url).filter(Boolean) } as FeedPost
        }
        return p
      },
    })
    expect((rows[0] as FeedPost & { mediaUrls?: string[] }).mediaUrls).toEqual(['one', 'two'])
  })

  it('projects a caption-only local object as a text post, not a broken picture', () => {
    // The old projection invented `/api/objects/<id>` for every local row, so a
    // text-only object became an image tile with no bytes — hidden forever by
    // the no-preview rule even though its words were content.
    const rows = projectFeed({
      ...base,
      items: [{
        id: 'text-1', owner_id: 'self', is_public: 1, caption: 'just words',
        created_at: '2026-01-01T00:00:00.000Z',
      } as unknown as OrbitObject],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].caption).toBe('just words')
    expect(rows[0].url).toBe('')
  })

  it('keeps a local object with media bytes addressable by its object id', () => {
    const rows = projectFeed({
      ...base,
      items: [{
        id: 'obj-1', owner_id: 'self', is_public: 1, mime_type: 'image/jpeg',
        data: new Uint8Array([1, 2, 3]), created_at: '2026-01-01T00:00:00.000Z',
      } as unknown as OrbitObject],
    })
    expect(rows[0].url).toBe('/api/objects/obj-1')
  })

  it('uses a signed profile.update name over a stale node row', () => {
    // The chat already reads the accepted-name directory; the feed used only
    // the capped /api/users page, so a peer who renamed after that page was
    // read stayed "User_xxx" (or their old name) forever in the timeline.
    rememberSignedName('peer-1', 'Renamed Peer')
    const rows = projectFeed({
      ...base,
      users: [{ id: 'peer-1', publicKey: 'pk1', createdAt: '', display_name: 'Old Node Name' }],
      serverPosts: [post('peer', { author_id: 'peer-1', author_name: 'Older Cached Name' })],
    })
    expect(rows[0].author_name).toBe('Renamed Peer')
  })

  it('resolves a peer outside the node page from the name directory', () => {
    rememberSignedName('peer-2', 'Outside The Cap')
    const rows = projectFeed({
      ...base,
      peerFeedPosts: [post('op', { author_id: 'peer-2', author_name: 'User_peer2' })],
    })
    expect(rows[0].author_name).toBe('Outside The Cap')
  })

  it('does not let a Player placeholder from the node row override a signed name', () => {
    rememberSignedName('peer-1', 'Real Name')
    const rows = projectFeed({
      ...base,
      users: [{ id: 'peer-1', publicKey: 'pk1', createdAt: '', display_name: 'Player' }],
      serverPosts: [post('peer', { author_id: 'peer-1', author_name: 'Player' })],
    })
    expect(rows[0].author_name).toBe('Real Name')
  })

  it('never prints a DM self-label as a feed author name', () => {
    // The label a peer wrote about itself in a DM is chat-only. Only a signed
    // profile.update name may replace the node/post name on a feed row.
    rememberName('peer-1', 'I Am Definitely Alice')
    const rows = projectFeed({
      ...base,
      serverPosts: [post('p', { author_id: 'peer-1', author_name: 'Peer One' })],
    })
    expect(rows[0].author_name).toBe('Peer One')
  })

  it('rejects the Player placeholder in the feed even though it is a legal account name', () => {
    // `Player` is a legal display name at PATCH / onboarding (isDefaultPeerName
    // accepts it), but the feed's own fallback must never be mistaken for a
    // real author name from the directory or a stale node row.
    rememberSignedName('peer-1', 'Player')
    const rows = projectFeed({
      ...base,
      users: [{ ...base.users[0], display_name: 'Player' }],
      serverPosts: [post('p', { author_id: 'peer-1', author_name: 'Peer One' })],
    })
    // The row keeps its own name — a `Player` from the directory/node is a
    // placeholder, never an authority that overwrites it.
    expect(rows[0].author_name).toBe('Peer One')
  })

  it('returns an empty timeline when there is no input', () => {
    expect(projectFeed({ ...base })).toEqual([])
  })

  it('lets a signed peer post win over its public gallery mirror', () => {
    // A peer's post is also mirrored in the local gallery as an `is_public`
    // object. That mirror has no content_hash, so when it shadowed the signed
    // operation row the media ladder lost the content address and the tile
    // was hidden as "no preview" — the feed read as empty.
    const signed = post('peer-post', {
      url: 'urn:sha256:abc123',
      content_hash: 'abc123',
      caption: 'from the signed op',
    })
    const rows = projectFeed({
      ...base,
      items: [{
        id: 'peer-post', owner_id: 'peer-1', is_public: 1,
        mime_type: 'image/jpeg', data: new Uint8Array([1, 2, 3]),
        created_at: '2026-01-01T00:00:00.000Z',
      } as unknown as OrbitObject],
      peerFeedPosts: [signed],
    })
    expect(rows.map((r) => r.id)).toEqual(['peer-post'])
    expect(rows[0].content_hash).toBe('abc123')
    expect(rows[0].url).toBe('urn:sha256:abc123')
  })
})