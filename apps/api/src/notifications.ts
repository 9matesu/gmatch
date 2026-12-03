import type { D1Turso } from './db'
import type { GameMatch } from '@orbit/shared'
import { MIN_GAME_CARDS } from '@orbit/shared'
import { findDisplayName } from './common/userLookup'

/**
 * Server-persisted in-app notifications + match invites.
 *
 * Notifications are the persistent record behind the header bell: created
 * server-side for events (match invite, match result, PM, babecock invite,
 * like, comment, reply, mention, comment like, follow, card events, system),
 * stored in the Notifications table, pushed over WS in real time, and replayed
 * via GET /api/notifications on reload. Rows are pruned after 48h by the
 * maintenance sweep (cleanup.ts).
 *
 * Writes are idempotent by event key (see `notificationEventKey`), so a retry,
 * a double-tap or a replayed event cannot produce a second row or a second
 * push. A user is never notified about their own action.
 *
 * Match invites are the "challenge a specific player" flow: any user with a
 * card can challenge one online player to a direct 1v1 (bypassing the queue).
 * The invitee sees it in the bell with Accept/Decline; accepting creates a
 * fresh GameMatches duel via lobby.createDirectMatch.
 */

export type NotificationType =
  | 'match_invite' | 'match_result' | 'pm' | 'babecock_invite' | 'babecock_start'
  | 'like' | 'comment' | 'reply' | 'mention' | 'comment_like' | 'follow'
  | 'card_received' | 'card_purchase' | 'system'

/**
 * Which `data` fields identify the event a notification describes. Two writes
 * carrying the same values are the same event, whatever produced them.
 */
const EVENT_KEY_FIELDS = [
  'post_id', 'comment_id', 'parent_comment_id', 'actor_id', 'inviter_id',
  'invitee_id', 'invite_id', 'match_id', 'card_id', 'buyer_id', 'sender_id',
  'target_user_id',
] as const

/**
 * Only notifications this fresh count as "the same event". A retry, a
 * double-tap or a replayed frame lands within seconds, so a few minutes is
 * ample — while a genuinely new interaction later (like → unlike → like again,
 * unfollow → re-follow) must still notify. An unbounded window would silence
 * those, which is worse than the double row it prevents.
 */
const EVENT_DEDUPE_WINDOW_MS = 5 * 60 * 1000

/**
 * Stable per-event key, computed from the type plus its identifying fields.
 * Deliberately not stored in a column: the Notifications table is shared with
 * older nodes and adding a column would need a migration. Comparing the parsed
 * `data` of recent rows in JS gets the same guarantee with no schema change.
 */
export function notificationEventKey(type: string, data?: Record<string, unknown> | null): string {
  if (!data) return type
  const parts = [type]
  for (const field of EVENT_KEY_FIELDS) {
    const value = data[field]
    if (typeof value === 'string' && value) parts.push(`${field}=${value}`)
  }
  return parts.join('|')
}

function eventKeyOfRow(row: NotificationRow): string {
  let data: Record<string, unknown> | null = null
  if (row.data) {
    try {
      const parsed = JSON.parse(row.data)
      if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>
    } catch {
      data = null
    }
  }
  return notificationEventKey(row.type, data)
}

export interface NotificationRow {
  id: string
  user_id: string
  type: NotificationType
  title: string
  body: string | null
  data: string | null
  read: number
  created_at: string
}

export interface MatchInviteRow {
  id: string
  inviter_id: string
  invitee_id: string
  status: 'open' | 'accepted' | 'declined' | 'expired'
  created_at: string
  updated_at: string
  expires_at: string
  inviter_name?: string | null
  inviter_pfp_url?: string | null
}

/** How long a match invite stays open before it expires. */
export const MATCH_INVITE_TTL_MS = 30 * 1000

export async function createNotification(
  db: D1Turso,
  userId: string,
  type: NotificationType,
  title: string,
  body?: string | null,
  data?: Record<string, unknown> | null
): Promise<NotificationRow | null> {
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  const key = notificationEventKey(type, data)
  try {
    // Idempotency by event key: a retried write, a double-tap, or a replayed
    // event must not produce a second row (and therefore a second push and a
    // second sound). Returning null means "nothing new"; every caller already
    // treats null as "do not broadcast".
    const { results } = await db
      .prepare('SELECT * FROM Notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .bind(userId)
      .all<NotificationRow>()
    const cutoff = Date.now() - EVENT_DEDUPE_WINDOW_MS
    for (const row of results || []) {
      // Rows are newest-first: once we leave the window, nothing older can
      // match either.
      if (Date.parse(row.created_at) < cutoff) break
      if (eventKeyOfRow({ ...row, read: Number(row.read) || 0 }) === key) return null
    }
    await db
      .prepare(
        'INSERT INTO Notifications (id, user_id, type, title, body, data, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
      )
      .bind(id, userId, type, title.slice(0, 200), body ? body.slice(0, 500) : null, data ? JSON.stringify(data) : null, now)
      .run()
    return { id, user_id: userId, type, title, body: body ?? null, data: data ? JSON.stringify(data) : null, read: 0, created_at: now }
  } catch  {
    return null
  }
}

export async function listNotifications(db: D1Turso, userId: string, limit = 50): Promise<NotificationRow[]> {
  try {
    const { results } = await db
      .prepare('SELECT * FROM Notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
      .bind(userId, Math.min(Math.max(1, limit), 200))
      .all<NotificationRow>()
    return (results || []).map((r) => ({ ...r, read: Number(r.read) || 0 }))
  } catch {
    return []
  }
}

export async function unreadNotificationCount(db: D1Turso, userId: string): Promise<number> {
  try {
    const row = await db
      .prepare('SELECT COUNT(*) as n FROM Notifications WHERE user_id = ? AND read = 0')
      .bind(userId)
      .first<{ n: number }>()
    return row?.n ?? 0
  } catch {
    return 0
  }
}

/**
 * Unread broken down per type, so the bell can badge "likes" and "follows"
 * separately instead of one anonymous total. Same query shape as the scalar
 * count, one extra GROUP BY.
 */
export async function unreadNotificationCountsByType(
  db: D1Turso,
  userId: string,
): Promise<Record<string, number>> {
  try {
    const { results } = await db
      .prepare('SELECT type, COUNT(*) as n FROM Notifications WHERE user_id = ? AND read = 0 GROUP BY type')
      .bind(userId)
      .all<{ type: string; n: number }>()
    const out: Record<string, number> = {}
    for (const r of results || []) out[r.type] = Number(r.n) || 0
    return out
  } catch {
    return {}
  }
}

/** Mark a set of notifications read for a user. Empty ids = mark all. */
export async function markNotificationsRead(db: D1Turso, userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) {
    await db.prepare('UPDATE Notifications SET read = 1 WHERE user_id = ?').bind(userId).run().catch(() => {})
    return
  }
  await db
    .prepare(`UPDATE Notifications SET read = 1 WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
    .bind(userId, ...ids)
    .run()
    .catch(() => {})
}

// ---------------------------------------------------------------------------
// Mentions
// ---------------------------------------------------------------------------

/**
 * `@token` mentions in free text. Deliberately the same rule the desktop
 * matcher uses (`utils/mentions.ts`): `@` + word characters, on a boundary.
 * A name with spaces is mentioned in its underscored form (`@skylar_vox`).
 */
export function extractMentionTokens(text: string): string[] {
  if (typeof text !== 'string' || !text) return []
  const out: string[] = []
  const seen = new Set<string>()
  const re = /(?:^|[^A-Za-z0-9_@])@([A-Za-z0-9_]{2,40})/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const token = m[1].toLowerCase()
    if (!seen.has(token)) {
      seen.add(token)
      out.push(token)
    }
    if (out.length >= 10) break
  }
  return out
}

/**
 * Resolve mention tokens to user ids. Matches a display name (underscored or
 * spaced) and, for tokens that look like one, an orbit-id prefix — the same two
 * identities the desktop matcher accepts. Bounded by the token count.
 */
export async function findMentionedUserIds(
  db: D1Turso,
  text: string,
  excludeIds: ReadonlyArray<string> = [],
): Promise<string[]> {
  const tokens = extractMentionTokens(text)
  if (tokens.length === 0) return []
  const names = new Set<string>()
  for (const t of tokens) {
    names.add(t)
    names.add(t.replace(/_/g, ' '))
  }
  const clauses: string[] = []
  const binds: unknown[] = []
  for (const name of names) {
    clauses.push('LOWER(display_name) = ?')
    binds.push(name)
  }
  for (const t of tokens) {
    if (t.length >= 6) {
      clauses.push('LOWER(id) LIKE ?')
      binds.push(`${t}%`)
    }
  }
  try {
    const { results } = await db
      .prepare(`SELECT id FROM Users WHERE ${clauses.join(' OR ')} LIMIT 20`)
      .bind(...binds)
      .all<{ id: string }>()
    const exclude = new Set(excludeIds)
    return (results || [])
      .map((r) => r.id)
      .filter((id): id is string => Boolean(id) && !exclude.has(id))
  } catch {
    return []
  }
}

// ---------------------------------------------------------------------------
// Match invites
// ---------------------------------------------------------------------------

export async function listMyInvites(db: D1Turso, userId: string): Promise<MatchInviteRow[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT mi.id, mi.inviter_id, mi.invitee_id, mi.status, mi.created_at, mi.updated_at, mi.expires_at,
                u.display_name as inviter_name, u.pfp_url as inviter_pfp_url
         FROM MatchInvites mi
         LEFT JOIN Users u ON u.id = mi.inviter_id
         WHERE mi.invitee_id = ?
         ORDER BY mi.created_at DESC
         LIMIT 30`
      )
      .bind(userId)
      .all<MatchInviteRow>()
    return results || []
  } catch {
    return []
  }
}

/** Check a user is not currently in an active duel. */
async function inActiveMatch(db: D1Turso, userId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 FROM GameMatches WHERE status IN ('lobby', 'playing') AND (user_a = ? OR user_b = ?) LIMIT 1")
    .bind(userId, userId)
    .first()
  return Boolean(row)
}

/**
 * Challenge a specific online player to a direct 1v1. Returns the created
 * invite, or `{ error, status }`.
 */
export async function createMatchInvite(
  db: D1Turso,
  inviterId: string,
  inviteeId: string,
  now: number = Date.now()
): Promise<MatchInviteRow | { error: string; status: number }> {
  if (!inviteeId.trim()) return { error: 'invitee_id is required', status: 400 }
  if (inviteeId === inviterId) return { error: 'You cannot challenge yourself', status: 400 }

  // A stale row still holding status='open' occupies the partial unique index
  // on (inviter, invitee), so it must be expired before we can invite again —
  // GET /api/lobby/invites is not guaranteed to have run first.
  await expireStaleInvites(db, now)

  // Invitee must exist and be online. Use the SAME 5-minute window as the
  // arena roster and getLobbyState, or a player shown online cannot be invited.
  const onlineCutoff = new Date(now - 5 * 60 * 1000).toISOString()
  const invitee = await db
    .prepare("SELECT 1 FROM Users WHERE id = ? AND last_seen IS NOT NULL AND datetime(last_seen) >= datetime(?)")
    .bind(inviteeId, onlineCutoff)
    .first()
  if (!invitee) return { error: 'That player is not online right now', status: 409 }

  // Inviter must have at least MIN_GAME_CARDS cards (same gate as the queue).
  const own = await db
    .prepare('SELECT COUNT(*) AS n FROM Objects WHERE owner_id = ? AND is_story = 0')
    .bind(inviterId)
    .first<{ n: number }>()
  if (!own || (own.n ?? 0) < MIN_GAME_CARDS) return { error: `Upload at least ${MIN_GAME_CARDS} pictures before challenging someone.`, status: 400 }

  // Neither side may already be locked in a duel.
  if (await inActiveMatch(db, inviterId)) return { error: 'You are already in an active match', status: 409 }
  if (await inActiveMatch(db, inviteeId)) return { error: 'That player is already in a match', status: 409 }

  // Reuse an existing open invite from this inviter to this invitee.
  const existing = await db
    .prepare("SELECT * FROM MatchInvites WHERE inviter_id = ? AND invitee_id = ? AND status = 'open' AND datetime(expires_at) > datetime(?) ORDER BY created_at DESC LIMIT 1")
    .bind(inviterId, inviteeId, new Date(now).toISOString())
    .first<MatchInviteRow>()
  if (existing) {
    const u = await db.prepare('SELECT display_name, pfp_url FROM Users WHERE id = ?').bind(inviterId).first<{ display_name: string | null; pfp_url: string | null }>()
    return { ...existing, inviter_name: u?.display_name ?? null, inviter_pfp_url: u?.pfp_url ?? null }
  }

  const id = crypto.randomUUID()
  const nowIso = new Date(now).toISOString()
  const expiresIso = new Date(now + MATCH_INVITE_TTL_MS).toISOString()
  await db
    .prepare(
      "INSERT INTO MatchInvites (id, inviter_id, invitee_id, status, created_at, updated_at, expires_at) VALUES (?, ?, ?, 'open', ?, ?, ?)"
    )
    .bind(id, inviterId, inviteeId, nowIso, nowIso, expiresIso)
    .run()

  const u = await db.prepare('SELECT display_name, pfp_url FROM Users WHERE id = ?').bind(inviterId).first<{ display_name: string | null; pfp_url: string | null }>()

  // Persistent notification for the invitee's bell (survives reload) so the
  // challenge is visible even if the WS push is missed.
  const notif = await createNotification(
    db,
    inviteeId,
    'match_invite',
    'Match challenge',
    `${u?.display_name || 'Someone'} challenged you to a 1v1 match`,
    { invite_id: id, inviter_id: inviterId }
  )
  if (notif) {
    const { broadcastToUser } = await import('./ws-bus')
    broadcastToUser(inviteeId, { type: 'notification', action: 'new', notification: notif })
  }

  return {
    id,
    inviter_id: inviterId,
    invitee_id: inviteeId,
    status: 'open',
    created_at: nowIso,
    updated_at: nowIso,
    expires_at: expiresIso,
    inviter_name: u?.display_name ?? null,
    inviter_pfp_url: u?.pfp_url ?? null,
  }
}

export async function loadMatchInvite(db: D1Turso, inviteId: string): Promise<MatchInviteRow | null> {
  return db
    .prepare(
      `SELECT mi.id, mi.inviter_id, mi.invitee_id, mi.status, mi.created_at, mi.updated_at, mi.expires_at,
              u.display_name as inviter_name, u.pfp_url as inviter_pfp_url
       FROM MatchInvites mi
       LEFT JOIN Users u ON u.id = mi.inviter_id
       WHERE mi.id = ?`
    )
    .bind(inviteId)
    .first<MatchInviteRow>()
}

/**
 * Accept an open match invite as the invitee. On success the inviter and
 * invitee are placed into a fresh GameMatches duel and an accept notification
 * is pushed to the inviter. Returns the created match, or `{ error, status }`.
 */
export async function acceptMatchInvite(
  db: D1Turso,
  inviteId: string,
  inviteeId: string,
  now: number = Date.now()
): Promise<GameMatch | { error: string; status: number }> {
  const invite = await loadMatchInvite(db, inviteId)
  if (!invite) return { error: 'Invite not found', status: 404 }
  if (invite.invitee_id !== inviteeId) return { error: 'This invite is not for you', status: 403 }
  if (invite.status !== 'open') return { error: 'This invite is no longer open', status: 409 }
  if (new Date(invite.expires_at).getTime() <= now) {
    await db.prepare("UPDATE MatchInvites SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(inviteId).run()
    return { error: 'This invite has expired', status: 409 }
  }

  // Re-verify neither side is in a duel (state may have changed since invite).
  if (await inActiveMatch(db, invite.inviter_id)) {
    await db.prepare("UPDATE MatchInvites SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(inviteId).run()
    return { error: 'The challenger is already in a match', status: 409 }
  }
  if (await inActiveMatch(db, inviteeId)) return { error: 'You are already in a match', status: 409 }

  const { createDirectMatch } = await import('./lobby')
  const match = await createDirectMatch(db, invite.inviter_id, inviteeId, now)
  if (!match) return { error: "The match couldn't start", status: 500 }

  await db.prepare("UPDATE MatchInvites SET status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(inviteId).run()

  const u = await findDisplayName(db, inviteeId)
  const { createNotification } = await import('./notifications')
  const notif = await createNotification(
    db,
    invite.inviter_id,
    'match_invite',
    'Match accepted',
    `${u || 'Someone'} accepted your challenge - the match is starting!`,
    { invite_id: inviteId, match_id: match.id, accepted: true }
  )
  if (notif) {
    const { broadcastToUser } = await import('./ws-bus')
    broadcastToUser(invite.inviter_id, { type: 'notification', action: 'new', notification: notif })
  }

  return match
}

/** Decline an open match invite as the invitee. */
export async function declineMatchInvite(
  db: D1Turso,
  inviteId: string,
  inviteeId: string
): Promise<{ ok: true } | { error: string; status: number }> {
  const invite = await loadMatchInvite(db, inviteId)
  if (!invite) return { error: 'Invite not found', status: 404 }
  if (invite.invitee_id !== inviteeId) return { error: 'This invite is not for you', status: 403 }
  if (invite.status !== 'open') return { ok: true }

  await db.prepare("UPDATE MatchInvites SET status = 'declined', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(inviteId).run()

  const u = await findDisplayName(db, inviteeId)
  const notif = await createNotification(
    db,
    invite.inviter_id,
    'match_invite',
    'Challenge declined',
    `${u || 'Someone'} declined your challenge`,
    { invite_id: inviteId, declined: true }
  )
  if (notif) {
    const { broadcastToUser } = await import('./ws-bus')
    broadcastToUser(invite.inviter_id, { type: 'notification', action: 'new', notification: notif })
  }
  return { ok: true }
}

/** Mark any still-open invites past their TTL as expired. */
export async function expireStaleInvites(db: D1Turso, now: number = Date.now()): Promise<void> {
  await db
    .prepare("UPDATE MatchInvites SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE status = 'open' AND datetime(expires_at) <= datetime(?)")
    .bind(new Date(now).toISOString())
    .run()
    .catch(() => {})
}
