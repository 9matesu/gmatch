import { orbitFetch, type OrbitIdentityLike } from '../utils/api'
import { buildMagnetUri } from '../utils/magnet'
import { announceHeldObjects, registerLocalObject } from '../utils/p2pSwarm'
import { resolveVideoMime, sniffFileHead } from '../utils/media'
import { enqueueOutbox, flushPostOutbox } from './postOutbox'
import { shouldEmitSocialOperation } from './socialPublish'

export interface ForgedMedia {
  id: string
  contentHash: string
  mimeType: string
  sizeBytes: number
  localUrl: string
  magnetUri: string
  /** Present when a signed v1 social operation was durably committed for this
   *  forge (public durable posts). Absent = not eligible or the commit failed;
   *  the legacy outbox remains the product delivery path either way. */
  socialOperationId?: string
}

export async function hashFileSha256(file: File | Blob): Promise<string> {
  const buffer = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * The value to send in a node URL field, or undefined.
 *
 * The node accepts ONLY http(s) in `content_url`/`source_url`; anything else is
 * a 400 `Invalid URL format`. A stale descriptor (`vault://…`, `magnet:`, a bare
 * path) must be OMITTED, never forwarded — the row is still addressable by its
 * `/api/objects/<id>` and its bytes, so dropping the link loses nothing.
 */
export function httpUrlOrUndefined(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  try {
    const u = new URL(trimmed)
    return u.protocol === 'http:' || u.protocol === 'https:' ? trimmed : undefined
  } catch {
    return undefined
  }
}

/**
 * Bytes for the metadata registration, or undefined.
 *
 * The node is the only place a PEER can read a post's media from. Until this
 * existed, a publish registered metadata only and the bytes stayed in this
 * machine's IndexedDB — so `GET /api/objects/:id` answered `bytes missing for
 * row` for everyone else, and for this same user after a reinstall.
 *
 * `data_base64` is the least invasive channel: a registration that carries no
 * bytes is byte-identical on the wire to the old JSON-only body, so a node
 * running older code still accepts it (it ignores the field).
 *
 * Bounded at 1 MB ON PURPOSE. The outbox lives in localStorage, whose whole
 * origin budget is ~5 MB: one 4 MB image (5.3 MB as base64) would blow the
 * quota and `setItem` would fail, silently destroying the outbox — the post
 * AND every other pending write. Bigger media keeps its IndexedDB bytes and
 * relies on the swarm, which is the existing durable path.
 */
const REGISTER_ATTACH_CAP = 1 * 1024 * 1024
/**
 * The immediate (non-durable) register can carry far more: it does NOT go
 * through the localStorage outbox, so the ~5 MB origin budget does not apply.
 * Attaching up to 8 MB here is what puts a large image on the always-on NODE,
 * so the other users can still load it after the author closes the app —
 * "images always delivered" instead of swarm-only.
 */
const IMMEDIATE_ATTACH_CAP = 8 * 1024 * 1024

async function attachBytes(file: File, cap: number): Promise<Record<string, unknown> | undefined> {
  if (file.size > cap) return undefined
  try {
    // arrayBuffer + btoa instead of FileReader: FileReader does not exist in a
    // plain JS runtime (tests, SSR), so an attachment silently vanished there.
    // Chunk the latin1 string so a large image never spreads 8M arguments.
    const bytes = new Uint8Array(await file.arrayBuffer())
    let latin1 = ''
    const CHUNK = 0x8000
    for (let i = 0; i < bytes.length; i += CHUNK) {
      latin1 += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
    }
    const b64 = btoa(latin1)
    if (!b64) return undefined
    // No hash travels with the bytes on purpose: the node hashes what it STORES.
    // The client can only hash the file it holds (pre-crop / pre-metadata-strip),
    // which legitimately differs from the canonical row bytes - sending it would
    // make every real post look like a mismatch.
    return { data_base64: b64, data_mime: file.type || 'application/octet-stream' }
  } catch {
    return undefined
  }
}

export async function forgeMediaLocally(
  file: File,
  // Loose like-type: callers hold local IdentityLike shapes (encryption keys
  // optional); identity passes straight through to orbitFetch, which already
  // accepts this contract and skips sealing without encryption keys.
  identity: OrbitIdentityLike,
  options: {
    caption?: string
    postCaption?: string
    location?: string
    isPublic?: boolean
    isStory?: boolean
    isAvatar?: boolean
    isChat?: boolean
    postGroup?: string
    tags?: string
    recipients?: string
    /** Display-name snapshot for the gossip envelope (falls back to storage). */
    authorName?: string
    /** Phase 3 durable publish: local commit first, metadata register + gossip
     *  queued through the persisted outbox and retried on reconnect/boot. The
     *  call never throws on network failure — the post stays local-first. */
    durable?: boolean
    /** Optional provider link for the row. Only an http(s) value is ever sent:
     *  a descriptor (`vault://`, `magnet:`, a bare path) is DROPPED, because the
     *  node's URL field rejects anything but http(s) with `Invalid URL format`
     *  — the exact 400 a bugged/stale descriptor row produced on re-register. */
    contentUrl?: string
    sourceUrl?: string
  } = {}
): Promise<ForgedMedia> {
  const contentHash = await hashFileSha256(file)
  const objectId = crypto.randomUUID()
  const magnetUri = buildMagnetUri(contentHash.slice(0, 40), options.caption || file.name)

  // Recover a lost video MIME (empty File.type on Windows/Electron MP4s):
  // without this the row registers as application/octet-stream and every
  // render gate treats video bytes as an image.
  let mimeType = file.type || 'application/octet-stream'
  if (!file.type || file.type === 'application/octet-stream') {
    const recovered = resolveVideoMime({
      type: file.type,
      name: file.name,
      bytes: await sniffFileHead(file).catch(() => null),
    })
    if (recovered) mimeType = recovered
  }

  // 1. Seed into the swarm store immediately (both by objectId and contentHash).
  // registerLocalObject persists to IndexedDB, so the bytes stay on this
  // machine's disk (packaged app) and this client keeps retransmitting them
  // to peers on SWARM_WANT after restarts. Owner/kind flags travel with the
  // bytes so gallery rebuilds never mistake a post/story/chat for a card.
  registerLocalObject(objectId, file, {
    ownerId: identity.orbitId,
    isPublic: options.isPublic ?? true,
    isStory: options.isStory ?? false,
    isAvatar: options.isAvatar ?? false,
    isChat: options.isChat ?? false,
  })
  registerLocalObject(contentHash, file)
  // Advertise the bytes NOW: a peer already online asks on SWARM_HAVE instead
  // of waiting for the next boot hydration or PEER_ONLINE wave. No transport
  // yet (browser dev / pre-swarm) makes this a cheap no-op.
  announceHeldObjects()

  // 2. Keep a local reference for instant render (session object URL).
  // NOTE: the Electron vault is URL-keyed for http(s) fetches only — it
  // cannot pin a local:// blob, so don't call it here.
  let localUrl = ''
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    localUrl = URL.createObjectURL(file)
  }
  let socialOperationId: string | undefined

  // 3. Register metadata with the backend. The bytes travel WITH the
  // registration when they are small enough: the node is where a peer reads a
  // post from, and a row without bytes answers `bytes missing for row` for
  // everyone but the machine that authored it (and for that same user after a
  // reinstall). A node that does not know `data_base64` ignores the field, so
  // this stays compatible with an older server.
  const contentUrl = httpUrlOrUndefined(options.contentUrl)
  const sourceUrl = httpUrlOrUndefined(options.sourceUrl)
  const payload = {
    id: objectId,
    content_hash: contentHash,
    size_bytes: file.size,
    mime_type: mimeType,
    magnet_uri: magnetUri,
    caption: options.caption || null,
    post_caption: options.postCaption || options.caption || null,
    location: options.location || null,
    is_public: options.isPublic ?? true,
    is_story: options.isStory ?? false,
    is_avatar: options.isAvatar ?? false,
    is_chat: options.isChat ?? false,
    post_group: options.postGroup || null,
    tags: options.tags || null,
    recipients: options.recipients || null,
    ...(contentUrl ? { content_url: contentUrl } : {}),
    ...(sourceUrl ? { source_url: sourceUrl } : {}),
    ...(await attachBytes(file, options.durable ? REGISTER_ATTACH_CAP : IMMEDIATE_ATTACH_CAP)),
  }

  const gossipable = (options.isPublic ?? true) && !options.isStory && !options.isAvatar && !options.isChat
  const gossipInput = gossipable
    ? {
        id: objectId,
        contentHash,
        mimeType,
        sizeBytes: file.size,
        magnetUri,
        caption: options.postCaption || options.caption,
        location: options.location || undefined,
        tags: options.tags || undefined,
        postGroup: options.postGroup || null,
        authorName: options.authorName,
      }
    : null

  if (options.durable) {
    // Phase 3 durable publish: the local commit above (swarm seed + session
    // URL) is already done, so the post is visible and survives restart even
    // with the network down. Register + gossip are queued and driven by
    // flushPostOutbox (this call, plus boot/reconnect), never blocking publish.
    enqueueOutbox({ objectId, postGroup: options.postGroup ?? null, registerBody: payload, gossipInput })
    void flushPostOutbox(identity).catch(() => { })

    // A durable post with big media CANNOT carry its bytes in the outbox: the
    // 1 MB cap is deliberate (localStorage's whole origin budget is ~5 MB).
    // But the node accepts up to 8 MB on the immediate register path, so send
    // the bytes in ONE extra, fire-and-forget register using the SAME id. It is
    // idempotent: the node stores the attached bytes BEFORE its existing-row
    // check, so this works whether the outbox flush created the row first or
    // not, and a retry never duplicates the post. Without this, a large image
    // lives only in this device's IndexedDB and becomes unreachable the moment
    // the author is offline and no peer is seeding ("swarm-only").
    if (file.size > REGISTER_ATTACH_CAP && file.size <= IMMEDIATE_ATTACH_CAP) {
      void attachBytes(file, IMMEDIATE_ATTACH_CAP)
        .then((attached) => attached
          ? orbitFetch('/api/objects/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, ...attached }),
          }, identity)
          : undefined)
        .catch(() => { /* offline: the outbox still retries the metadata */ })
    }

    // Experimental v1 protocol bookkeeping (roadmap L1/L4): public durable
    // feed posts also commit a SIGNED post.create operation to the durable
    // operation log. Additive only — a failure here never breaks the share,
    // the field's absence on ForgedMedia is the honest signal.
    if (shouldEmitSocialOperation(options)) {
      try {
        const { publishSignedPostOperation } = await import('./socialPublish')
        const { sharedSocialOperationLog } = await import('./socialOperationLog')
        const operation = await publishSignedPostOperation(identity, {
          objectId,
          contentCid: contentHash,
          mimeType,
          sizeBytes: file.size,
          caption: options.postCaption || options.caption,
          tags: options.tags,
        }, sharedSocialOperationLog())
        socialOperationId = operation.operationId
      } catch (error) {
        console.warn('[socialPublish] v1 operation commit skipped:', error instanceof Error ? error.message : error)
      }
    }
  } else {
  const res = await orbitFetch('/api/objects/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, identity)

  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throw new Error(err?.error || 'Failed to register media metadata with central node')
  }

  // 4. Self-hosting relay (plan G1): gossip PUBLIC posts so other nodes can
  // pull them into their own dbs. Stories/avatars/chats/DMs never gossip —
  // same flags as the register payload above. Fire-and-forget: the post is
  // already live locally; relay failure must not fail the share.
  if (gossipInput) {
    try {
      const { gossipOwnPost } = await import('./gossip')
      void gossipOwnPost(identity, gossipInput).catch(() => { })
    } catch {
      /* gossip unavailable (tests/SSR) */
    }
  }
  }

  return {
    id: objectId,
    contentHash,
    mimeType,
    sizeBytes: file.size,
    localUrl,
    magnetUri,
    socialOperationId,
  }
}
