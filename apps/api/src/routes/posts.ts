import { Hono } from 'hono'
import { orbitAuth } from '../middleware/auth'
import type { D1Turso } from '../db'
import type { LocalBlobStore } from '../blob'
import { purgeObjectLikes } from '../game'
import { reportContent, ReportError } from '../reports'
import { promoteLobbyImageToPost } from '../lobby'
import { generateFallbackName } from '@orbit/shared'
import { findDisplayName } from '../common/userLookup'

type Bindings = {
  DB: D1Turso
  BUCKET?: LocalBlobStore
}

export const posts = new Hono<{ Bindings: Bindings, Variables: { orbitId: string, publicKeyHex: string } }>()

posts.use('*', orbitAuth)

// Backfill this user's old lobby uploads into permanent owner posts. New
// uploads are promoted at creation time; this endpoint handles pre-existing rows.
posts.post('/migrate-lobby', async (c) => {
  const orbitId = c.get('orbitId')
  const rows = await c.env.DB.prepare(`
    SELECT id, owner_id, content_url, mime_type, caption, tags, likes_count, created_at
    FROM LobbyImages WHERE owner_id = ? AND content_url IS NOT NULL AND content_url != ''
  `).bind(orbitId).all<any>()
  let migrated = 0
  for (const image of rows.results || []) {
    if (await promoteLobbyImageToPost(c.env.DB, c.env.BUCKET, image)) migrated += 1
  }
  return c.json({ migrated, candidates: rows.results?.length || 0 })
})

function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return []
  return raw
    .split(/[\n,]+/)
    .map((t) => t.trim().replace(/^#/, '').toLowerCase())
    .filter((t) => t.length > 0 && t.length <= 30)
    .slice(0, 10)
}

async function postRow(db: D1Turso, orbitId: string, id: string): Promise<any> {
  return db
    .prepare(`
      SELECT o.id, o.owner_id, o.size_bytes, o.mime_type, o.created_at, o.content_url,
             COALESCE(o.post_caption, o.caption) as caption, o.location, o.post_tags,
             o.like_count, o.comment_count, o.share_count, o.is_story, o.hidden_at, o.post_group,
             COALESCE(o.is_archived, 0) as is_archived,
             u.display_name as author_name, u.pfp_url as author_pfp,
             (SELECT COUNT(*) FROM PostLikes pl WHERE pl.object_id = o.id AND pl.user_id = ?) as is_liked,
             (SELECT COUNT(*) FROM Saves s WHERE s.object_id = o.id AND s.user_id = ?) as is_saved,
             (SELECT COUNT(*) FROM Followers f WHERE f.follower_id = ? AND f.followee_id = o.owner_id AND f.accepted = 1) as is_following
      FROM Objects o
      LEFT JOIN Users u ON u.id = o.owner_id
      WHERE o.id = ? AND o.is_public = 1 AND o.hidden_at IS NULL
        AND (o.owner_id = ? OR COALESCE(o.is_archived, 0) = 0)
    `)
    .bind(orbitId, orbitId, orbitId, id, orbitId)
    .first<any>()
}

// A text-only object has NO bytes: it must not be given an invented object URL
// (the renderer would then report a terminal media miss and hide the words).
// A text/url link post keeps its http(s) content_url and stays media.
function isTextOnlyRow(row: any): boolean {
  return row?.mime_type === 'text/plain' && Number(row.size_bytes || 0) === 0 && !row.content_url;
}

function serializePost(row: any): any {
  // Prefer a resolvable media URL: content_url may be urn:sha256:/magnet: from
  // imported posts; fall back to the canonical /api/objects/<id> route so the
  // client can always stream the local P2P copy. Text rows carry no bytes.
  const textOnly = isTextOnlyRow(row);
  const mediaUrl = textOnly ? undefined : (/^https?:/i.test(row.content_url || '')
    ? row.content_url
    : `/api/objects/${row.id}`);
  return {
    id: row.id,
    author_id: row.owner_id,
    author_name: row.author_name?.trim() || generateFallbackName(row.owner_id),
    author_avatar: row.author_pfp || null,
    url: mediaUrl,
    mime_type: row.mime_type || 'image/jpeg',
    // A text-primary row can still lead a post_group: keep its real media
    // siblings. `url` stays empty below for a true text-only row.
    media: Array.isArray(row.media) && row.media.length > 0 ? row.media : undefined,
    caption: row.caption || null,
    location: row.location || null,
    tags: parseTags(row.post_tags),
    created_at: row.created_at,
    like_count: Number(row.like_count || 0),
    comment_count: Number(row.comment_count || 0),
    share_count: Number(row.share_count || 0),
    is_archived: Number(row.is_archived || 0),
    is_story: Number(row.is_story || 0),
    is_liked: Number(row.is_liked || 0) > 0,
    is_saved: Number(row.is_saved || 0) > 0,
    is_following: Number(row.is_following || 0) > 0,
  }
}

// Real-time push: broadcast a freshly-created public post to every connected
// feed client so the timeline updates without a reload.
export async function broadcastNewPost(db: D1Turso, objectId: string): Promise<void> {
  try {
    const row = await db.prepare(`
      SELECT o.id, o.owner_id, o.size_bytes, o.mime_type, o.created_at, o.content_url,
             COALESCE(o.post_caption, o.caption) as caption, o.location, o.post_tags,
             o.like_count, o.comment_count, o.share_count, o.is_story,
             u.display_name as author_name, u.pfp_url as author_pfp
      FROM Objects o
      LEFT JOIN Users u ON u.id = o.owner_id
      WHERE o.id = ? AND o.is_public = 1
    `).bind(objectId).first<any>()
    if (!row) return
    const { broadcastToRoom } = await import('../ws-bus')
    broadcastToRoom('lobby', { type: 'feed', action: 'new', post: serializePost({ ...row, is_liked: 0, is_saved: 0, is_following: 0 }) })
  } catch (err) {
    console.warn('[posts] broadcastNewPost failed:', err)
  }
}

// Public feed. Supports ?following=1 (only authors the caller follows),
// ?author_id=... (a single user's public profile posts),
// ?saved=1 (only the posts the caller saved — the profile "Saved" tab),
// ?q= search over captions + tags, ?sort=latest|trending (default latest),
// ?tag= single tag filter, and ?limit/?offset pagination.
posts.get('/', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const following = c.req.query('following') === '1'
  const savedOnly = c.req.query('saved') === '1'
  const authorId = (c.req.query('author_id') || '').trim()
  const q = (c.req.query('q') || '').trim().toLowerCase()
  const sort = c.req.query('sort') || 'latest'
  const tagFilter = (c.req.query('tag') || '').trim().toLowerCase().replace(/^#/, '').replace(/[^a-z0-9_-]/g, '')
  const limit = Math.min(Math.max(parseInt(c.req.query('limit') || '50', 10) || 50, 1), 200)
  const offset = Math.max(parseInt(c.req.query('offset') || '0', 10) || 0, 0)

  const where: string[] = ['o.is_public = 1', 'o.hidden_at IS NULL', '(o.owner_id = ? OR COALESCE(o.is_archived, 0) = 0)']
  const args: any[] = [orbitId, orbitId, orbitId]

  if (following) {
    where.push('EXISTS (SELECT 1 FROM Followers f WHERE f.follower_id = ? AND f.followee_id = o.owner_id AND f.accepted = 1)')
    args.push(orbitId)
  }
  if (savedOnly) {
    // The caller's OWN saved posts. Scoped by user_id, so one player's list
    // never leaks into another's.
    where.push('EXISTS (SELECT 1 FROM Saves s WHERE s.object_id = o.id AND s.user_id = ?)')
    args.push(orbitId)
  }
  if (authorId) {
    where.push('o.owner_id = ?')
    args.push(authorId)
  }
  if (q) {
    where.push('(LOWER(COALESCE(o.post_caption, o.caption)) LIKE ? OR LOWER(COALESCE(o.post_tags, \'\')) LIKE ?)')
    args.push(`%${q}%`, `%${q}%`)
  }
  if (tagFilter) {
    where.push(`LOWER(COALESCE(o.post_tags, '')) LIKE ?`)
    args.push(`%${tagFilter}%`)
  }

  // Latest is strictly chronological. Trending is a transparent, deterministic
  // score that combines engagement with a linear 24h-half-life recency decay so
  // old posts cannot permanently dominate the feed. Ties break on recency.
  const orderBy = sort === 'trending'
    ? `ORDER BY (
         (o.like_count + o.comment_count * 2 + o.share_count * 3)
         / (1.0 + (julianday('now') - julianday(o.created_at)) * 24.0 / 24.0)
       ) DESC, o.created_at DESC`
    : 'ORDER BY o.created_at DESC'

  // Coalesce multi-image posts in SQL: only the earliest row of each
  // post_group is selected, so LIMIT/OFFSET count coalesced primaries and a
  // group can never straddle (or vanish across) page boundaries. Previously
  // the collapse happened after pagination, so the client's count-based
  // offset skipped rows whenever a group collapsed a page.
  where.push('(o.post_group IS NULL OR o.rowid = (SELECT MIN(o2.rowid) FROM Objects o2 WHERE o2.post_group = o.post_group))')

  const rows = await db.prepare(`
    SELECT o.id, o.owner_id, o.size_bytes, o.mime_type, o.created_at, o.content_url,
           COALESCE(o.post_caption, o.caption) as caption, o.location, o.post_tags,
           o.like_count, o.comment_count, o.share_count, o.is_story, o.hidden_at, o.post_group,
           COALESCE(o.is_archived, 0) as is_archived,
           u.display_name as author_name, u.pfp_url as author_pfp,
           (SELECT COUNT(*) FROM PostLikes pl WHERE pl.object_id = o.id AND pl.user_id = ?) as is_liked,
           (SELECT COUNT(*) FROM Saves s WHERE s.object_id = o.id AND s.user_id = ?) as is_saved
    FROM Objects o
    LEFT JOIN Users u ON u.id = o.owner_id
    WHERE ${where.join(' AND ')}
    ${orderBy}
    LIMIT ? OFFSET ?
  `).bind(...args, limit, offset).all<any>()

  // Every selected row is already a coalesced primary (see above); the loop
  // below only attaches each group's full `media` array.
  const primaries: any[] = rows.results || []

  for (const row of primaries) {
    if (!row.post_group) continue
    const siblings = await db.prepare(`
      SELECT id, size_bytes, mime_type, content_url FROM Objects
      WHERE post_group = ? AND is_public = 1 AND hidden_at IS NULL
      ORDER BY rowid ASC
    `).bind(row.post_group).all<any>()
    row.media = (siblings.results || []).filter((s: any) => !isTextOnlyRow(s)).map((s: any) => ({
      id: s.id,
      url: s.content_url || `/api/objects/${s.id}`,
      mime_type: s.mime_type || 'image/jpeg',
    }))
  }

  return c.json({ posts: await withLikersPreview(db, primaries.map(serializePost)) })
})

/** How many liker names ride along on a post ("Liked by Ana, Bo and 9 others"). */
const LIKERS_PREVIEW_MAX = 3

/**
 * Instagram-style "Liked by" summary, batched.
 *
 * ONE extra query for the whole page (not a correlated subquery per post):
 * the newest N likers per post come back in a single round trip, grouped in
 * memory. `like_count` stays authoritative for the "and N others" tail, so the
 * summary can never disagree with the count.
 */
async function withLikersPreview(db: D1Turso, posts: any[]): Promise<any[]> {
  const liked = posts.filter((p) => Number(p.like_count || 0) > 0)
  if (liked.length === 0) return posts
  try {
    const ids = liked.map((p) => p.id)
    const rows = await db
      .prepare(
        `SELECT pl.object_id, pl.user_id, u.display_name, u.pfp_url
         FROM PostLikes pl
         LEFT JOIN Users u ON u.id = pl.user_id
         WHERE pl.object_id IN (${ids.map(() => '?').join(',')})
         ORDER BY pl.object_id, pl.created_at DESC`
      )
      .bind(...ids)
      .all<{ object_id: string; user_id: string; display_name: string | null; pfp_url?: string | null }>()

    const byPost = new Map<string, any[]>()
    // Seed every post's bucket first: rows are filtered by "is this post one we
    // asked about", so an unseeded map drops every liker.
    for (const p of liked) byPost.set(p.id, [])
    for (const r of rows.results || []) {
      const list = byPost.get(r.object_id)
      if (!list) continue
      if (list.length >= LIKERS_PREVIEW_MAX) continue
      list.push({
        user_id: r.user_id,
        display_name: r.display_name?.trim() || generateFallbackName(r.user_id),
        pfp_url: r.pfp_url || null,
      })
    }
    for (const p of liked) {
      const names = byPost.get(p.id) || []
      if (names.length) p.likers = names
    }
  } catch (err) {
    // A summary is decoration: never fail the feed over it.
    console.warn('[posts] likers preview failed:', err)
  }
  return posts
}

// Single post with its comments inline.
posts.get('/:id', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  const row = await postRow(db, orbitId, id)
  if (!row) return c.json({ error: 'Post not found' }, 404)

  if (row.post_group) {
    const siblings = await db.prepare(`
      SELECT id, size_bytes, mime_type, content_url FROM Objects
      WHERE post_group = ? AND is_public = 1 AND hidden_at IS NULL
      ORDER BY rowid ASC
    `).bind(row.post_group).all<any>()
    row.media = (siblings.results || []).filter((s: any) => !isTextOnlyRow(s)).map((s: any) => ({
      id: s.id,
      url: s.content_url || `/api/objects/${s.id}`,
      mime_type: s.mime_type || 'image/jpeg',
    }))
  }

  const comments = await db.prepare(`
    SELECT c.id, c.author_id, c.body, c.like_count, c.created_at,
           u.display_name as author_name, u.pfp_url as author_pfp,
           (SELECT COUNT(*) FROM CommentLikes cl WHERE cl.comment_id = c.id AND cl.user_id = ?) as is_liked
    FROM Comments c
    LEFT JOIN Users u ON u.id = c.author_id
    WHERE c.object_id = ? AND c.hidden_at IS NULL
    ORDER BY c.created_at ASC
  `).bind(orbitId, id).all<any>()

  const payload = {
    ...serializePost(row),
    comments: (comments.results || []).map((c: any) => ({
      id: c.id,
      author_id: c.author_id,
      author_name: c.author_name?.trim() || generateFallbackName(c.author_id),
      author_avatar: c.author_pfp || null,
      text: c.body,
      like_count: Number(c.like_count || 0),
      is_liked: Number(c.is_liked || 0) > 0,
      created_at: c.created_at,
      parent_comment_id: c.parent_comment_id || null,
    })),
  }
  // Same "Liked by" summary as the feed.
  return c.json((await withLikersPreview(db, [payload]))[0])
})

// Like a post (idempotent)
posts.post('/:id/like', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  // owner_id MUST be in this SELECT: the notification guard below reads it,
  // and selecting only `id` made it permanently undefined — so liking a feed
  // post never notified the owner and never pushed over the socket.
  const obj = await db.prepare('SELECT id, owner_id FROM Objects WHERE id = ? AND is_public = 1 AND hidden_at IS NULL').bind(id).first<{ id: string; owner_id: string | null }>()
  if (!obj) return c.json({ error: 'Post not found' }, 404)

  const res = await db.prepare('INSERT OR IGNORE INTO PostLikes (object_id, user_id) VALUES (?, ?)').bind(id, orbitId).run()
  if (Number(res.meta?.changes || 0) > 0) {
    await db.prepare('UPDATE Objects SET like_count = like_count + 1 WHERE id = ?').bind(id).run()

    try {
      const postOwner = obj.owner_id
      if (postOwner && postOwner !== orbitId) {
        const name = (await findDisplayName(db, orbitId))?.trim() || 'Someone'
        const { createNotification } = await import('../notifications')
        const { broadcastToUser } = await import('../ws-bus')
        const notif = await createNotification(db, postOwner, 'like', `${name} liked your post`, null, { post_id: id, liker_id: orbitId, actor_id: orbitId, actor_name: name })
        if (notif) broadcastToUser(postOwner, { type: 'notification', action: 'new', notification: notif })
      }
    } catch {}
  }
  const row = await db.prepare('SELECT like_count FROM Objects WHERE id = ?').bind(id).first<{ like_count: number }>()
  return c.json({ liked: true, like_count: Number(row?.like_count || 0) })
})

// Unlike a post (idempotent)
posts.delete('/:id/like', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  const res = await db.prepare('DELETE FROM PostLikes WHERE object_id = ? AND user_id = ?').bind(id, orbitId).run()
  if (Number(res.meta?.changes || 0) > 0) {
    await db.prepare('UPDATE Objects SET like_count = MAX(like_count - 1, 0) WHERE id = ?').bind(id).run()
  }
  const row = await db.prepare('SELECT like_count FROM Objects WHERE id = ?').bind(id).first<{ like_count: number }>()
  return c.json({ liked: false, like_count: Number(row?.like_count || 0) })
})

// List users who liked a post
posts.get('/:id/likers', async (c) => {
  const db = c.env.DB
  const id = c.req.param('id')
  const rows = await db
    .prepare(
      `SELECT PostLikes.user_id, Users.display_name, Users.pfp_url
       FROM PostLikes
       LEFT JOIN Users ON Users.id = PostLikes.user_id
       WHERE PostLikes.object_id = ?
       ORDER BY PostLikes.created_at DESC
       LIMIT 100`
    )
    .bind(id)
    .all<{ display_name: string | null; user_id: string; pfp_url?: string | null }>()

  const likers = (rows.results || []).map(r => ({
    user_id: r.user_id,
    display_name: r.display_name?.trim() || generateFallbackName(r.user_id),
    pfp_url: r.pfp_url || null,
  }))

  return c.json({ likers })
})

// Save (bookmark) a post
posts.post('/:id/save', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  const obj = await db.prepare('SELECT id FROM Objects WHERE id = ? AND is_public = 1 AND hidden_at IS NULL').bind(id).first()
  if (!obj) return c.json({ error: 'Post not found' }, 404)

  await db.prepare('INSERT OR IGNORE INTO Saves (user_id, object_id) VALUES (?, ?)').bind(orbitId, id).run()
  return c.json({ saved: true })
})

// Unsave a post
posts.delete('/:id/save', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  await db.prepare('DELETE FROM Saves WHERE user_id = ? AND object_id = ?').bind(orbitId, id).run()
  return c.json({ saved: false })
})

// List comments for a post
posts.get('/:id/comments', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  const obj = await db.prepare('SELECT id FROM Objects WHERE id = ? AND is_public = 1 AND hidden_at IS NULL').bind(id).first()
  if (!obj) return c.json({ error: 'Post not found' }, 404)

  const rows = await db.prepare(`
    SELECT c.id, c.author_id, c.body, c.like_count, c.created_at, c.parent_comment_id,
           u.display_name as author_name, u.pfp_url as author_pfp,
           (SELECT COUNT(*) FROM CommentLikes cl WHERE cl.comment_id = c.id AND cl.user_id = ?) as is_liked
    FROM Comments c
    LEFT JOIN Users u ON u.id = c.author_id
    WHERE c.object_id = ? AND c.hidden_at IS NULL
    ORDER BY c.created_at ASC
  `).bind(orbitId, id).all<any>()

  return c.json((rows.results || []).map((c: any) => ({
    id: c.id,
    author_id: c.author_id,
      author_name: c.author_name?.trim() || generateFallbackName(c.author_id),
    author_avatar: c.author_pfp || null,
    text: c.body,
    like_count: Number(c.like_count || 0),
    is_liked: Number(c.is_liked || 0) > 0,
    created_at: c.created_at,
    // The column has existed since migration 016 but was never read, so the
    // client could not tell a reply from a top-level comment.
    parent_comment_id: c.parent_comment_id || null,
  })))
})

// Add a comment, or a reply when `parent_comment_id` is supplied.
posts.post('/:id/comments', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  let body = ''
  let parentCommentId: string | null = null
  try {
    const json = await c.req.json()
    if (typeof json?.body === 'string') body = json.body
    else if (typeof json?.text === 'string') body = json.text
    if (typeof json?.parent_comment_id === 'string' && json.parent_comment_id.trim()) {
      parentCommentId = json.parent_comment_id.trim()
    }
  } catch {}
  const clean = body.trim().slice(0, 500)
  if (!clean) return c.json({ error: 'Comment body is required' }, 400)

  // owner_id must be selected — see the like route: reading it off a row that
  // never selected it silently killed every comment notification.
  const obj = await db.prepare('SELECT id, owner_id FROM Objects WHERE id = ? AND is_public = 1 AND hidden_at IS NULL').bind(id).first<{ id: string; owner_id: string | null }>()
  if (!obj) return c.json({ error: 'Post not found' }, 404)

  // A reply must point at a live comment on THIS post; anything else is a
  // top-level comment rather than a notification aimed at a stranger.
  let parentAuthorId: string | null = null
  if (parentCommentId) {
    const parent = await db
      .prepare('SELECT id, author_id FROM Comments WHERE id = ? AND object_id = ? AND hidden_at IS NULL')
      .bind(parentCommentId, id)
      .first<{ id: string; author_id: string }>()
    if (!parent) parentCommentId = null
    else parentAuthorId = parent.author_id
  }

  const commentId = crypto.randomUUID()
  await db.prepare('INSERT INTO Comments (id, object_id, author_id, parent_comment_id, body) VALUES (?, ?, ?, ?, ?)').bind(commentId, id, orbitId, parentCommentId, clean).run()
  await db.prepare('UPDATE Objects SET comment_count = comment_count + 1 WHERE id = ?').bind(id).run()

  try {
    const name = (await findDisplayName(db, orbitId))?.trim() || 'Someone'
    const { createNotification, findMentionedUserIds } = await import('../notifications')
    const { broadcastToUser } = await import('../ws-bus')

    // One notification per recipient, so a comment that both replies to the
    // post owner and names them does not double up. The reply notice is the
    // more specific one and wins.
    const sends: Array<{ userId: string; type: 'reply' | 'comment' | 'mention'; title: string; data: Record<string, unknown> }> = []
    const has = (uid: string) => sends.some((s) => s.userId === uid)

    if (parentAuthorId && parentAuthorId !== orbitId) {
      sends.push({
        userId: parentAuthorId,
        type: 'reply',
        title: `${name} replied to your comment`,
        data: { post_id: id, comment_id: commentId, parent_comment_id: parentCommentId, actor_id: orbitId, actor_name: name },
      })
    }
    const postOwner = obj.owner_id
    if (postOwner && postOwner !== orbitId && !has(postOwner)) {
      sends.push({
        userId: postOwner,
        type: 'comment',
        title: `${name} commented: "${clean.slice(0, 60)}"`,
        data: { post_id: id, comment_id: commentId, actor_id: orbitId, actor_name: name },
      })
    }
    // Mentions are resolved against real Users rows; a plain "@word" that names
    // nobody notifies nobody. Never notify yourself.
    for (const mentionedId of await findMentionedUserIds(db, clean, [orbitId])) {
      if (has(mentionedId)) continue
      sends.push({
        userId: mentionedId,
        type: 'mention',
        title: `${name} mentioned you`,
        data: { post_id: id, comment_id: commentId, actor_id: orbitId, actor_name: name, target_user_id: mentionedId },
      })
    }

    for (const send of sends) {
      const notif = await createNotification(db, send.userId, send.type, send.title, null, send.data)
      // null = nothing new (duplicate event) OR a write failure; either way
      // there is nothing to push.
      if (notif) broadcastToUser(send.userId, { type: 'notification', action: 'new', notification: notif })
    }
  } catch {}

  // Return the created row, not just the id: the client was fabricating
  // created_at ("Just now") and re-reading its own display name because the
  // response carried nothing to render.
  const created = await db.prepare(`
    SELECT c.id, c.author_id, c.body AS text, c.like_count, c.created_at,
           COALESCE(u.display_name, 'Someone') AS author_name, u.pfp_url AS author_avatar
    FROM Comments c LEFT JOIN Users u ON u.id = c.author_id
    WHERE c.id = ?
  `).bind(commentId).first()

  return c.json({
    id: commentId,
    ok: true,
    parent_comment_id: parentCommentId,
    ...(created
      ? {
          author_id: String(created.author_id || ''),
          text: String(created.text || clean),
          author_name: String(created.author_name || 'Someone'),
          author_avatar: created.author_avatar ?? null,
          created_at: String(created.created_at || ''),
          like_count: Number(created.like_count || 0),
          is_liked: false,
        }
      : {}),
  }, 201)
})

// Like a comment (idempotent)
posts.post('/:id/comments/:commentId/like', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const commentId = c.req.param('commentId')

  // author_id must be selected: the notification below reads it, and selecting
  // only `id` is exactly how the post-like guard went permanently false.
  const comment = await db.prepare('SELECT id, author_id, object_id FROM Comments WHERE id = ? AND hidden_at IS NULL').bind(commentId).first<{ id: string; author_id: string; object_id: string }>()
  if (!comment) return c.json({ error: 'Comment not found' }, 404)

  const res = await db.prepare('INSERT OR IGNORE INTO CommentLikes (comment_id, user_id) VALUES (?, ?)').bind(commentId, orbitId).run()
  if (Number(res.meta?.changes || 0) > 0) {
    await db.prepare('UPDATE Comments SET like_count = like_count + 1 WHERE id = ?').bind(commentId).run()
    try {
      // Only the first like notifies; INSERT OR IGNORE above already makes the
      // counter idempotent, and the event key makes the row idempotent too.
      if (comment.author_id && comment.author_id !== orbitId) {
        const name = (await findDisplayName(db, orbitId))?.trim() || 'Someone'
        const { createNotification } = await import('../notifications')
        const { broadcastToUser } = await import('../ws-bus')
        const notif = await createNotification(db, comment.author_id, 'comment_like', `${name} liked your comment`, null, {
          post_id: comment.object_id,
          comment_id: commentId,
          actor_id: orbitId,
          actor_name: name,
        })
        if (notif) broadcastToUser(comment.author_id, { type: 'notification', action: 'new', notification: notif })
      }
    } catch {}
  }
  const row = await db.prepare('SELECT like_count FROM Comments WHERE id = ?').bind(commentId).first<{ like_count: number }>()
  return c.json({ liked: true, like_count: Number(row?.like_count || 0) })
})

// Delete a comment (author or post owner)
posts.delete('/:id/comments/:commentId', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')
  const commentId = c.req.param('commentId')

  const comment = await db.prepare('SELECT author_id FROM Comments WHERE id = ?').bind(commentId).first<{ author_id: string }>()
  if (!comment) return c.json({ error: 'Comment not found' }, 404)
  if (comment.author_id !== orbitId) {
    const obj = await db.prepare('SELECT owner_id FROM Objects WHERE id = ?').bind(id).first<{ owner_id: string }>()
    if (!obj || obj.owner_id !== orbitId) return c.json({ error: 'Forbidden' }, 403)
  }

  await db.prepare('DELETE FROM Comments WHERE id = ?').bind(commentId).run()
  await db.prepare('DELETE FROM CommentLikes WHERE comment_id = ?').bind(commentId).run()
  return c.json({ ok: true })
})

// Report a post. Hides instantly, queues it for admin review.
posts.post('/:id/report', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  const obj = await db.prepare('SELECT id FROM Objects WHERE id = ? AND is_public = 1').bind(id).first()
  if (!obj) return c.json({ error: 'Post not found' }, 404)

  let category = 'inappropriate'
  let reason: string | null = null
  try {
    const json = await c.req.json()
    if (typeof json?.category === 'string' && json.category) category = json.category
    if (typeof json?.reason === 'string') reason = json.reason
  } catch {}

  try {
    const result = await reportContent(db, orbitId, 'post', id, category, reason)
    return c.json({ ok: true, ...result }, 201)
  } catch (err) {
    if (err instanceof ReportError) return c.json({ error: err.message }, err.status as any)
    throw err
  }
})

// Delete a post (owner only)
/**
 * Edit a post's caption.
 *
 * Owner-only: a caption is the author's own words, and the server stores it
 * verbatim (it never hard-blocks content — the desktop client's blocklist
 * does that). An EMPTY caption clears the text: the row keeps an empty
 * `post_caption` rather than NULL, because the read path is
 * `COALESCE(post_caption, caption)` and a NULL would resurrect the legacy
 * `caption` column instead of clearing anything.
 */
posts.patch('/:id', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  const obj = await db.prepare('SELECT owner_id FROM Objects WHERE id = ?').bind(id).first<{ owner_id: string }>()
  if (!obj) return c.json({ error: 'Post not found' }, 404)
  if (obj.owner_id !== orbitId) return c.json({ error: 'Forbidden' }, 403)

  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400)
  }
  const caption = (body as { caption?: unknown })?.caption
  if (typeof caption !== 'string') return c.json({ error: 'caption must be a string' }, 400)
  // The protocol caps a post caption at 2000 chars (packages/protocol
  // social-operation.ts); the node must not be looser than the wire.
  if (caption.length > 2000) return c.json({ error: 'Caption too long' }, 400)

  const trimmed = caption.trim()
  await db.prepare('UPDATE Objects SET post_caption = ? WHERE id = ?').bind(trimmed, id).run()
  // The read path serializes an empty caption as null (serializePost: a
  // caption is text or absent). Answer the same shape so the client can
  // apply the response without a second special case.
  return c.json({ success: true, caption: trimmed || null })
})

posts.delete('/:id', async (c) => {
  const db = c.env.DB
  const orbitId = c.get('orbitId')
  const id = c.req.param('id')

  const obj = await db.prepare('SELECT owner_id, mime_type, is_public FROM Objects WHERE id = ?').bind(id).first<{ owner_id: string; mime_type: string; is_public: number }>()
  if (!obj) return c.json({ error: 'Post not found' }, 404)
  if (obj.owner_id !== orbitId) return c.json({ error: 'Forbidden' }, 403)

  await purgeObjectLikes(db, id)
  await db.atomicBatch([
    db.prepare('DELETE FROM Favorites WHERE object_id = ?').bind(id),
    db.prepare('DELETE FROM Recipients WHERE object_id = ?').bind(id),
    db.prepare('DELETE FROM PostLikes WHERE object_id = ?').bind(id),
    db.prepare('DELETE FROM Saves WHERE object_id = ?').bind(id),
    db.prepare('DELETE FROM CommentLikes WHERE comment_id IN (SELECT id FROM Comments WHERE object_id = ?)').bind(id),
    db.prepare('DELETE FROM Comments WHERE object_id = ?').bind(id),
    db.prepare('DELETE FROM StoryViews WHERE object_id = ?').bind(id),
    db.prepare('DELETE FROM Objects WHERE id = ?').bind(id),
  ])
  if (obj.mime_type !== 'text/url' && c.env.BUCKET) {
    try {
      await c.env.BUCKET.delete(`objects/${id}`)
    } catch {}
  }

  if (obj.is_public === 1) {
    await db.prepare('UPDATE Users SET posts_count = MAX(COALESCE(posts_count, 0) - 1, 0) WHERE id = ?').bind(orbitId).run().catch(() => {})
  }

  return c.json({ success: true })
})
