/**
 * gmatch rendezvous — a free, blind meeting point for sealed mail, signed
 * presence/social-op envelopes and the public server directory.
 *
 * It holds ONLY opaque base64 bytes and bounded, self-declared metadata: no
 * message bodies, no media, no profiles. The wire is the SAME one the node's
 * courier speaks (utils/mail-client.ts): PUT/GET/DELETE /api/mail/:token and
 * GET/POST /api/servers.
 *
 * Storage is ONE Durable Object (free tier, SQLite-backed) — NOT Cloudflare
 * KV, whose free write/list budget a 60s presence heartbeat exhausts. All
 * tokens share the single DO; it keeps bounded in-memory maps and persists the
 * whole state on each mutation.
 *
 * The DO also runs ONE blind WebSocket relay (`GET /api/swarm/ws`). MailClient
 * still has no mailbox socket and falls back to 20s polling, but MEDIA needs a
 * transport: two installs behind different NATs with no TURN and no shared node
 * can still exchange SWARM_FRAME chunks through this relay. It is the same job
 * the node's own WS relay does (apps/api/src/ws-bus.ts) — it forwards sealed
 * client-to-client frames between connected sockets WITHOUT opening them. It
 * holds no identity, does no auth, and never reads `swarm`: to this Worker the
 * payload is ciphertext it cannot decrypt. Frames are broadcast in memory only,
 * never stored, and never persisted to ctx.storage.
 */

import { DurableObject } from 'cloudflare:workers'

type Env = { RENDEZVOUS_DO: DurableObjectNamespace; RELAY_DO: DurableObjectNamespace }

const TOKEN_RE = /^[0-9a-f]{32,64}$/i
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/
const HEX64_RE = /^[0-9a-f]{64}$/i
const SLUG_RE = /^[a-z0-9-]{1,24}$/

const MAIL_TTL_S = 120
const SERVER_TTL_S = 24 * 60 * 60
const MAX_SEALED = 64 * 1024
const MAX_MAIL_PER_TOKEN = 256
const MAX_MAIL_TOKENS = 4096
const MAX_ACK_IDS = 1024
const MAX_SERVERS = 100

// Blind SWARM_FRAME relay bounds (free tier: keep one socket from fanning out
// an unbounded payload, and one client from opening unlimited sockets).
const MAX_RELAY_MESSAGE_BYTES = 16 * 1024
const MAX_SWARM_OBJECT_BYTES = 16 * 1024
const MAX_SWARM_SOCKETS = 256

type MailEnvelope = {
  v: 2
  kind: string
  to: string
  id: string
  sealed: string
  fromEph?: string
  exp?: number
}

type ServerRow = {
  id: string
  name: string
  description: string
  owner_id: string
  password_required: 0 | 1
  endpoint_hint: string
  user_count: number | null
  online_count: number | null
  is_private: 0 | 1
  tags: string[]
  created_at: string
  last_seen: string
}

type StoredMail = { env: MailEnvelope; storedAt: number }
type Persisted = {
  mail: Record<string, StoredMail[]>
  servers: Record<string, ServerRow & { storedAt: number }>
}

function reply(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    },
  })
}

/** SHAPE only. The sealed bytes are never opened or interpreted. */
function validEnvelope(raw: unknown, token: string): raw is MailEnvelope {
  if (!raw || typeof raw !== 'object') return false
  const e = raw as Record<string, unknown>
  return e.v === 2 &&
    typeof e.kind === 'string' && e.kind.length > 0 && e.kind.length <= 16 &&
    typeof e.to === 'string' && e.to === token && TOKEN_RE.test(e.to) &&
    typeof e.id === 'string' && ID_RE.test(e.id) &&
    typeof e.sealed === 'string' && e.sealed.length > 0 && e.sealed.length <= MAX_SEALED &&
    (e.fromEph === undefined || (typeof e.fromEph === 'string' && HEX64_RE.test(e.fromEph))) &&
    (e.exp === undefined || (typeof e.exp === 'number' && Number.isFinite(e.exp) && e.exp > 0))
}

/**
 * SHAPE only, and deliberately shallow. A relayable frame is EXACTLY
 * `{ type: 'SWARM_FRAME', swarm: <object> }`. Anything that looks like a server
 * event (a bare `{ type: ... }` with no `swarm`) is refused, and so is a
 * non-object `swarm`. The Worker never reads, decrypts or interprets `swarm` —
 * it is sealed ciphertext to this relay.
 */
function isSwarmFrameEnvelope(raw: unknown): raw is { type: 'SWARM_FRAME'; swarm: Record<string, unknown> } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const r = raw as Record<string, unknown>
  if (r.type !== 'SWARM_FRAME') return false
  const swarm = r.swarm
  return !!swarm && typeof swarm === 'object' && !Array.isArray(swarm)
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v = await req.json()
    return v && typeof v === 'object' ? v as Record<string, unknown> : null
  } catch {
    return null
  }
}

function mailKey(token: string, id: string): string {
  return `${token}:${id}`
}

function validHint(hint: string): boolean {
  if (!hint) return true
  if (/^https?:\/\//i.test(hint)) {
    try {
      const u = new URL(hint)
      return u.protocol === 'http:' || u.protocol === 'https:'
    } catch {
      return false
    }
  }
  return /^[A-Za-z0-9._-]{1,120}(:\d{1,5})?$/.test(hint)
}

function clampCount(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), 1_000_000) : null
}

function parseTags(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const seen = new Set<string>()
  for (const raw of v) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().toLowerCase()
    if (!SLUG_RE.test(tag) || seen.has(tag)) continue
    seen.add(tag)
    if (seen.size >= 10) break
  }
  return [...seen]
}

async function hexId(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export class RendezvousDO extends DurableObject<Env> {
  private mail = new Map<string, StoredMail[]>()
  private servers = new Map<string, ServerRow & { storedAt: number }>()
  private loaded = false
  // Open relay sockets, in-memory only (insertion-ordered: the first value is
  // the oldest, used to evict on overflow). Never persisted.
  private sockets = new Set<WebSocket>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    void this.ctx.blockConcurrencyWhile(async () => {
      // Legacy single-blob state (migration path).
      const saved = await this.ctx.storage.get<Persisted>('state')
      if (saved) {
        for (const [token, rows] of Object.entries(saved.mail || {})) this.mail.set(token, rows)
        for (const [id, row] of Object.entries(saved.servers || {})) this.servers.set(id, row)
      }
      // Per-token mail rows: a write only touches the box it changed.
      const mailRows = await this.ctx.storage.list<StoredMail[]>({ prefix: 'mail:' })
      for (const [key, rows] of mailRows) {
        const token = key.slice(5)
        if (Array.isArray(rows) && rows.length) this.mail.set(token, rows)
      }
      const serverRows = await this.ctx.storage.get<Record<string, ServerRow & { storedAt: number }>>('servers')
      if (serverRows) for (const [id, row] of Object.entries(serverRows)) this.servers.set(id, row)
      // The DO hibernates: after idle it wakes in a NEW isolate where `sockets`
      // is empty, so a frame arriving on a still-open WebSocket would fan out to
      // nobody. The hibernation API keeps the sockets attached to the object —
      // rebuild our index from them on EVERY wake. Without this the guaranteed
      // relay silently dies after ~10s idle, which reads as a flaky connection.
      for (const ws of this.ctx.getWebSockets()) this.sockets.add(ws)
      this.loaded = true
    })
  }

  private async persistMail(token: string): Promise<void> {
    const rows = this.mail.get(token)
    if (rows && rows.length) await this.ctx.storage.put(`mail:${token}`, rows)
    else await this.ctx.storage.delete(`mail:${token}`)
  }

  private async persistServers(): Promise<void> {
    const data: Record<string, ServerRow & { storedAt: number }> = {}
    for (const [id, row] of this.servers) data[id] = row
    await this.ctx.storage.put('servers', data)
  }

  private purgeExpired(now: number): void {
    for (const [token, rows] of this.mail) {
      const live = rows.filter((r) => (r.env.exp ?? r.storedAt + MAIL_TTL_S * 1000) > now)
      if (live.length) this.mail.set(token, live)
      else this.mail.delete(token)
    }
    for (const [id, row] of this.servers) {
      if (row.storedAt + SERVER_TTL_S * 1000 <= now) this.servers.delete(id)
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.loaded) await this.ctx.blockConcurrencyWhile(async () => {})
    const now = Date.now()
    this.purgeExpired(now)
    const url = new URL(request.url)
    const path = url.pathname

    // Blind SWARM_FRAME relay: the transport two NATs apart need when no direct
    // WebRTC path and no shared node exist. It carries sealed ciphertext only.
    if (path === '/api/swarm/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return reply({ error: 'websocket upgrade required' }, 426)
      }
      const pair = new WebSocketPair()
      const [client, server] = Object.values(pair)
      this.ctx.acceptWebSocket(server)
      this.addSocket(server)
      return new Response(null, { status: 101, webSocket: client })
    }

    if (path === '/api/mail/ws') return reply({ error: 'no mailbox socket; MailClient polls every 20s' }, 501)

    const ack = path.match(/^\/api\/mail\/([^/]+)\/ack$/)
    if (ack && request.method === 'POST') {
      const token = ack[1]
      if (!TOKEN_RE.test(token)) return reply({ error: 'invalid token' }, 400)
      const body = await readJson(request)
      if (!body || !Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) {
        return reply({ error: 'ids must be an array' }, 400)
      }
      if (body.ids.length > MAX_ACK_IDS) return reply({ error: 'too many ids' }, 400)
      const ids = new Set(body.ids as string[])
      const rows = this.mail.get(token) || []
      const kept = rows.filter((r) => !ids.has(r.env.id))
      this.mail.set(token, kept)
      await this.persistMail(token)
      return reply({ ok: true, deleted: rows.length - kept.length }, 200)
    }

    const box = path.match(/^\/api\/mail\/([^/]+)$/)
    if (box) {
      const token = box[1]
      if (!TOKEN_RE.test(token)) return reply({ error: 'invalid token' }, 400)
      if (request.method === 'PUT') {
        const body = await readJson(request)
        const e = body?.env
        if (!validEnvelope(e, token)) return reply({ error: 'malformed envelope' }, 400)
        const rows = this.mail.get(token) || []
        const next = rows.filter((r) => r.env.id !== e.id)
        next.push({ env: e, storedAt: now })
        this.mail.set(token, next.slice(-MAX_MAIL_PER_TOKEN))
        // Bound the number of tokens: an anonymous writer could otherwise
        // create unlimited boxes, each re-serialized on every persist().
        if (!rows.length && this.mail.size > MAX_MAIL_TOKENS) {
          const oldest = this.mail.keys().next().value
          if (oldest !== undefined && oldest !== token) this.mail.delete(oldest)
        }
        await this.persistMail(token)
        return reply({ ok: true }, 202)
      }
      if (request.method === 'GET') {
        const rows = this.mail.get(token) || []
        return reply({ envelopes: rows.map((r) => r.env) }, 200)
      }
      if (request.method === 'DELETE') {
        const body = request.body ? await readJson(request) : null
        const ids = Array.isArray(body?.ids) && body.ids.every((id) => typeof id === 'string')
          ? body.ids as string[]
          : undefined
        if (ids && ids.length > MAX_ACK_IDS) return reply({ error: 'too many ids' }, 400)
        const rows = this.mail.get(token) || []
        const kept = ids ? rows.filter((r) => !ids.includes(r.env.id)) : []
        this.mail.set(token, kept)
        await this.persistMail(token)
        return reply({ ok: true, deleted: rows.length - kept.length }, 200)
      }
      return reply({ error: 'method not allowed' }, 405)
    }

    if (path === '/api/servers') {
      if (request.method === 'GET') {
        const rows = [...this.servers.values()].slice(-MAX_SERVERS)
        return reply({ servers: rows.map(({ storedAt: _storedAt, ...row }) => row) }, 200)
      }
      if (request.method === 'POST') {
        const body = await readJson(request)
        if (!body) return reply({ error: 'invalid json' }, 400)
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : ''
        if (!name) return reply({ error: 'name is required' }, 400)
        const description = typeof body.description === 'string' ? body.description.trim().slice(0, 200) : ''
        const endpointHint = typeof body.endpoint_hint === 'string' ? body.endpoint_hint.trim().slice(0, 120) : ''
        if (!validHint(endpointHint)) return reply({ error: 'invalid endpoint_hint' }, 400)
        // owner_name, owner_id, pubkey and every signature header are ignored:
        // this is a blind bulletin board, never an identity authority.
        const row: ServerRow = {
          id: await hexId(`${name}|${endpointHint}`),
          name,
          description,
          owner_id: '',
          password_required: body.password_required === true ? 1 : 0,
          endpoint_hint: endpointHint,
          user_count: clampCount(body.user_count),
          online_count: clampCount(body.online_count),
          is_private: body.private === true ? 1 : 0,
          tags: parseTags(body.tags),
          created_at: new Date(now).toISOString(),
          last_seen: new Date(now).toISOString(),
        }
        this.servers.set(row.id, { ...row, storedAt: now })
        if (this.servers.size > MAX_SERVERS) {
          const oldest = [...this.servers.entries()].sort((a, b) => a[1].storedAt - b[1].storedAt)[0]
          if (oldest) this.servers.delete(oldest[0])
        }
        await this.persistServers()
        return reply({ server: row }, 201)
      }
      return reply({ error: 'method not allowed' }, 405)
    }

    return reply({ error: 'not found' }, 404)
  }

  // --- Blind SWARM_FRAME relay (DO WebSocket API) ---------------------------
  // One socket set per DO. A frame from one socket is fanned out to every OTHER
  // socket verbatim; the sender never gets an echo. Nothing is decrypted,
  // stored or persisted — this is a relay, not an authority.

  private addSocket(ws: WebSocket): void {
    this.sockets.add(ws)
    // Free tier: cap concurrent sockets. Drop the OLDEST (first inserted) so a
    // client that reconnects cannot crowd out everyone else indefinitely.
    if (this.sockets.size > MAX_SWARM_SOCKETS) {
      const oldest = this.sockets.values().next().value
      if (oldest) this.dropSocket(oldest)
    }
  }

  private dropSocket(ws: WebSocket): void {
    this.sockets.delete(ws)
    try {
      ws.close()
    } catch {
      /* already closed */
    }
  }

  private relaySwarmFrame(sender: WebSocket, raw: string): void {
    // Bound the raw frame first: one sender must not fan out an unbounded blob.
    if (raw.length > MAX_RELAY_MESSAGE_BYTES) return
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    if (!isSwarmFrameEnvelope(parsed)) return
    // Bound the swarm object independently (it is sealed; we only measure it).
    let swarmBytes = 0
    try {
      swarmBytes = JSON.stringify(parsed.swarm).length
    } catch {
      return
    }
    if (swarmBytes > MAX_SWARM_OBJECT_BYTES) return
    // Forward the ORIGINAL bytes verbatim — never re-encode or interpret them.
    for (const other of this.sockets) {
      if (other === sender) continue
      try {
        other.send(raw)
      } catch {
        // A dead socket must not break the fan-out; drop it and move on.
        this.dropSocket(other)
      }
    }
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string') return
    this.relaySwarmFrame(ws, message)
  }

  override webSocketClose(ws: WebSocket): void {
    this.sockets.delete(ws)
  }

  override webSocketError(ws: WebSocket): void {
    this.sockets.delete(ws)
  }
}

// Small per-isolate abuse guard: anonymous mail writes and polling can burn
// the free daily request budget fast. 300 requests/min per IP is far above a
// normal client (presence + mail + directory) and blocks scripted floods.
const rate = new Map<string, { window: number; count: number }>()
const RATE_LIMIT = 300
function allowRequest(ip: string, now: number): boolean {
  if (rate.size > 4096) rate.clear()
  const entry = rate.get(ip)
  if (!entry || now - entry.window >= 60_000) {
    rate.set(ip, { window: now, count: 1 })
    return true
  }
  entry.count += 1
  return entry.count <= RATE_LIMIT
}

/** Dedicated relay object: video/SWARM_FRAME fan-out never blocks mail or
 *  the directory, which stay on RendezvousDO. Nothing is persisted. */
export class RelayDO extends DurableObject<Env> {
  private sockets = new Set<WebSocket>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    void this.ctx.blockConcurrencyWhile(async () => {
      for (const ws of this.ctx.getWebSockets()) this.sockets.add(ws)
    })
  }

  private addSocket(ws: WebSocket): void {
    this.sockets.add(ws)
    if (this.sockets.size > MAX_SWARM_SOCKETS) {
      const oldest = this.sockets.values().next().value
      if (oldest) this.dropSocket(oldest)
    }
  }

  private dropSocket(ws: WebSocket): void {
    this.sockets.delete(ws)
    try { ws.close() } catch { /* already closed */ }
  }

  private relaySwarmFrame(sender: WebSocket, raw: string): void {
    if (raw.length > MAX_RELAY_MESSAGE_BYTES) return
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return }
    if (!isSwarmFrameEnvelope(parsed)) return
    let swarmBytes = 0
    try { swarmBytes = JSON.stringify(parsed.swarm).length } catch { return }
    if (swarmBytes > MAX_SWARM_OBJECT_BYTES) return
    for (const other of this.sockets) {
      if (other === sender) continue
      try { other.send(raw) } catch { this.dropSocket(other) }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname !== '/api/swarm/ws' || request.headers.get('Upgrade') !== 'websocket') {
      return reply({ error: 'websocket upgrade required' }, 426)
    }
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    this.ctx.acceptWebSocket(server)
    this.addSocket(server)
    for (const ws of this.ctx.getWebSockets()) this.sockets.add(ws)
    return new Response(null, { status: 101, webSocket: client })
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string') return
    this.relaySwarmFrame(ws, message)
  }

  override webSocketClose(ws: WebSocket): void { this.sockets.delete(ws) }
  override webSocketError(ws: WebSocket): void { this.sockets.delete(ws) }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': request.headers.get('Access-Control-Request-Headers') || '*',
          'Access-Control-Max-Age': '86400',
        },
      })
    }
    const ip = request.headers.get('cf-connecting-ip') || 'anonymous'
    if (!allowRequest(ip, Date.now())) {
      return reply({ error: 'rate limited' }, 429)
    }
    const url = new URL(request.url)
    if (url.pathname === '/api/swarm/ws' && env.RELAY_DO) {
      return env.RELAY_DO.get(env.RELAY_DO.idFromName('relay')).fetch(request)
    }
    const id = env.RENDEZVOUS_DO.idFromName('global')
    const stub = env.RENDEZVOUS_DO.get(id)
    // Directory reads are polled by every client/node; cache for 30s at the
    // edge so they do not each become a Durable Object request.
    if (request.method === 'GET' && url.pathname === '/api/servers' && typeof caches !== 'undefined') {
      const cache = (caches as unknown as { default: Cache }).default
      const hit = await cache.match(request)
      if (hit) return hit
      const res = await stub.fetch(request)
      const headers = new Headers(res.headers)
      headers.set('Cache-Control', 'public, max-age=30')
      const out = new Response(res.body, { status: res.status, headers })
      try { await cache.put(request, out.clone()) } catch { /* cache unavailable */ }
      return out
    }
    return stub.fetch(request)
  },
}

/*
 * SELF-CHECK (assert-style) — worker/ has no test runner (not an npm workspace,
 * no package.json / vitest config), so this block documents the contract the
 * relay must satisfy. It mirrors what a `vitest` spec would assert against a
 * single RendezvousDO instance with two accepted sockets A and B:
 *
 *   1. VALID frame -> B, not A:
 *        A.send(JSON.stringify({ type: 'SWARM_FRAME', swarm: { type: 'SWARM_CHUNK', id, index, total, mimeType, dataBase64 } }))
 *        assert B received the EXACT bytes A sent
 *        assert A received nothing (sender excluded — no echo storm)
 *
 *   2. NON-SWARM_FRAME dropped:
 *        A.send(JSON.stringify({ type: 'feed', ... }))        // bare server-like event, no `swarm`
 *        A.send(JSON.stringify({ type: 'SWARM_FRAME', swarm: 42 }))  // non-object swarm
 *        A.send('not json')                                    // unparseable
 *        assert B received nothing for any of the above
 *
 *   3. Oversize dropped:
 *        A.send('{"type":"SWARM_FRAME","swarm":"' + 'x'.repeat(MAX_RELAY_MESSAGE_BYTES + 1) + '"}'))
 *        assert B received nothing (raw length > 16 KiB)
 *
 *   4. Bounded socket set:
 *        open MAX_SWARM_SOCKETS + 1 sockets; assert the oldest was closed and
 *        sockets.size never exceeds MAX_SWARM_SOCKETS.
 *
 * Invariants: no frame is ever persisted to ctx.storage; `swarm` is forwarded
 * verbatim (the Worker never JSON-reencodes or decrypts it); CORS/health/
 * directory/mail behavior is unchanged; /api/mail/ws still answers 501.
 */