import type { FeedPost } from '../../components/feed/GMatchFeed'
import { readPostContent, type PostLike } from '../../components/feed/postModel'
import { resolveObjectRefId } from '../../utils/objectRef'
import { isContentAddress } from '../../utils/contentAddressedMedia'
import { findUserById } from '../../utils/userLookup'
import { signedNameFor } from '../../game/nameDirectory'
import { isDefaultPeerName, type User } from '@orbit/shared'

/**
 * Feed projection: the PURE half of the timeline.
 *
 * `App.tsx` used to build `feedPosts` inline (110 lines of merging in a useMemo).
 * The rule here is the same one the UI keeps: one row per post, no fabricated
 * row, and a source that cannot be identified is simply absent.
 *
 * Sources, in the order they outrank each other:
 *   1. optimistic (just published, not yet on the node)
 *   2. local durable outbox (survives a reload)
 *   3. pinned (deep link to a post the snapshot does not carry)
 *   4. peer-replicated rows from the operation log (L4)
 *   5. server snapshot
 *   6. reposts
 *   7. local/P2P public objects
 *   8. own profile posts fetched explicitly
 *
 * Nothing here reads the network, IndexedDB or localStorage: every input is an
 * argument, so the merge is unit-testable without rendering the app.
 */

export interface FeedProjectionInput {
  /** Locally-held objects (gallery/swarm store); a public one is a feed row. */
  items: readonly OrbitObjectLike[]
  /** Posts the user just published, before the node has indexed them. */
  optimisticPosts: readonly FeedPost[]
  /** Own durable posts the node has not echoed back yet. */
  localPending: readonly FeedPost[]
  /** A deep-linked post pinned by id. */
  pinnedPosts: readonly FeedPost[]
  /** Peer-replicated rows projected from the operation log. */
  peerFeedPosts: readonly FeedPost[]
  /** The server snapshot. */
  serverPosts: readonly FeedPost[]
  /** Reposted rows. */
  repostedPosts: readonly FeedPost[]
  /** Own posts fetched explicitly (author_id query). */
  myProfilePosts: readonly FeedPost[]
  /** Ids hidden by the user (deleted posts). */
  deletedPostIds: ReadonlySet<string>
  /** Ids the user archived. */
  archivedPostIds: ReadonlySet<string>
  /** The directory, for author name/avatar resolution. */
  users: readonly User[]
  /** Cached avatars by orbit id. */
  profilePics: Readonly<Record<string, string>>
  /** The current identity (null in a fresh install). */
  identity: { orbitId: string } | null
  /** The current profile (display name for "You"). */
  myProfile: { displayName: string }
  /** Server media arrays -> `mediaUrls` for the carousel. */
  normalizePost?: (post: FeedPost) => FeedPost
  /**
   * Keys whose bytes THIS device actually holds (object id + content hash,
   * plus the encrypted disk-cache index and the vault refs). A media row that
   * needs local bytes is excluded unless one of its keys is here — decided in
   * the projection, so no empty card is ever painted and no per-tile timer has
   * to remove it later. Text-only rows ignore this.
   * Undefined means "no gate" (pure callers without a local store, or a feed
   * whose local store has not hydrated yet).
   */
  availableMedia?: ReadonlySet<string>
  /**
   * True once the caller's local object store has finished hydrating. Until
   * then `availableMedia` is knowingly incomplete (it starts empty), so the
   * gate MUST NOT run — an empty first paint is worse than a row that briefly
   * resolves through ObjectImage's reversible hide. The caller passes this
   * only after its async gallery/indexedDB read settles.
   */
  itemsHydrated?: boolean
}

/**
 * Rows whose media cannot come from the network: a bare object id, an
 * `/api/objects` path, a `urn:`/`magnet:` descriptor or a content hash. A
 * text-only row is content and always renders; an http(s)/blob/data/gmcache
 * row paints directly and needs no local proof.
 */
export function requiresLocalBytes(post: FeedPost): boolean {
  const media = readPostContent(post as PostLike).media ?? []
  if (media.length === 0) return false
  return media.some((item) => {
    const url = (item.url || '').trim()
    if (!url) return true
    return !/^(https?:|data:|blob:|gmcache:|vault:|idle-file:)/i.test(url)
  })
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A row the synchronous availability gate must NOT drop.
 *
 * Two kinds survive, for the same reason — `ObjectImage` owns their reversible
 * "no bytes yet" hide, so a synchronous drop here would hide them before the
 * resolver ever runs (and there is no event to bring them back):
 *
 *   1. A row the NODE can serve from its own object route: `/api/objects/<id>`,
 *      a bare UUID (mapped to that route), or a urn whose inner id is a UUID.
 *   2. A row with a CONTENT HASH. Its bytes are addressed by sha256, not by the
 *      url shape; `useObjectImage` asks the swarm by hash and verifies. A peer
 *      post's url is often `urn:sha256:<64hex>` (the hash itself, not a UUID),
 *      which the old shape test rejected — so a real peer post was dropped at
 *      projection time and its tile never mounted. That was the "can't see a
 *      cross-node peer's posts" bug.
 */
export function isNodeServablePost(post: FeedPost): boolean {
  const hash = (post as FeedPost & { content_hash?: string | null }).content_hash
  if (typeof hash === 'string' && /^[0-9a-f]{40,64}$/i.test(hash)) return true
  const media = readPostContent(post as PostLike).media ?? []
  return media.some((item) => {
    const url = (item.url || '').trim()
    if (/^\/api\/objects\//i.test(url)) return true
    const id = resolveObjectRefId(url) || (item as { id?: string }).id
    return Boolean(id && UUID_RE.test(id))
  })
}

/** Every local key a row can be proved by: id, content hash and ref id. */
export function mediaKeysFor(post: FeedPost): string[] {
  const keys = new Set<string>()
  if (post.id) keys.add(post.id)
  const declared = (post as FeedPost & { content_hash?: string | null }).content_hash
  if (declared) keys.add(declared)
  const media = readPostContent(post as PostLike).media ?? []
  for (const item of media) {
    const id = resolveObjectRefId(item.url) || item.id
    if (id) keys.add(id)
    if (isContentAddress(id)) keys.add(id.toLowerCase())
  }
  return [...keys]
}

/** The subset of an `OrbitObject` the feed reads. Kept structural so tests can
 *  pass plain objects and callers need not import the full type. */
export interface OrbitObjectLike {
  id: string
  owner_id?: string | null
  content_url?: string | null
  source_url?: string | null
  data?: unknown
  url?: string | null
  mime_type?: string | null
  caption?: string | null
  post_caption?: string | null
  location?: string | null
  tags?: unknown
  created_at?: string | null
  likes_count?: number | null
  like_count?: number | null
  comment_count?: number | null
  is_public?: number | boolean | null
  owner_verified?: boolean | null
  author_name?: string | null
  sender_name?: string | null
}

function isMediaVideo(url: string): boolean {
  return /\.(?:mp4|webm|mov|m4v)(?:$|\?)/i.test(url)
}

/**
 * `Player` is the feed's own placeholder, not a global default: the shared
 * gate must keep accepting it as a real account name for PATCH / onboarding,
 * so the feed rejects it here, at the only place it can leak into a byline.
 */
function isFeedPlaceholder(name?: string | null): boolean {
  return !name || isDefaultPeerName(name) || name.trim().toLowerCase() === 'player'
}

/**
 * A name worth showing for an author. ONLY the trusted name class — signed
 * `profile.update` names and the node's own directory — is consulted here; a
 * self-declared DM label is chat-only and never becomes a byline. Minted
 * fallbacks (`User_<hex>`, `Player`) are never names, wherever they came from.
 */
function acceptedAuthorName(id: string | null | undefined, users: readonly User[]): string | undefined {
  if (!id) return undefined
  const remembered = signedNameFor(id)
  if (remembered && !isFeedPlaceholder(remembered)) return remembered
  const row = findUserById(users, id)
  if (row?.display_name && !isFeedPlaceholder(row.display_name)) return row.display_name
  return undefined
}

/**
 * Read a local object through the same `{ text, media? }` model the renderer
 * uses. A public object with bytes (or a mime type) is addressable by its id;
 * a caption-only row with no bytes and no url is a TEXT post, so the projection
 * must not invent a media url that would then be hidden for missing bytes.
 */
function objectPostContent(obj: OrbitObjectLike): { text: string; url: string; mimeType?: string } {
  const rawData = obj.data
  const legacyDataUrl = typeof rawData === 'string' && rawData.length > 0 ? rawData : ''
  const hasBytes = rawData != null && typeof rawData !== 'string'
  const source: PostLike = {
    id: obj.id,
    caption: obj.caption || obj.post_caption || '',
    url: obj.content_url || obj.source_url || legacyDataUrl || obj.url
      || (hasBytes || obj.mime_type ? `/api/objects/${obj.id}` : ''),
    mime_type: obj.mime_type,
  }
  const content = readPostContent(source)
  const media = content.media?.[0]
  return {
    text: content.text,
    url: media?.url || '',
    mimeType: media?.mimeType,
  }
}

/**
 * Build the visible timeline. Pure: same inputs -> same array (new reference,
 * but React only re-renders when a row actually changed, which is what
 * `sameTimeline` is for at the call site).
 */
export function projectFeed(input: FeedProjectionInput): FeedPost[] {
  const {
    items, optimisticPosts, localPending, pinnedPosts, peerFeedPosts,
    serverPosts, repostedPosts, myProfilePosts, deletedPostIds, archivedPostIds,
    users, profilePics, identity, myProfile, normalizePost, availableMedia, itemsHydrated,
  } = input

  const selfId = identity?.orbitId ?? null
  const normalize = normalizePost ?? ((p: FeedPost) => p)

  // Server snapshot: normalized + not deleted.
  const serverVisible = serverPosts
    .filter((p) => !deletedPostIds.has(p.id))
    .map(normalize)

  // Local public objects -> rows. An unverified owner claim is a relay, not a
  // proof: it may not borrow another user's directory name or avatar.
  const seenServerIds = new Set(serverVisible.map((p) => p.id))
  // A peer's signed operation is the authority for its own post. The same post
  // is often mirrored locally as an `is_public` gallery object with no
  // content_hash; that mirror used to shadow the signed row, so the media
  // ladder lost the content address and the tile was hidden as "no preview".
  const peerIds = new Set(peerFeedPosts.filter((p) => !deletedPostIds.has(p.id)).map((p) => p.id))
  // Local objects whose owner claim was NOT verified: they may never borrow a
  // directory name/avatar, so the live-name pass must skip them.
  const unverifiedIds = new Set<string>()
  const localPublicPosts: FeedPost[] = items
    .filter((obj) => (obj.is_public === 1 || obj.is_public === true) && !deletedPostIds.has(obj.id) && !seenServerIds.has(obj.id) && !peerIds.has(obj.id))
    .map((obj) => {
      const isSelf = !!selfId && obj.owner_id === selfId
      const unverified = obj.owner_verified === false
      if (unverified) unverifiedIds.add(obj.id)
      const authorUser = !isSelf && !unverified && obj.owner_id
        ? findUserById(users, obj.owner_id)
        : null
      const trustedName = authorUser?.display_name && !isFeedPlaceholder(authorUser.display_name)
        ? authorUser.display_name : undefined
      const claimedName = (obj.author_name || obj.sender_name) && !isFeedPlaceholder(obj.author_name || obj.sender_name)
        ? (obj.author_name || obj.sender_name)! : undefined
      const authorName = isSelf
        ? (myProfile.displayName || 'You')
        : (trustedName || claimedName || 'Player')
      const authorAvatar = isSelf
        ? (profilePics[selfId ?? ''] || null)
        : (authorUser?.pfp_url || (!unverified && obj.owner_id ? profilePics[obj.owner_id] : null) || null)
      // One model for this row: words + optional media. No fabricated url for
      // a caption-only object — that would make a text post look like a broken
      // picture and get hidden by the no-preview rule.
      const content = objectPostContent(obj)
      return {
        id: obj.id,
        author_id: obj.owner_id || selfId || 'peer',
        author_name: authorName,
        author_avatar: authorAvatar,
        url: content.url,
        mime_type: content.mimeType || (isMediaVideo(content.url) ? 'video/mp4' : undefined),
        caption: content.text,
        location: obj.location || '',
        tags: Array.isArray(obj.tags) ? obj.tags as string[] : [],
        created_at: obj.created_at || new Date().toISOString(),
        like_count: obj.likes_count || obj.like_count || 0,
        comment_count: obj.comment_count || 0,
        is_liked: false,
        is_saved: false,
        is_archived: archivedPostIds.has(obj.id),
      }
    })

  // A just-uploaded post outranks the server snapshot until the node indexes it.
  // Deduped by id, so the tile never appears twice once the row lands.
  const optimisticVisible = optimisticPosts.filter(
    (p) => !deletedPostIds.has(p.id) && !seenServerIds.has(p.id) && !localPublicPosts.some((l) => l.id === p.id),
  )

  // A deep-linked post the snapshot does not carry yet. Same dedupe rule.
  const pinnedVisible = pinnedPosts.filter(
    (p) => !deletedPostIds.has(p.id) && !seenServerIds.has(p.id),
  )

  // Peer-replicated rows: same media objectId as server/local rows, so a post
  // read from any source is ONE tile.
  const knownIds = new Set([
    ...seenServerIds,
    ...localPublicPosts.map((p) => p.id),
    ...optimisticVisible.map((p) => p.id),
  ])
  const peerVisible = peerFeedPosts
    .filter((p) => !deletedPostIds.has(p.id) && !knownIds.has(p.id))
    .map((p) => {
      const isSelf = !!selfId && p.author_id === selfId
      const author = findUserById(users, p.author_id)
      const trustedName = author?.display_name && !isFeedPlaceholder(author.display_name)
        ? author.display_name : undefined
      if (!isSelf && !author && !trustedName) return p
      return {
        ...p,
        ...(isSelf ? { author_name: myProfile.displayName || 'You' }
          : trustedName ? { author_name: trustedName } : {}),
        author_avatar: isSelf
          ? (profilePics[selfId ?? ''] || null)
          : (author?.pfp_url || p.author_avatar || null),
      }
    })

  // Own profile posts: dedupe against the server snapshot.
  const myProfileVisible = myProfilePosts.filter(
    (p) => !deletedPostIds.has(p.id) && !seenServerIds.has(p.id),
  )

  // The outbox is the render source for the window BEFORE the node echoes a
  // post back. Once the node carries the row, the NODE is the authority: the
  // local copy still holds the post as it was published (its old caption, its
  // old counts), and a stale local copy that SHADOWS the node's row made
  // "Edit post" look like it did nothing — the server had the new caption and
  // the tile still showed the old one. Same rule as the optimistic rows.
  const localPendingVisible = localPending.filter(
    (p) => !deletedPostIds.has(p.id) && !seenServerIds.has(p.id),
  )

  // One row per post: the local (durable) copy and the session optimistic copy
  // describe the same id, and without this a fresh publish rendered twice.
  const merged = [
    ...optimisticVisible, ...localPendingVisible, ...pinnedVisible, ...peerVisible,
    ...serverVisible, ...repostedPosts, ...localPublicPosts, ...myProfileVisible,
  ]
  // Live name/avatar: a row always shows the CURRENT name/avatar of its author
  // — MY profile for my rows, the directory for a known peer — whatever source
  // the row came from (the server snapshot froze the old name). One pass, so
  // every source is covered and an already-correct row is unchanged.
  const seen = new Set<string>()
  const out: FeedPost[] = []
  for (const p of merged) {
    if (seen.has(p.id)) continue
    // Deterministic, synchronous availability gate: a row that needs local
    // bytes and has none is NOT in the timeline at all. No empty card, no
    // "No preview" strip, no timer that deletes it a second later. Another
    // source of the same id may still carry a provable key, so do not mark it
    // seen when this one is skipped. The gate ONLY runs after the caller's
    // local store has hydrated; before that the set is knowingly incomplete
    // and would empty a real feed. A node-served object row always survives —
    // the node answers it, and ObjectImage owns the reversible hide.
    if (itemsHydrated && availableMedia && requiresLocalBytes(p) && !isNodeServablePost(p)
        && !mediaKeysFor(p).some((k) => availableMedia.has(k))) continue
    seen.add(p.id)
    if (selfId && p.author_id === selfId) {
      out.push({
        ...p,
        author_name: myProfile.displayName || 'You',
        author_avatar: profilePics[selfId] || p.author_avatar,
      })
      continue
    }
    if (unverifiedIds.has(p.id)) {
      out.push(p)
      continue
    }
    const author = p.author_id ? findUserById(users, p.author_id) : null
    const knownName = acceptedAuthorName(p.author_id, users)
    if (knownName || author?.pfp_url) {
      out.push({
        ...p,
        ...(knownName ? { author_name: knownName } : {}),
        author_avatar: author?.pfp_url || p.author_avatar,
      })
      continue
    }
    out.push(p)
  }
  return out
}