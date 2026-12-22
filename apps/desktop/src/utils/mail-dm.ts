import type { OpenedEnvelope, Envelope } from '@orbit/protocol'
import { deliveryToken } from '@orbit/protocol'
import type { OrbitIdentity } from '@orbit/crypto'
import { logger } from './logger'
import { isEpoch, peerAddressToken } from './handleRotation'
import { TYPING_TTL_MS, shouldEmitTyping } from './dmTyping'
import { getSecureItem, setSecureItem } from './secure-storage'
import { isPrivateNodeUrl, peerNodeFor } from './peerNodes'
import { getCentralApiUrl } from './central'
import { PEER_ONLINE_EVENT } from './p2pSwarm'
import { isContentAddress } from './contentAddressedMedia'
import { normalizeCardShare, type CardShare } from './cardChat'
import { emoteCode, isValidEmoteHash, loadEmotes, normaliseEmoteKey } from './customEmotes'
import { FEEDING_LIMITS, type FeedingVerdict } from '../game/feedingChallenge'

/**
 * Courier-backed DM layer (plan P3.2). Source of truth is LOCAL
 * (localStorage thread store); the courier only carries sealed envelopes —
 * there is no server inbox anymore. Delivery status per message:
 *   'sent'      -> envelope accepted by the courier (queued for the peer)
 *   'delivered' -> opened and acked by the recipient (`dm_ack`)
 *   'failed'    -> courier rejected the PUT (dead server / bad token)
 *
 * Read state is NOT the delivery ack. The recipient sends a separate
 * `dm_read` watermark only after it has actually shown the message in an open,
 * visible conversation, so the sender can distinguish "delivered" from "seen".
 *
 * Message events (all sealed 1:1 bodies, same envelope kind):
 *   dm        new message (optionally `r` = reply-to id, `a` = attachment id)
 *   dm_ack    received -> delivered receipt
 *   dm_read   read watermark (`upTo` = highest message ts the peer viewed)
 *   dm_edit   author corrected their text (`ts` = edit stamp, LWW merge key)
 *   dm_del    author deleted for everyone (tombstone; never resurrectable)
 *   dm_react  add/remove one emoji by one actor (set semantics)
 *   dm_typing transient, never persisted, expires with `TYPING_TTL_MS`
 *
 * Peer pubkey resolution: an incoming envelope's senderOrbitId is trusted
 * ONLY together with the pubkey that sealed it (open1to1 already verified the
 * Ed25519 signature over kind|id|to|body). We cache orbitId -> {pub, encPub}
 * on first contact (TOFU).
 */

export interface DmMessage {
  id: string
  peerId: string
  own: boolean
  text: string
  ts: number
  status: 'sending' | 'sent' | 'delivered' | 'failed'
  envelopeId?: string
  /** Private object id shared sealed-side; recipient pulls via Recipients. */
  attachmentId?: string
  /**
   * Sender's display name at send time, carried inside the sealed body.
   *
   * A DM thread can outlive any roster entry for the peer (they may be outside
   * the capped directory, or the thread may be read on a device that has never
   * seen them), which is why the reader used to render "Unknown User". Optional
   * so threads written by an older client still decode.
   */
  senderName?: string
  /** Id of the message this one replies to. */
  replyToId?: string
  /** Last author edit, ms. Also the deterministic merge key for `dm_edit`. */
  editedTs?: number
  /**
   * Deletion stamp. The row is KEPT (as an empty stub) rather than removed:
   * that is what stops a replay of the original envelope — the courier holds
   * unacked mail for days — from resurrecting deleted content.
   */
  deletedTs?: number
  /** emoji -> actor orbit ids. A set per emoji, so retries cannot double-count. */
  reactions?: Record<string, string[]>
  /** `emoji|actor` -> stamp of that actor's last reaction op. A late replay of
   *  an older add must not undo a newer remove. */
  reactionTs?: Record<string, number>
  /** Custom emote code -> content hash, so a reaction can resolve real bytes. */
  reactionEmotes?: Record<string, string>
  /** Display-only card share sealed in the DM body (never an ownership claim). */
  card?: CardShare
  /** Own messages only: highest ts the peer has confirmed reading. */
  readTs?: number
}

/** Bounded custom-emote reference carried by a sealed reaction. */
export interface DmEmoteRef { k: string; h: string }

function normaliseEmoteRef(raw: unknown): DmEmoteRef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const k = normaliseEmoteKey(r.k)
  const h = isValidEmoteHash(r.h) ? r.h : null
  return k && h ? { k, h } : null
}

const THREADS_KEY = 'orbit_mail_threads_v1'
const KEYS_KEY = 'orbit_mail_peerkeys_v1'
/** Tombstone ids live outside the thread slice: eviction must never un-delete a message. */
const TOMBSTONES_KEY = 'orbit_mail_tombstones_v1'
/** Hard stop on what one sealed body may carry; the composer applies it too. */
export const MAX_DM_TEXT = 4000
const MAX_REACTION_LEN = 16
/**
 * Per-thread backstop, NOT a retention policy. DM history is permanent; this
 * exists only because threads live in localStorage, which browsers cap at
 * roughly 5 MB for the whole origin. At 500 it was truncating real history in
 * an active conversation long before that ceiling was anywhere near, and the
 * oldest messages were the ones dropped — the same mistake as the group route's
 * `ORDER BY ... ASC LIMIT`.
 *
 * Raised to 2000, which is about 400 KB of JSON for a text-only thread. The
 * honest fix for an unbounded archive is IndexedDB, not a bigger number; this
 * is the interim bound, sized to stay well clear of the origin-wide ceiling
 * even with several large threads in one install.
 */
const MAX_PER_THREAD = 2000

/** Outbox retry: one bounded timer per manager, never a polling storm. */
const RETRY_BASE_MS = 30_000
const RETRY_MAX_MS = 5 * 60_000
const RETRY_MAX_ATTEMPTS = 12

/**
 * A retry actually in flight. Transient by design — it is not a durable
 * message status and must never be mistaken for a delivery ack. The chat row
 * reads it to say "Retrying…" only while a send is being attempted.
 */
const retryingIds = new Set<string>()
const retryListeners = new Set<() => void>()
function setRetrying(id: string, on: boolean): void {
  const before = retryingIds.has(id)
  if (on) retryingIds.add(id)
  else retryingIds.delete(id)
  if (before === on) return
  for (const listener of retryListeners) {
    try { listener() } catch { /* a UI subscriber must not fail a send */ }
  }
}
export function isDmRetrying(id: string): boolean {
  return retryingIds.has(id)
}
export function subscribeDmRetryChanges(listener: () => void): () => void {
  retryListeners.add(listener)
  return () => { retryListeners.delete(listener) }
}

/**
 * The content address of an attachment we hold locally. A DM attachment is a
 * random object id registered on the SENDER's node; on the recipient's node
 * `/api/objects/<id>` 404s and a swarm ask by alias has nothing to verify
 * against. The sealed body carries the sha256 instead, which is the only
 * address that travels between worlds. Hashes are cached for the session —
 * the id never changes, and hashing a picture per retry is pointless work.
 */
const attachmentHashes = new Map<string, string | null>()
async function wireAttachmentId(id: string | undefined): Promise<string | undefined> {
  if (!id) return undefined
  if (isContentAddress(id)) return id.toLowerCase()
  if (attachmentHashes.has(id)) return attachmentHashes.get(id) || id
  let hash: string | null = null
  try {
    const { getLocalObject, sha256HexBlob } = await import('./p2pSwarm')
    const blob = await getLocalObject(id)
    if (blob) hash = await sha256HexBlob(blob)
  } catch {
    /* no local bytes: keep the legacy id, never invent an address */
  }
  attachmentHashes.set(id, hash)
  return hash || id
}

/** A shared card's art is media like any other: the recipient's node will not
 *  know the sender's local object id, so the wire carries the content address
 *  (sha256) — the same conversion the attachment id already gets. The LOCAL
 *  copy keeps its own id; only the sealed body sees the content address. */
async function wireCardShare(card: CardShare | null | undefined): Promise<CardShare | undefined> {
  if (!card) return undefined
  if (!card.mediaId) return card
  const mediaId = await wireAttachmentId(card.mediaId)
  return mediaId && mediaId !== card.mediaId ? { ...card, mediaId } : card
}

export interface PeerKeys {
  publicKeyHex: string
  encryptionPubHex: string
  displayName?: string
  /** Peer's current session epoch, learned from sealed bodies (C2). */
  epoch?: string
}

/** Scope a base key to one identity: two accounts on one device must not
 * share threads/peer-key caches (or the courier rooms). */
export function scopedKey(base: string, orbitId: string): string {
  return `${base}:${orbitId.slice(0, 16)}`
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = getSecureItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    // Keep the unreadable bytes for inspection instead of silently losing history.
    const raw = getSecureItem(key)
    if (raw) {
      try { setSecureItem(`${key}.corrupt`, raw) } catch { /* backup is best-effort */ }
    }
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  const json = JSON.stringify(value)
  setSecureItem(key, json)
  // setSecureItem swallows quota errors; a write that did not land MUST fail
  // the caller so the courier leaves the envelope unacked for redelivery.
  if (getSecureItem(key) !== json) throw new Error('mail-dm: persist failed')
}

function isMessage(value: unknown): value is DmMessage {
  return Boolean(value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string' && (value as { id: string }).id)
}

export class DmStore {
  private readonly threadsKey: string
  private readonly keysKey: string
  private readonly tombstonesKey: string

  constructor(private readonly identity: OrbitIdentity) {
    this.threadsKey = scopedKey(THREADS_KEY, identity.orbitId)
    this.keysKey = scopedKey(KEYS_KEY, identity.orbitId)
    this.tombstonesKey = scopedKey(TOMBSTONES_KEY, identity.orbitId)
    this.normalisePendingSends()
  }

  /** Peer pubkey registry (contacts + every opened envelope feeds it). */
  rememberPeer(orbitId: string, keys: PeerKeys): void {
    const map = readJson<Record<string, PeerKeys>>(this.keysKey, {})
    map[orbitId] = keys
    writeJson(this.keysKey, map)
  }

  peerKeys(orbitId: string): PeerKeys | undefined {
    return readJson<Record<string, PeerKeys>>(this.keysKey, {})[orbitId]
  }

  private threadsRaw: string | null = null
  private threadsCache: Record<string, DmMessage[]> | null = null

  threads(): Record<string, DmMessage[]> {
    const raw = getSecureItem(this.threadsKey)
    if (this.threadsCache && raw === this.threadsRaw) return this.threadsCache
    const all = readJson<Record<string, unknown>>(this.threadsKey, {})
    const out: Record<string, DmMessage[]> = {}
    for (const [peer, thread] of Object.entries(all || {})) {
      if (!Array.isArray(thread)) continue
      out[peer] = thread.filter(isMessage)
    }
    this.threadsRaw = raw
    this.threadsCache = out
    return out
  }

  thread(peerId: string): DmMessage[] {
    return this.threads()[peerId] || []
  }

  private tombstoneMap(): Record<string, string[]> {
    const all = readJson<Record<string, unknown>>(this.tombstonesKey, {})
    const out: Record<string, string[]> = {}
    for (const [peer, ids] of Object.entries(all || {})) {
      if (!Array.isArray(ids)) continue
      out[peer] = ids.filter((id): id is string => typeof id === 'string' && Boolean(id))
    }
    return out
  }

  isTombstoned(peerId: string, id: string): boolean {
    return (this.tombstoneMap()[peerId] || []).includes(id)
  }

  private rememberTombstone(peerId: string, id: string): void {
    const map = this.tombstoneMap()
    const ids = map[peerId] || []
    if (ids.includes(id)) return
    ids.push(id)
    map[peerId] = ids
    writeJson(this.tombstonesKey, map)
  }

  /**
   * A row is persisted `sending` BEFORE the awaited seal. A crash in that
   * window left it `sending` forever — only `failed` rows are retried. Once at
   * construction (the boot boundary) is enough: a send in flight on THIS
   * instance must not be reclassified while it is still awaiting the courier.
   */
  private normalisePendingSends(): void {
    const all = this.threads()
    let changed = false
    for (const thread of Object.values(all)) {
      if (!Array.isArray(thread)) continue
      for (const m of thread) {
        if (m && m.own && m.status === 'sending') {
          m.status = 'failed'
          changed = true
        }
      }
    }
    if (changed) {
      writeJson(this.threadsKey, all)
      this.threadsRaw = getSecureItem(this.threadsKey)
      this.threadsCache = all
    }
  }

  private save(thread: DmMessage[], peerId: string): void {
    const all = this.threads()
    // Stable ordering by ts: a late envelope (or a replayed edit) must not
    // leave the conversation out of order. Equal stamps keep arrival order.
    const ordered = thread.filter(isMessage).sort((a, b) => (a.ts || 0) - (b.ts || 0))
    all[peerId] = ordered.slice(-MAX_PER_THREAD)
    try {
      writeJson(this.threadsKey, all)
      this.threadsRaw = getSecureItem(this.threadsKey)
      this.threadsCache = all
    } catch (err) {
      this.threadsRaw = null
      this.threadsCache = null
      throw err
    }
  }

  appendLocal(msg: DmMessage): void {
    const t = this.thread(msg.peerId)
    t.push(msg)
    this.save(t, msg.peerId)
  }

  setStatus(peerId: string, id: string, status: DmMessage['status']): void {
    const t = this.thread(peerId)
    const m = t.find((x) => x.id === id)
    if (m) {
      m.status = status
      this.save(t, peerId)
    }
  }

  /** Mutate one stored message and persist. Null when the id is unknown. */
  update(peerId: string, id: string, fn: (m: DmMessage) => void): DmMessage | null {
    const t = this.thread(peerId)
    const m = t.find((x) => x.id === id)
    if (!m) return null
    fn(m)
    this.save(t, peerId)
    return m
  }

  /**
   * Keep a placeholder for a deleted message (local or remote). Existing
   * content is dropped, the row survives, so `hasMessage` stays true and a
   * replayed original cannot bring the message back.
   */
  tombstone(peerId: string, id: string, ts: number, own = false): void {
    this.rememberTombstone(peerId, id)
    const t = this.thread(peerId)
    const existing = t.find((x) => x.id === id)
    if (existing) {
      if (existing.deletedTs) return
      existing.text = ''
      delete existing.attachmentId
      delete existing.reactions
      delete existing.reactionEmotes
      delete existing.card
      existing.deletedTs = Date.now()
    } else {
      t.push({
        id,
        peerId,
        own,
        text: '',
        ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
        status: 'delivered',
        deletedTs: Date.now(),
      })
    }
    this.save(t, peerId)
  }

  /** Record the peer's read watermark on our own messages. One write. */
  markReadUpTo(peerId: string, upTo: number): boolean {
    if (!Number.isFinite(upTo) || upTo <= 0) return false
    const t = this.thread(peerId)
    let changed = false
    for (const m of t) {
      if (!m.own || m.deletedTs) continue
      if (m.ts <= upTo && (m.readTs ?? 0) < upTo) {
        m.readTs = upTo
        changed = true
      }
    }
    if (changed) this.save(t, peerId)
    return changed
  }

  hasMessage(peerId: string, id: string): boolean {
    return this.thread(peerId).some((m) => m.id === id)
  }

  /**
   * Peers with at least one of OUR messages still marked `failed`.
   *
   * The replay driver needs the list without walking every thread twice, and it
   * must stay honest: a message the peer never received is a message this device
   * still owes. Nothing is inferred from `sent` — only an explicit failure.
   */
  threadsWithFailures(): string[] {
    const all = this.threads()
    const out: string[] = []
    for (const [peerId, thread] of Object.entries(all)) {
      if (!Array.isArray(thread)) continue
      if (thread.some((m) => m && m.own && m.status === 'failed' && !m.deletedTs)) out.push(peerId)
    }
    return out
  }
}

/** Clamp outbound text to what one sealed body should carry. */
export function clampDmText(text: string): string {
  return typeof text === 'string' ? text.slice(0, MAX_DM_TEXT) : ''
}

function normaliseEmoji(emoji: unknown): string | null {
  if (typeof emoji !== 'string') return null
  const trimmed = emoji.trim()
  if (!trimmed || trimmed.length > MAX_REACTION_LEN) return null
  if (/[\n\r]/.test(trimmed)) return null
  return trimmed
}

/** Bounded replay ledger for reactions (one stamp per emoji + actor pair). */
const MAX_REACTION_TS = 64

/**
 * Apply one actor's stamped reaction op. `ts <= stored` is a replay or an
 * out-of-order arrival: a late "add" must never undo a newer "remove".
 * Shared by the local reactor and the inbound decoder so both write the same
 * key and enforce the same rule.
 */
function applyReactionOp(
  m: DmMessage,
  emoji: string,
  actor: string,
  op: 'add' | 'remove',
  ts: number,
  em?: DmEmoteRef,
): void {
  const clean = normaliseEmoji(emoji)
  if (!clean || !Number.isFinite(ts) || ts <= 0) return
  const key = `${clean}|${actor}`
  const stamps = { ...(m.reactionTs ?? {}) }
  if (ts <= (stamps[key] ?? 0)) return
  const set = new Set(m.reactions?.[clean] ?? [])
  if (op === 'add') set.add(actor)
  else set.delete(actor)
  const next = { ...(m.reactions ?? {}) }
  if (set.size) next[clean] = [...set]
  else delete next[clean]
  if (Object.keys(next).length) m.reactions = next
  else delete m.reactions
  stamps[key] = ts
  const ordered = Object.keys(stamps).sort((a, b) => stamps[a] - stamps[b])
  for (const old of ordered.slice(0, Math.max(0, ordered.length - MAX_REACTION_TS))) delete stamps[old]
  if (Object.keys(stamps).length) m.reactionTs = stamps
  else delete m.reactionTs
  const ref = normaliseEmoteRef(em)
  const hashes = { ...(m.reactionEmotes ?? {}) }
  if (ref && set.size) hashes[clean] = ref.h
  else delete hashes[clean]
  if (Object.keys(hashes).length) m.reactionEmotes = hashes
  else delete m.reactionEmotes
}

/** Sealed body kinds. `dm`/`dm_ack` predate the rest; every field stays
 * optional so an older client can keep decoding what it understands. */
export type DmBody =
  | { t: 'dm'; id: string; text?: string; ts?: number; e?: string; a?: string; n?: string; r?: string; c?: CardShare }
  | { t: 'dm_ack'; id: string; e?: string }
  | { t: 'dm_read'; id: string; upTo: number; e?: string }
  | { t: 'dm_edit'; id: string; text: string; ts: number; e?: string }
  | { t: 'dm_del'; id: string; ts: number; e?: string }
  | { t: 'dm_react'; id: string; emoji: string; op: 'add' | 'remove'; ts: number; e?: string; em?: DmEmoteRef }
  | { t: 'dm_typing'; at: number; e?: string }
  | FeedingDmBody
  | DuelDmBody

export type DuelBodyKind = 'duel_card' | 'duel_reveal'

interface DuelWireBase {
  k: DuelBodyKind
  /** Message id. */
  id: string
  /** Match id. */
  m: string
  /** Idempotency transition id. */
  t: string
  /** Round the transition belongs to. */
  r: number
  e?: string
}

export type DuelDmBody =
  | (DuelWireBase & { k: 'duel_card'; ref: string; value: number })
  | (DuelWireBase & { k: 'duel_reveal' })

export function encodeDuelBody(body: DuelDmBody): string {
  const { e, ...wire } = body
  return JSON.stringify({ ...wire, ...epochField(e) })
}

function decodeDuelBody(raw: Record<string, unknown>, epoch: { e?: string }): DuelDmBody | null {
  const k = raw.k
  if (k !== 'duel_card' && k !== 'duel_reveal') return null
  const part = (v: unknown, max: number): string | null =>
    typeof v === 'string' && v.length > 0 && v.length <= max && FEEDING_ID_RE.test(v) ? v : null
  const id = part(raw.id, FEEDING_LIMITS.id)
  const m = part(raw.m, FEEDING_LIMITS.id)
  const t = part(raw.t, FEEDING_LIMITS.transitionId)
  const r = finite(raw.r)
  if (!id || !m || !t || r === null || !Number.isInteger(r) || r < 1 || r > 5) return null
  const base: DuelWireBase = { k, id, m, t, r, ...epoch }
  if (k === 'duel_card') {
    const ref = raw.ref
    const value = finite(raw.value)
    if (typeof ref !== 'string' || !isContentAddress(ref) || value === null || !Number.isInteger(value) || value < 0 || value > 100) return null
    return { ...base, k, ref: ref.toLowerCase(), value }
  }
  return { ...base, k }
}

/**
 * Feeding-challenge transitions ride the SAME sealed lane as DMs. The existing
 * `t` field is the DM kind discriminator, so this family discriminates on `k`
 * and keeps `t` for the transition id (the contract's field names). An older
 * client decodes `t` as an unknown kind, gets `null`, and routes the envelope
 * on untouched — never a chat row.
 */
export type FeedingBodyKind = 'fc_invite' | 'fc_accept' | 'fc_crop' | 'fc_answer' | 'fc_verdict' | 'fc_advance'

interface FeedingWireBase {
  k: FeedingBodyKind
  /** Message id (not a match id). */
  id: string
  /** Match id. */
  m: string
  /** Idempotency transition id. */
  t: string
  /** Round the transition belongs to. */
  r: number
  /** Sender's rotating session handle. */
  e?: string
}

export type FeedingDmBody =
  | (FeedingWireBase & { k: 'fc_invite'; q: string })
  | (FeedingWireBase & { k: 'fc_accept' })
  | (FeedingWireBase & { k: 'fc_crop'; c: string; f: string })
  | (FeedingWireBase & { k: 'fc_answer'; a: string })
  | (FeedingWireBase & { k: 'fc_verdict'; v: FeedingVerdict })
  | (FeedingWireBase & { k: 'fc_advance' })

function epochField(epoch?: string): { e?: string } {
  return isEpoch(epoch) ? { e: epoch } : {}
}

/** One codec for all six transitions. The host's hidden answer is NOT a wire
 * field: `a` is the guest's typed answer on `fc_answer` only. */
export function encodeFeedingBody(body: FeedingDmBody): string {
  const { e, ...wire } = body
  return JSON.stringify({ ...wire, ...epochField(e) })
}

/** Body format for DM envelopes + receipts (all sealed end-to-end).
 * `e` piggybacks the sender's current session epoch (wave 2 C2) so replies
 * address the rotating token instead of the static home token. `a` carries a
 * private attachment object id (uploaded with the peer as recipient).
 * `n` carries the sender's display name so the recipient never has to resolve
 * it from a roster that may not contain them. `r` references the replied-to
 * message id and survives persistence + reconnection. */
export function encodeDmBody(msg: DmMessage, epoch?: string): string {
  const name = msg.senderName?.trim()
  const card = normalizeCardShare(msg.card)
  return JSON.stringify({
    t: 'dm',
    id: msg.id,
    text: clampDmText(msg.text ?? ''),
    ts: msg.ts,
    ...epochField(epoch),
    ...(msg.attachmentId ? { a: msg.attachmentId } : {}),
    // Only a real name travels; an empty one is omitted so the reader resolves
    // it from its roster rather than overriding a name the roster already has.
    ...(name ? { n: name } : {}),
    ...(msg.replyToId ? { r: msg.replyToId } : {}),
    ...(card ? { c: card } : {}),
  })
}
export function encodeAckBody(refId: string, epoch?: string): string {
  return JSON.stringify({ t: 'dm_ack', id: refId, ...epochField(epoch) })
}
export function encodeReadBody(refId: string, upTo: number, epoch?: string): string {
  return JSON.stringify({ t: 'dm_read', id: refId, upTo, ...epochField(epoch) })
}
export function encodeEditBody(id: string, text: string, ts: number, epoch?: string): string {
  return JSON.stringify({ t: 'dm_edit', id, text: clampDmText(text), ts, ...epochField(epoch) })
}
export function encodeDeleteBody(id: string, ts: number, epoch?: string): string {
  return JSON.stringify({ t: 'dm_del', id, ts, ...epochField(epoch) })
}
export function encodeReactBody(
  id: string,
  emoji: string,
  op: 'add' | 'remove',
  ts: number,
  epoch?: string,
  em?: DmEmoteRef,
): string {
  const ref = normaliseEmoteRef(em)
  return JSON.stringify({ t: 'dm_react', id, emoji, op, ts, ...epochField(epoch), ...(ref ? { em: ref } : {}) })
}
export function encodeTypingBody(at: number, epoch?: string): string {
  return JSON.stringify({ t: 'dm_typing', at, ...epochField(epoch) })
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const FEEDING_ID_RE = /^[A-Za-z0-9_.:-]+$/

/** Strict boundary for the sealed feeding wire. Every field is bounded and
 * typed; a bad body returns null so it is routed on (and dropped), never
 * half-applied to a match. */
function decodeFeedingBody(raw: Record<string, unknown>, epoch: { e?: string }): FeedingDmBody | null {
  const k = raw.k
  if (
    k !== 'fc_invite' && k !== 'fc_accept' && k !== 'fc_crop' &&
    k !== 'fc_answer' && k !== 'fc_verdict' && k !== 'fc_advance'
  ) return null

  const part = (v: unknown, max: number): string | null =>
    typeof v === 'string' && v.length > 0 && v.length <= max && FEEDING_ID_RE.test(v) ? v : null
  const text = (v: unknown, max: number): string | null =>
    typeof v === 'string' && v.trim().length > 0 && v.length <= max ? v : null

  const id = part(raw.id, FEEDING_LIMITS.id)
  const m = part(raw.m, FEEDING_LIMITS.id)
  const t = part(raw.t, FEEDING_LIMITS.transitionId)
  const r = finite(raw.r)
  if (!id || !m || !t || r === null || !Number.isInteger(r) || r < 1 || r > FEEDING_LIMITS.rounds) return null
  const base: FeedingWireBase = { k, id, m, t, r, ...epoch }

  if (k === 'fc_invite') {
    const q = text(raw.q, FEEDING_LIMITS.question)
    return q ? { ...base, k, q } : null
  }
  if (k === 'fc_crop') {
    if (typeof raw.c !== 'string' || typeof raw.f !== 'string') return null
    if (!isContentAddress(raw.c) || !isContentAddress(raw.f)) return null
    return { ...base, k, c: raw.c.toLowerCase(), f: raw.f.toLowerCase() }
  }
  if (k === 'fc_answer') {
    const a = text(raw.a, FEEDING_LIMITS.answer)
    return a ? { ...base, k, a } : null
  }
  if (k === 'fc_verdict') {
    return raw.v === 'right' || raw.v === 'wrong' ? { ...base, k, v: raw.v } : null
  }
  if (k === 'fc_accept') return { ...base, k }
  return { ...base, k }
}

/**
 * Parse one sealed body. Unknown or malformed payloads return null so the
 * caller can route the envelope elsewhere (rooms, domination, signal) — a
 * future DM kind from a newer client is ignored, never mis-parsed.
 */
export function decodeBody(json: string): DmBody | null {
  let parsed: Record<string, unknown>
  try {
    const raw = JSON.parse(json)
    if (!raw || typeof raw !== 'object') return null
    parsed = raw as Record<string, unknown>
  } catch {
    return null
  }
  const t = parsed.t
  const e = typeof parsed.e === 'string' && isEpoch(parsed.e) ? parsed.e : undefined
  const base = e ? { e } : {}

  // Feeding/duel transitions discriminate on `k` (their `t` is the transition id).
  if ('k' in parsed) {
    const k = parsed.k
    if (typeof k === 'string' && k.startsWith('duel_')) return decodeDuelBody(parsed, base)
    return decodeFeedingBody(parsed, base)
  }

  if (t === 'dm_typing') {
    const at = finite(parsed.at)
    if (at === null) return null
    return { t, at, ...base }
  }

  if (typeof parsed.id !== 'string' || !parsed.id) return null
  const id = parsed.id

  if (t === 'dm_ack') return { t, id, ...base }

  if (t === 'dm') {
    const body: Extract<DmBody, { t: 'dm' }> = { t, id, ...base }
    if (typeof parsed.text === 'string') body.text = parsed.text
    const ts = finite(parsed.ts)
    if (ts !== null) body.ts = ts
    if (typeof parsed.a === 'string' && parsed.a) body.a = parsed.a
    if (typeof parsed.n === 'string' && parsed.n) body.n = parsed.n
    if (typeof parsed.r === 'string' && parsed.r) body.r = parsed.r
    const card = normalizeCardShare(parsed.c)
    if (card) body.c = card
    return body
  }

  if (t === 'dm_read') {
    const upTo = finite(parsed.upTo)
    if (upTo === null || upTo <= 0) return null
    return { t, id, upTo, ...base }
  }

  if (t === 'dm_edit') {
    const ts = finite(parsed.ts)
    if (ts === null || typeof parsed.text !== 'string') return null
    return { t, id, text: clampDmText(parsed.text), ts, ...base }
  }

  if (t === 'dm_del') {
    const ts = finite(parsed.ts)
    if (ts === null) return null
    return { t, id, ts, ...base }
  }

  if (t === 'dm_react') {
    const ts = finite(parsed.ts)
    const emoji = normaliseEmoji(parsed.emoji)
    const op = parsed.op === 'add' || parsed.op === 'remove' ? parsed.op : null
    if (ts === null || ts <= 0 || !emoji || !op) return null
    const em = normaliseEmoteRef(parsed.em)
    return { t, id, emoji, op, ts, ...base, ...(em ? { em } : {}) }
  }

  return null
}

export interface DmManagerDeps {
  mail: MailClientLike
  store: DmStore
  identity: OrbitIdentity
  onThreadChanged: (peerId: string) => void
  /** Fired once per NEW inbound dm after it was stored (UI notification). */
  onIncoming?: (msg: DmMessage) => void
  /** A peer is typing (transient; never stored). */
  onTyping?: (peerId: string, at: number) => void
  /** Sealed feeding-challenge transition. Consumed here, never a chat row. */
  onFeeding?: (peerId: string, body: FeedingDmBody) => void
  onDuel?: (peerId: string, body: DuelDmBody) => void
}

/** The subset of MailClient the manager needs (keeps tests free of sockets). */
export interface MailClientLike {
  send(
    body: string,
    kind: 'mail',
    recipient: { publicKeyHex: string; encryptionPubHex: string },
    opts?: { id?: string; exp?: number; to?: string; base?: string },
  ): Promise<Envelope>
  readonly epoch?: { cur: string; prev: string }
}

/**
 * Box to drop a peer's sealed mail into: the node its beacon names when that
 * node is publicly dialable, otherwise the blind rendezvous both peers drain.
 * A private/link-local node address belongs to the sender's network — a PUT
 * there times out, while the worker is token-addressed and holds only sealed
 * ciphertext. No remembered node (a failed probe) already falls through to the
 * client's own base, which IS the same rendezvous in the default config.
 */
function sendBaseForPeer(peerId: string): string | null {
  const node = peerNodeFor(peerId)
  if (!node) return null
  return isPrivateNodeUrl(node) ? (getCentralApiUrl() || null) : node
}

export class DmManager {
  private readonly lastTypingAt = new Map<string, number>()
  private readonly readWatermarks = new Map<string, number>()
  private readonly retryAttempts = new Map<string, number>()
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryDelay = RETRY_BASE_MS
  private retryRuns = 0
  private resendFlight: Promise<number> | null = null
  private disposed = false

  constructor(private readonly deps: DmManagerDeps) {
    if (typeof window === 'undefined') return
    window.addEventListener(PEER_ONLINE_EVENT, this.onRetrySignal)
    window.addEventListener('online', this.onRetrySignal)
    window.addEventListener('focus', this.onRetrySignal)
    document.addEventListener('visibilitychange', this.onVisibility)
  }

  /** Stop the outbox driver (used by tests and on teardown). */
  dispose(): void {
    this.disposed = true
    if (this.retryTimer !== null) clearTimeout(this.retryTimer)
    this.retryTimer = null
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    window.removeEventListener(PEER_ONLINE_EVENT, this.onRetrySignal)
    window.removeEventListener('online', this.onRetrySignal)
    window.removeEventListener('focus', this.onRetrySignal)
    document.removeEventListener('visibilitychange', this.onVisibility)
  }

  /** A reason to believe delivery is possible again: reset backoff and retry. */
  private readonly onRetrySignal = (): void => {
    if (this.deps.store.threadsWithFailures().length === 0) return
    // A peer coming back / the window being focused is NEW evidence that a
    // held message can land: re-arm its attempt budget, not just the timer.
    this.retryAttempts.clear()
    this.retryDelay = RETRY_BASE_MS
    void this.runRetry()
  }

  private readonly onVisibility = (): void => {
    if (typeof document !== 'undefined' && !document.hidden) this.onRetrySignal()
  }

  /**
   * Failed rows whose send budget is not spent. An exhausted row stays `failed`
   * (the honest state) but owes no further timer — the old chain re-armed
   * itself every 5 minutes doing nothing.
   */
  private hasOwedRetry(): boolean {
    return this.deps.store.threadsWithFailures().some((peer) =>
      this.deps.store.thread(peer).some((m) =>
        m.own && m.status === 'failed' && !m.deletedTs &&
        (this.retryAttempts.get(`${peer}:${m.id}`) ?? 0) < RETRY_MAX_ATTEMPTS,
      ),
    )
  }

  /** One timer, chained only while a failed row still owes a send. */
  private scheduleRetry(): void {
    if (this.disposed || typeof window === 'undefined' || this.retryTimer !== null) return
    if (!this.hasOwedRetry()) return
    const delay = this.retryDelay
    this.retryDelay = Math.min(delay * 2, RETRY_MAX_MS)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.runRetry()
    }, delay)
  }

  private async runRetry(): Promise<void> {
    if (this.retryRuns > 0 || this.disposed) return
    this.retryRuns += 1
    try {
      if (await this.resendFailed() > 0) this.retryDelay = RETRY_BASE_MS
    } finally {
      this.retryRuns -= 1
    }
    this.scheduleRetry()
  }

  private epochId(): string | undefined {
    return this.deps.mail.epoch?.cur
  }

  /** Seal + PUT to the peer's current address. Throws when keys are unknown. */
  private sendBody(peerId: string, body: string, exp?: number): Promise<Envelope> {
    const keys = this.deps.store.peerKeys(peerId)
    if (!keys?.publicKeyHex || !keys.encryptionPubHex) {
      return Promise.reject(new Error('peer keys unknown'))
    }
    // A peer on another node keeps its mailbox THERE: drop the sealed
    // envelope straight into that node's box (it cannot read it either) —
    // unless its node is an undialable private address, in which case the
    // shared rendezvous is the only box both sides can reach.
    const peerBase = sendBaseForPeer(peerId)
    return this.deps.mail.send(
      body,
      'mail',
      { publicKeyHex: keys.publicKeyHex, encryptionPubHex: keys.encryptionPubHex },
      {
        to: peerAddressToken(keys, deliveryToken),
        ...(peerBase ? { base: peerBase } : {}),
        ...(exp ? { exp } : {}),
      },
    )
  }

  /** Send an already-encoded sealed challenge body over the SAME transport a
   *  DM uses: `sendBody` resolves the peer's keys/box and calls the mail facade,
   *  which copies the envelope to the mesh (SWARM_DM) and PUTs it to the
   *  courier. No separate transport, no node route. */
  sendFeedingBody(peerId: string, body: string, exp?: number): Promise<Envelope> {
    return this.sendBody(peerId, body, exp)
  }

  /** Outgoing DM: optimistic append -> seal+PUT to courier via MailClient.
   *  `senderName` is sealed into the body so the recipient renders the author
   *  by name without a roster lookup. */
  async send(
    peerId: string,
    text: string,
    attachmentId?: string,
    senderName?: string,
    opts?: { replyToId?: string; card?: CardShare },
  ): Promise<DmMessage> {
    const keys = this.deps.store.peerKeys(peerId)
    const card = normalizeCardShare(opts?.card)
    const msg: DmMessage = {
      id: `dm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      peerId,
      own: true,
      text: clampDmText(text),
      ts: Date.now(),
      status: 'sending',
      ...(attachmentId ? { attachmentId } : {}),
      ...(senderName?.trim() ? { senderName: senderName.trim() } : {}),
      ...(opts?.replyToId ? { replyToId: opts.replyToId } : {}),
      ...(card ? { card } : {}),
    }
    this.deps.store.appendLocal(msg)
    this.deps.onThreadChanged(peerId)
    if (!keys) {
      msg.status = 'failed'
      this.deps.store.setStatus(peerId, msg.id, 'failed')
      this.deps.onThreadChanged(peerId)
      logger.warn('[dm] no pubkey known for peer — message held locally (will deliver on retry)')
      this.scheduleRetry()
      return msg
    }
    try {
      // The recipient never has our node's row: seal the content address so
      // they can verify swarm bytes instead of 404ing on a local object id.
      const wire = { ...msg, attachmentId: await wireAttachmentId(msg.attachmentId), card: await wireCardShare(msg.card) }
      const env = await this.sendBody(peerId, encodeDmBody(wire, this.epochId()))
      msg.status = 'sent'
      msg.envelopeId = env.id
    } catch {
      msg.status = 'failed'
    }
    this.deps.store.setStatus(peerId, msg.id, msg.status)
    this.deps.onThreadChanged(peerId)
    // Schedule only AFTER the failure is durable: threadsWithFailures() is the
    // outbox view, and an unsaved row looks like "nothing owed".
    if (msg.status === 'failed') this.scheduleRetry()
    return msg
  }

  /**
   * Re-send every message this device authored that never left it.
   *
   * A `failed` row used to be terminal: the player's words stayed on their own
   * disk forever, with no path back even after the courier returned. This is
   * the missing half of "persistent": the OUTBOX is the store (nothing new is
   * persisted), and this replays it.
   *
   * Idempotent by construction — the envelope id is derived from the message id
   * (encodeDmBody), so the peer dedupes a replay instead of showing the message
   * twice. Bounded so a long backlog cannot flood the courier on every reconnect.
   */
  async resendFailed(peerId?: string, limit = 20): Promise<number> {
    // Single flight inside the manager: the timer and hook callers share one
    // replay, so a second trigger cannot double-send every held message.
    if (this.resendFlight) return this.resendFlight
    const flight = this.replayFailed(peerId, limit).finally(() => {
      if (this.resendFlight === flight) this.resendFlight = null
    })
    this.resendFlight = flight
    return flight
  }

  private async replayFailed(peerId?: string, limit = 20): Promise<number> {
    const peers = peerId ? [peerId] : this.deps.store.threadsWithFailures()
    let sent = 0
    for (const peer of peers) {
      const pending = this.deps.store.thread(peer).filter((m) => m.own && m.status === 'failed' && !m.deletedTs)
      for (const msg of pending.slice(0, limit)) {
        if (!this.deps.store.peerKeys(peer)) continue
        const key = `${peer}:${msg.id}`
        if ((this.retryAttempts.get(key) ?? 0) >= RETRY_MAX_ATTEMPTS) continue
        this.retryAttempts.set(key, (this.retryAttempts.get(key) ?? 0) + 1)
        setRetrying(msg.id, true)
        try {
          const wire = { ...msg, attachmentId: await wireAttachmentId(msg.attachmentId), card: await wireCardShare(msg.card) }
          const env = await this.sendBody(peer, encodeDmBody(wire, this.epochId()))
          this.deps.store.update(peer, msg.id, (m) => {
            m.status = 'sent'
            m.envelopeId = env.id
          })
          this.retryAttempts.delete(key)
          sent += 1
        } catch {
          // Still unreachable: leave the row failed for the next attempt.
        } finally {
          setRetrying(msg.id, false)
        }
      }
    }
    if (sent > 0) this.deps.onThreadChanged(peerId ?? '')
    return sent
  }

  /** Author-only edit. Reverts locally when the peer cannot be reached, so the
   *  UI never shows a correction the other side did not receive. */
  async edit(peerId: string, id: string, text: string): Promise<boolean> {
    const next = clampDmText(text).trim()
    if (!next) return false
    const current = this.deps.store.thread(peerId).find((m) => m.id === id)
    if (!current || !current.own || current.deletedTs) return false
    const previous = { text: current.text, editedTs: current.editedTs }
    const ts = Date.now()
    this.deps.store.update(peerId, id, (m) => {
      m.text = next
      m.editedTs = ts
    })
    this.deps.onThreadChanged(peerId)
    try {
      await this.sendBody(peerId, encodeEditBody(id, next, ts, this.epochId()))
      return true
    } catch {
      this.deps.store.update(peerId, id, (m) => {
        m.text = previous.text
        if (previous.editedTs) m.editedTs = previous.editedTs
        else delete m.editedTs
      })
      this.deps.onThreadChanged(peerId)
      return false
    }
  }

  /**
   * Delete. `forEveryone: false` is a local hide (the peer keeps their copy);
   * the default notifies the author's peer. Both paths leave a tombstone, so
   * the message can never reappear from a replayed envelope.
   *
   * Returns false when the remote half could not be sent — the local delete
   * still stands, and the caller must say so instead of claiming a global
   * deletion.
   */
  async remove(peerId: string, id: string, opts?: { forEveryone?: boolean }): Promise<boolean> {
    const msg = this.deps.store.thread(peerId).find((m) => m.id === id)
    if (!msg) return false
    const forEveryone = opts?.forEveryone !== false
    // Only the author may delete for the other side; anyone may delete from
    // their own device. Both leave a tombstone, so neither can resurrect.
    if (forEveryone && !msg.own) return false
    this.deps.store.tombstone(peerId, id, msg.ts, msg.own)
    this.deps.onThreadChanged(peerId)
    if (!forEveryone) return true
    try {
      await this.sendBody(peerId, encodeDeleteBody(id, Date.now(), this.epochId()))
      return true
    } catch {
      return false
    }
  }

  /** Add/remove one reaction as this identity. Reverts on a failed send. */
  async react(peerId: string, id: string, emoji: string, on: boolean, em?: DmEmoteRef): Promise<boolean> {
    const clean = normaliseEmoji(emoji)
    if (!clean) return false
    const msg = this.deps.store.thread(peerId).find((m) => m.id === id)
    if (!msg || msg.deletedTs) return false
    const me = this.deps.identity.orbitId
    // Strictly newer than any stamp this actor already used, so a same-ms
    // second click still registers and a stale inbound op cannot undo it.
    const ts = Math.max(Date.now(), (msg.reactionTs?.[`${clean}|${me}`] ?? 0) + 1)
    const apply = (add: boolean, stamp: number) => {
      this.deps.store.update(peerId, id, (m) => applyReactionOp(m, clean, me, add ? 'add' : 'remove', stamp, em))
      this.deps.onThreadChanged(peerId)
    }
    apply(on, ts)
    try {
      await this.sendBody(peerId, encodeReactBody(id, clean, on ? 'add' : 'remove', ts, this.epochId(), em))
      return true
    } catch {
      // The revert must outrank the optimistic op it withdraws.
      apply(!on, ts + 1)
      return false
    }
  }

  /** Throttled transient ping. Never stored, never awaited by the caller. */
  type(peerId: string): void {
    const now = Date.now()
    if (!shouldEmitTyping(this.lastTypingAt.get(peerId) ?? 0, now)) return
    this.lastTypingAt.set(peerId, now)
    void this.sendBody(peerId, encodeTypingBody(now, this.epochId()), now + TYPING_TTL_MS).catch(
      () => { /* typing is best-effort by definition */ },
    )
  }

  /**
   * Tell the peer which of THEIR messages we actually viewed. One sealed event
   * per watermark; a restart may re-send the same one and the receiver's merge
   * is idempotent, so no persistence beyond the thread is needed.
   */
  markRead(peerId: string, upTo: number): void {
    if (!Number.isFinite(upTo) || upTo <= 0) return
    // The watermark describes THEIR messages that we viewed, so the reference
    // is the peer's last message at or below `upTo` — not our own.
    const theirs = this.deps.store.thread(peerId).filter((m) => !m.own && !m.deletedTs)
    const last = theirs.filter((m) => m.ts <= upTo).slice(-1)[0]
    if (!last) return
    const previous = this.readWatermarks.get(peerId) ?? 0
    if (upTo <= previous) return
    this.readWatermarks.set(peerId, upTo)
    void this.sendBody(peerId, encodeReadBody(last.id, upTo, this.epochId())).catch(() => {})
  }

  private applyEdit(peerId: string, id: string, text: string, ts: number): void {
    if (this.deps.store.isTombstoned(peerId, id)) return
    const msg = this.deps.store.thread(peerId).find((m) => m.id === id)
    // No row yet: throw so the envelope stays unacked and is redelivered after
    // the original lands. Only the author can edit: a row we wrote (`own`)
    // must never change from an inbound event.
    if (!msg) throw new Error('mail-dm: edit arrived before its message')
    if (msg.own || msg.deletedTs) return
    const base = msg.editedTs ?? msg.ts
    if (ts < base) return // stale edit or a replay: loses deterministically
    if (ts === base && text === msg.text) return // idempotent
    this.deps.store.update(peerId, id, (m) => {
      m.text = text
      m.editedTs = ts
    })
    this.deps.onThreadChanged(peerId)
  }

  private applyRemoteDelete(peerId: string, id: string, ts: number): void {
    const msg = this.deps.store.thread(peerId).find((m) => m.id === id)
    if (msg?.own) return // a peer may not delete what we authored
    this.deps.store.tombstone(peerId, id, msg?.ts ?? ts)
    this.deps.onThreadChanged(peerId)
  }

  private applyRemoteReaction(
    peerId: string,
    id: string,
    emoji: string,
    op: 'add' | 'remove',
    ts: number,
    em?: DmEmoteRef,
  ): void {
    const clean = normaliseEmoji(emoji)
    if (!clean || !Number.isFinite(ts) || ts <= 0) return
    if (this.deps.store.isTombstoned(peerId, id)) return
    const msg = this.deps.store.thread(peerId).find((m) => m.id === id)
    if (!msg) throw new Error('mail-dm: reaction arrived before its message')
    if (msg.deletedTs) return
    if (ts <= (msg.reactionTs?.[`${clean}|${peerId}`] ?? 0)) return
    // The code names OUR emote: a peer cannot re-point it at different bytes
    // (or at a key this device never registered).
    const ref = normaliseEmoteRef(em)
    const local = ref ? loadEmotes(this.deps.identity.orbitId)[emoteCode(ref.k)] : undefined
    const verified = ref && local?.hash === ref.h ? ref : undefined
    this.deps.store.update(peerId, id, (m) => applyReactionOp(m, clean, peerId, op, ts, verified))
    this.deps.onThreadChanged(peerId)
  }

  /** Inbound hook wired to MailClient.onMail (opened envelopes only).
   * Returns true when the body was a DM event (consumed); room wires and
   * foreign kinds return false so the caller can route on. */
  handleOpened(opened: OpenedEnvelope, env: Envelope): boolean {
    const body = decodeBody(opened.body)
    if (!body) return false
    const peerId = opened.senderOrbitId
    // Trust-on-first-use: cache the sealing peer's pubkey material. The
    // sender's X25519 enc pub rides the wire as env.fromEph (ECIES input),
    // so replies/acks can be sealed back without a prior contact entry.
    const prior = this.deps.store.peerKeys(peerId)
    this.deps.store.rememberPeer(peerId, {
      // An empty fromEph or senderPubHex must not wipe keys already known.
      publicKeyHex: opened.senderPubHex || prior?.publicKeyHex || '',
      encryptionPubHex: env.fromEph || prior?.encryptionPubHex || '',
      ...(prior?.displayName ? { displayName: prior.displayName } : {}),
      // Learn the sender's rotating handle from the sealed body (C2); keep the
      // last known epoch when this body predates rotation.
      epoch: isEpoch(body.e) ? body.e : prior?.epoch,
    })

    // Feeding transitions are not messages: route them to the game and stop.
    // Returning true keeps them out of the room/signal chain and out of the
    // DM thread (no row, no unread badge, no fabricated delivery state).
    if ('k' in body) {
      if (body.k.startsWith('duel_')) this.deps.onDuel?.(peerId, body as DuelDmBody)
      else this.deps.onFeeding?.(peerId, body as FeedingDmBody)
      return true
    }

    if (body.t === 'dm_ack') {
      const own = this.deps.store.thread(peerId).find((m) => m.id === body.id)
      if (own) {
        this.deps.store.setStatus(peerId, body.id, 'delivered')
        this.deps.onThreadChanged(peerId)
      }
      return true
    }

    if (body.t === 'dm_read') {
      if (this.deps.store.markReadUpTo(peerId, body.upTo)) this.deps.onThreadChanged(peerId)
      return true
    }

    if (body.t === 'dm_typing') {
      this.deps.onTyping?.(peerId, body.at)
      return true
    }

    if (body.t === 'dm_edit') {
      this.applyEdit(peerId, body.id, body.text, body.ts)
      return true
    }

    if (body.t === 'dm_del') {
      this.applyRemoteDelete(peerId, body.id, body.ts)
      return true
    }

    if (body.t === 'dm_react') {
      this.applyRemoteReaction(peerId, body.id, body.emoji, body.op, body.ts, body.em)
      return true
    }

    // body.t === 'dm'
    // A durable tombstone outlives the thread slice: a replayed original never
    // resurrects deleted content, and gets acked so it stops circulating.
    if (this.deps.store.isTombstoned(peerId, body.id)) return true
    if (this.deps.store.hasMessage(peerId, body.id)) {
      // Already have it (our own echo, a tombstone, or a mesh+mailbox replay).
      // Re-ack: the first ack may have been lost, and silence left the sender's
      // row 'sent' forever instead of delivered. The ack is idempotent.
      void this.sendBody(peerId, encodeAckBody(body.id, this.epochId())).catch(
        () => { /* best-effort receipt */ },
      )
      return true
    }
    const inbound: DmMessage = {
      id: body.id,
      peerId,
      own: false,
      text: body.text || '',
      ts: body.ts || Date.now(),
      status: 'delivered',
      envelopeId: opened.id,
      ...(typeof body.a === 'string' && body.a ? { attachmentId: body.a } : {}),
      // Absent on messages from an older client — the renderer falls back to
      // its roster for those, which is the pre-fix behaviour.
      ...(typeof body.n === 'string' && body.n ? { senderName: body.n } : {}),
      ...(typeof body.r === 'string' && body.r ? { replyToId: body.r } : {}),
      ...(body.c ? { card: body.c } : {}),
    }
    this.deps.store.appendLocal(inbound)
    this.deps.onThreadChanged(peerId)
    this.deps.onIncoming?.(inbound)
    // Receipt rides the same sealed channel back to the sender's box.
    void this.sendBody(peerId, encodeAckBody(body.id, this.epochId())).catch(
      () => { /* best-effort receipt */ },
    )
    return true
  }
}
