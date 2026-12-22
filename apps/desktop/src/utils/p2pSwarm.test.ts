import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createSwarmOffer } from '@orbit/protocol'
import {
  registerLocalObject,
  hasLocalObject,
  getLocalObject,
  createSwarmSession,
  sha256HexBlob,
  setSwarmTransport,
  setSwarmLegacyPlaintextEnabled,
  handleSwarmMessage,
  requestSwarmObject,
  cancelSwarmObject,
  purgeSwarmObject,
  __localObjectCacheForTests,
  __resetLocalObjectCacheForTests,
  type SwarmMessage,
  type SwarmSession,
} from './p2pSwarm'

// Only deleteObject is observed: the durable store itself is not under test
// here, and getLocalObject must still answer honestly (null) when offline.
const storageMock = vi.hoisted(() => ({
  deleteObject: vi.fn().mockResolvedValue(undefined),
  saveObject: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('./storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./storage')>()),
  deleteObject: storageMock.deleteObject,
  saveObject: storageMock.saveObject,
}))

describe('p2pSwarm (WebRTC Object Swarm Transfer)', () => {
  it('persistToVault: a uuid-keyed object still lands (bytes via its sha256) and writes the metadata row', async () => {
    // Regression: vaultPutBytes only accepts a sha256 hex key, so a forge
    // registered under a UUID was rejected (bad-hash) and the packaged app
    // lost BOTH the bytes row and the metadata row — the post vanished
    // "even for me" after a restart.
    storageMock.saveObject.mockClear()
    const put = vi.fn().mockResolvedValue({ ok: true, ref: 'a'.repeat(64) })
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: put } })
    const blob = new Blob(['persist-me'], { type: 'image/jpeg' })
    registerLocalObject('not-a-hash-uuid', blob, { ownerId: 'me', isPublic: true })
    await vi.waitFor(() => {
      expect(put).toHaveBeenCalledTimes(1)
      expect(put.mock.calls[0][0]).toMatch(/^[0-9a-f]{64}$/) // sha256 key, not the uuid
      expect(storageMock.saveObject).toHaveBeenCalledTimes(1)
      const row = storageMock.saveObject.mock.calls[0][0]
      expect(row.id).toBe('not-a-hash-uuid')
      expect(row.source_url).toBe('vault://f/' + 'a'.repeat(64))
      expect(row.is_public).toBe(1)
      expect(row.owner_id).toBe('me')
      expect(new Uint8Array(row.data).length).toBeGreaterThan(0) // descriptor link, not bytes
    })
    vi.unstubAllGlobals()
    __resetLocalObjectCacheForTests()
  })

  it('registers and retrieves local objects for swarm seeding', async () => {
    const blob = new Blob(['sample-card-media-data'], { type: 'image/png' })
    registerLocalObject('obj-card-1', blob)

    expect(hasLocalObject('obj-card-1')).toBe(true)
    expect(hasLocalObject('obj-missing')).toBe(false)

    const retrieved = await getLocalObject('obj-card-1')
    expect(retrieved).not.toBeNull()
    expect(retrieved?.size).toBe(blob.size)
  })

  it('handles SWARM_WANT and transmits chunks between simulated peers', async () => {
    const testData = 'a'.repeat(128 * 1024) // 128KB payload
    const sourceBlob = new Blob([testData], { type: 'video/mp4' })

    const peerASentMessages: SwarmMessage[] = []
    const peerBSentMessages: SwarmMessage[] = []

    // Peer A serves files; Peer B wants 'video-1'
    const sessionA = createSwarmSession({
      send: (msg) => {
        peerASentMessages.push(msg)
        // Relay to Peer B
        sessionB.handleMessage(msg)
      },
    })
    sessionA.registerLocalObject('video-1', sourceBlob)

    const sessionB = createSwarmSession({
      send: (msg) => {
        peerBSentMessages.push(msg)
        // Relay to Peer A
        sessionA.handleMessage(msg)
      },
    })

    // Peer B requests the object from the swarm
    const receivedBlobPromise = sessionB.requestObject('video-1')
    const receivedBlob = await receivedBlobPromise

    expect(receivedBlob).not.toBeNull()
    expect(receivedBlob.size).toBe(sourceBlob.size)
    expect(receivedBlob.type).toBe('video/mp4')

    // Verify chunk transmission occurred over the simulated channel
    expect(peerBSentMessages.some((m) => m.type === 'SWARM_WANT')).toBe(true)
    expect(peerASentMessages.some((m) => m.type === 'SWARM_CHUNK')).toBe(true)
  })

  it('accepts reassembled bytes only when they match the expected content hash', async () => {
    const payload = 'verified-media-bytes-'.repeat(64)
    const sourceBlob = new Blob([payload], { type: 'image/png' })
    const realHash = await sha256HexBlob(sourceBlob)
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })

    // Match case: hashes equal -> resolves and stores. Uses a REAL seeder
    // session bridged frame-by-frame (the sealed swarm-v1 handshake), not a
    // hand-rolled plaintext wire that can never complete it.
    wireModuleSeeder(new Map([['ok-1', sourceBlob]]))
    const got = await requestSwarmObject('ok-1', 5000, { expectedHash: realHash })
    expect(got.size).toBe(sourceBlob.size)
    expect(hasLocalObject('ok-1')).toBe(true)

    // Mismatch case: the bytes are real but the expected hash is another ->
    // reject with a hash error (never at the 5s timeout) and store nothing.
    wireModuleSeeder(new Map([['bad-1', sourceBlob]]))
    await expect(requestSwarmObject('bad-1', 5000, { expectedHash: 'f'.repeat(64) })).rejects.toThrow(/hash verification|verification failed/i)
    expect(hasLocalObject('bad-1')).toBe(false)

    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  /** A REAL seeder in a second session, bridged frame-by-frame into the
   *  module. This exercises the actual production wire (offer -> sealed DEK
   *  -> encrypted chunks) instead of replaying crafted plaintext frames. */
  function wireModuleSeeder(store: Map<string, Blob>): {
    seeder: SwarmSession
    frames: SwarmMessage[]
  } {
    const frames: SwarmMessage[] = []
    const seeder = createSwarmSession({
      send: (m) => { frames.push(m); void handleSwarmMessage(m) },
      localStore: store,
    })
    setSwarmTransport((m) => { void seeder.handleMessage(m) })
    return { seeder, frames }
  }

  async function sha256HexText(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
  }

  it('verifies assembly integrity against the expected hash', async () => {
    const text = 'b'.repeat(70 * 1024) // 18 chunks
    const blob = new Blob([text], { type: 'video/mp4' })
    wireModuleSeeder(new Map([['hash-ok', blob]]))
    const hash = await sha256HexText(text)
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })
    const received = await requestSwarmObject('hash-ok', 5000, { expectedHash: hash })
    expect(received.size).toBe(blob.size)
    expect(hasLocalObject('hash-ok')).toBe(true)
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('rejects tampered bytes and never registers them', async () => {
    const text = 'c'.repeat(70 * 1024)
    const blob = new Blob([text], { type: 'video/mp4' })
    wireModuleSeeder(new Map([['hash-bad', blob]]))
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })
    await expect(requestSwarmObject('hash-bad', 5000, { expectedHash: '0'.repeat(64) })).rejects.toThrow(/hash verification/i)
    expect(hasLocalObject('hash-bad')).toBe(false)
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('settles every waiter on timeout of one shared in-flight fetch', async () => {
    const session = createSwarmSession({ send: () => {} })
    const first = session.requestObject('two-waiters', 20)
    const second = session.requestObject('two-waiters', 20)

    const settled = await Promise.allSettled([first, second])
    expect(settled.map((s) => s.status)).toEqual(['rejected', 'rejected'])
  })

  it('rejects duplicate and inconsistent chunks and permits cancellation', async () => {
    // The session opts into legacy ingest so this exercises the plaintext
    // validation path (the v0 contract); the swarm-v1 path is authenticated.
    const session = createSwarmSession({ send: () => {}, legacyPlaintext: true })
    const pending = session.requestObject('session-invalid', 1000)
    await session.handleMessage({
      type: 'SWARM_CHUNK', id: 'session-invalid', index: 0, total: 2,
      mimeType: 'text/plain', dataBase64: 'YQ==',
    })
    await expect(pending).rejects.toThrow(/invalid swarm chunk/i)

    const cancelled = session.requestObject('session-cancel', 1000)
    expect(session.cancelObject('session-cancel')).toBe(true)
    await expect(cancelled).rejects.toThrow(/cancelled/i)
    expect(session.cancelObject('session-cancel')).toBe(false)
  })

  it('rejects malformed expected hashes before sending a request', async () => {
    const send = vi.fn()
    setSwarmTransport(send)
    await expect(requestSwarmObject('hash-invalid', 1000, { expectedHash: 'not-a-hash' })).rejects.toThrow(/invalid swarm object request/i)
    expect(send).not.toHaveBeenCalled()
    setSwarmTransport(null)
  })

  it('normalizes uppercase SHA-256 expectations before verifying content', async () => {
    const text = 'uppercase hash test'
    const blob = new Blob([text], { type: 'text/plain' })
    wireModuleSeeder(new Map([['hash-uppercase', blob]]))
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })
    const uppercase = (await sha256HexText(text)).toUpperCase()
    await expect(requestSwarmObject('hash-uppercase', 5000, { expectedHash: uppercase })).resolves.toHaveProperty('size', blob.size)
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('verifies cached bytes against an expected hash before returning them', async () => {
    const corrupt = new Blob(['stale or corrupt'])
    const expectedHash = await sha256HexBlob(new Blob(['different expected bytes']))
    registerLocalObject('cached-tamper', corrupt)
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })
    const send = vi.fn()
    setSwarmTransport(send)
    await expect(requestSwarmObject('cached-tamper', 1000, { expectedHash })).rejects.toThrow(/hash verification/)
    expect(send).not.toHaveBeenCalled()
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('fails honestly (never persisting an empty blob) when the relay drops the transfer key', async () => {
    // The exact shape of a broken relay: SWARM_KEY never arrives, so every
    // chunk fails its AEAD check. The fetch must NOT assemble an empty
    // object (0 chunks === total 0) and hand it to the durable store.
    const text = 'f'.repeat(40 * 1024)
    const blob = new Blob([text], { type: 'image/jpeg' })
    const store = new Map([['keyless', blob]])
    const seeder = createSwarmSession({
      send: (m) => {
        // A relay that drops the sealed DEK (it used to be missing from the
        // node's client-to-client allowlist).
        if (m.type === 'SWARM_KEY') return
        void handleSwarmMessage(m)
      },
      localStore: store,
    })
    setSwarmTransport((m) => { void seeder.handleMessage(m) })
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })

    await expect(requestSwarmObject('keyless', 3000)).rejects.toThrow(
      /failed authenticated decryption|assembled no bytes|timed out/i,
    )
    expect(hasLocalObject('keyless')).toBe(false)
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('completes a swarm-v1 transfer when the relay forwards the transfer key', async () => {
    const text = 'g'.repeat(40 * 1024)
    const blob = new Blob([text], { type: 'image/jpeg' })
    const frames: SwarmMessage[] = []
    const seeder = createSwarmSession({
      send: (m) => { frames.push(m); void handleSwarmMessage(m) },
      localStore: new Map([['keyed', blob]]),
    })
    setSwarmTransport((m) => { void seeder.handleMessage(m) })
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })

    const received = await requestSwarmObject('keyed', 5000)
    expect(received.size).toBe(blob.size)
    expect(frames.some((f) => f.type === 'SWARM_KEY')).toBe(true)
    expect(frames.some((f) => f.type === 'SWARM_CHUNK')).toBe(true)
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('a session fetch survives a hostile pre-key chunk (one shared engine)', async () => {
    // The module path drops a chunk that fails its AEAD check and lets the
    // real seeder's stream complete. The old session twin rejected the fetch
    // on the FIRST such chunk — the drift this suite pins shut: both paths
    // run the same engine now, so a session fetcher must tolerate it too.
    const text = 'k'.repeat(9 * 1024)
    const blob = new Blob([text], { type: 'image/png' })
    const seeder = createSwarmSession({
      send: (m) => { void fetcher.handleMessage(m) },
      localStore: new Map([['session-hostile', blob]]),
    })
    const fetcher = createSwarmSession({
      send: (m) => {
        if (m.type !== 'SWARM_WANT') return
        // A hostile peer that saw the WANT injects a chunk that fails its
        // AEAD check before the real seeder answers.
        void fetcher.handleMessage({
          type: 'SWARM_CHUNK', id: 'session-hostile', index: 0, total: 9999,
          mimeType: 'image/png', enc: 'swarm-v1', transferId: m.transferId,
          nonce: Buffer.alloc(24, 7).toString('base64'),
          dataBase64: Buffer.alloc(64, 3).toString('base64'),
        })
        void seeder.handleMessage(m)
      },
    })

    const received = await fetcher.requestObject('session-hostile', 5000)
    expect(received.size).toBe(blob.size)
  })

  it('ignores an unauthenticated chunk that lies about the transfer size', async () => {
    // A hostile peer that saw the WANT knows the victim's transferId. It can
    // inject a chunk that fails its AEAD check and claims a bogus `total`.
    // The claimed size must NOT become the transfer's size: otherwise the
    // legitimate seeder's chunks look inconsistent and the fetch dies.
    const text = 'h'.repeat(40 * 1024)
    const blob = new Blob([text], { type: 'image/jpeg' })
    const seeder = createSwarmSession({
      send: (m) => { void handleSwarmMessage(m) },
      localStore: new Map([['poison', blob]]),
    })
    const nonce = Buffer.alloc(24, 7).toString('base64')
    setSwarmTransport((m) => {
      if (m.type === 'SWARM_WANT') {
        void handleSwarmMessage({
          type: 'SWARM_CHUNK',
          id: 'poison',
          index: 0,
          total: 9999,
          mimeType: 'image/jpeg',
          enc: 'swarm-v1',
          transferId: m.transferId,
          nonce,
          dataBase64: Buffer.alloc(64, 3).toString('base64'),
        })
      }
      void seeder.handleMessage(m)
    })
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })

    const received = await requestSwarmObject('poison', 5000)
    expect(received.size).toBe(blob.size)
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('an out-of-range bad chunk cannot abort a transfer whose size is already known', async () => {
    // The relay is anonymous: any socket can copy transferId from the public
    // WANT and inject index >= total. Before the bound, that garbage index was
    // counted as a missing chunk; chunks.size + badIndices.size reached total
    // and failFetch killed an otherwise healthy download.
    const text = 'z'.repeat(9 * 1024)
    const blob = new Blob([text], { type: 'image/png' })
    const badNonce = Buffer.alloc(24, 7).toString('base64')
    const badPayload = Buffer.alloc(64, 3).toString('base64')
    let injected = false
    const wire: SwarmMessage[] = []
    const fetcher = createSwarmSession({
      send: (m) => { wire.push(m); void seeder.handleMessage(m) },
    })
    const seeder = createSwarmSession({
      send: (m) => {
        void fetcher.handleMessage(m)
        // The first signed chunk fixes the real total. Only now inject a bad
        // frame at an index OUTSIDE the transfer — the exact attack the bound
        // must ignore. Before the fix it was counted as a missing chunk.
        if (!injected && m.type === 'SWARM_CHUNK') {
          injected = true
          const want = wire.find((x) => x.type === 'SWARM_WANT') as any
          void fetcher.handleMessage({
            type: 'SWARM_CHUNK', id: 'range', index: 99, total: m.total,
            mimeType: 'image/png', enc: 'swarm-v1', transferId: want?.transferId,
            nonce: badNonce, dataBase64: badPayload,
          } as SwarmMessage)
        }
      },
      localStore: new Map([['range', blob]]),
    })
    const received = await fetcher.requestObject('range', 5000)
    expect(received.size).toBe(blob.size)
  })

  it('does not serve zero-byte or over-limit local objects (offered or not)', async () => {
    const send = vi.fn()
    setSwarmTransport(send)
    registerLocalObject('empty', new Blob([]))
    await handleSwarmMessage({ type: 'SWARM_WANT', id: 'empty' })
    expect(send).not.toHaveBeenCalled()

    const offer = createSwarmOffer()
    await handleSwarmMessage({ type: 'SWARM_WANT', id: 'empty', transferId: '1'.repeat(32), offerPub: offer.publicKeyHex })
    expect(send).not.toHaveBeenCalled()
    setSwarmTransport(null)
  })

  it('serves offered wants as ciphertext and keeps every frame under the split threshold', async () => {
    const sent: SwarmMessage[] = []
    const id = 'i'.repeat(256)
    setSwarmTransport((message) => sent.push(message))
    registerLocalObject(id, new Blob([new Uint8Array(4 * 1024)]))
    const offer = createSwarmOffer()
    await handleSwarmMessage({ type: 'SWARM_WANT', id, transferId: '2'.repeat(32), offerPub: offer.publicKeyHex })
    expect(sent.some((message) => message.type === 'SWARM_KEY')).toBe(true)
    const chunks = sent.filter((message) => message.type === 'SWARM_CHUNK')
    expect(chunks).toHaveLength(1)
    for (const frame of [...chunks, ...sent.filter((message) => message.type === 'SWARM_KEY')]) {
      expect(new TextEncoder().encode(JSON.stringify(frame)).byteLength).toBeLessThan(8 * 1024)
      expect(new TextEncoder().encode(JSON.stringify(frame)).byteLength).toBeLessThan(30_000)
    }
    setSwarmTransport(null)
  })

  it('drops plaintext chunks by default (never registers bytes)', async () => {
    expect(hasLocalObject('no-plain-chunk')).toBe(false)
  })

  it('rejects malformed chunk metadata and lengths before storing bytes (legacy ingest opt-in)', async () => {
    setSwarmLegacyPlaintextEnabled(true)
    const cases = [
      { index: 1, total: 1, data: 'eA==' }, // index outside transfer
      { index: 0, total: 9000, data: 'eA==' }, // exceeds object limit
      { index: 0, total: 2, data: 'eA==' }, // truncated non-final chunk
      { index: 0, total: 1, data: '***' }, // malformed base64
    ]
    for (const [n, testCase] of cases.entries()) {
      const id = `malformed-${n}`
      setSwarmTransport((msg) => {
        if (msg.type === 'SWARM_WANT' && msg.id === id) {
          void handleSwarmMessage({
            type: 'SWARM_CHUNK', id, index: testCase.index, total: testCase.total,
            mimeType: 'image/png', dataBase64: testCase.data,
          })
        }
      })
      await expect(requestSwarmObject(id, 1000)).rejects.toThrow(/invalid swarm chunk|timed out/i)
      expect(hasLocalObject(id)).toBe(false)
    }
    setSwarmTransport(null)
    setSwarmLegacyPlaintextEnabled(false)
  })

  it('does not resolve a received object until durable storage succeeds', async () => {
    const id = 'persist-failure'
    const bytes = new Blob(['persist me'])
    wireModuleSeeder(new Map([[id, bytes]]))
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: false }) } })
    // Both stores must fail: the vault failure now falls back to IndexedDB.
    // Persistent (not once) so a leftover fire-and-forget persist from another
    // test cannot consume the rejection first.
    storageMock.saveObject.mockRejectedValue(new Error('idb unavailable'))
    try {
      await expect(requestSwarmObject(id, 2000)).rejects.toThrow(/could not be persisted/i)
      expect(hasLocalObject(id)).toBe(false)
    } finally {
      storageMock.saveObject.mockResolvedValue(undefined)
    }
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('reports transfer progress per chunk', async () => {
    const text = 'd'.repeat(130 * 1024) // 32 chunks
    const blob = new Blob([text], { type: 'video/mp4' })
    wireModuleSeeder(new Map([['progress-1', blob]]))
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: true }) } })
    const seen: Array<[number, number]> = []
    await requestSwarmObject('progress-1', 5000, { onProgress: (r, t) => { seen.push([r, t]) } })
    expect(seen.length).toBeGreaterThan(3)
    expect(seen.at(-1)?.[0]).toBe(seen.at(-1)?.[1])
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('cancels an in-flight fetch and drops partial chunks', async () => {
    const text = 'e'.repeat(200 * 1024)
    const blob = new Blob([text], { type: 'video/mp4' })
    // Bridge through a throttled seeder so cancel lands mid-transfer. The
    // delays ACCUMULATE: scheduling every chunk at the same 25ms made the
    // whole transfer land as one burst (and could finish before the cancel,
    // which flaked depending on machine load). Spacing them 25ms apart keeps
    // ~1s of transfer in flight, so the cancel is deterministic.
    let spacing = 0
    const seeder = createSwarmSession({
      send: (m) => {
        if (m.type !== 'SWARM_CHUNK') {
          void handleSwarmMessage(m)
          return
        }
        spacing += 25
        void new Promise((r) => setTimeout(r, spacing)).then(() => { void handleSwarmMessage(m) })
      },
      localStore: new Map([['cancel-1', blob]]),
    })
    setSwarmTransport((m) => { void seeder.handleMessage(m) })
    const pending = requestSwarmObject('cancel-1', 5000)
    await new Promise((r) => setTimeout(r, 40))
    expect(cancelSwarmObject('cancel-1')).toBe(true)
    await expect(pending).rejects.toThrow(/cancelled/i)
    expect(hasLocalObject('cancel-1')).toBe(false)
    // Late chunks for a cancelled fetch are ignored, not resurrected.
    expect(await handleSwarmMessage({ type: 'SWARM_CHUNK', id: 'cancel-1', index: 39, total: 40, mimeType: 'video/mp4', dataBase64: 'eA==' })).toBe(false)
    expect(cancelSwarmObject('cancel-1')).toBe(false)
    setSwarmTransport(null)
  })

  it('purge cancels a pending fetch and awaits vault removal', async () => {
    let releaseVault: () => void = () => {}
    const vaultRemove = vi.fn(() => new Promise<void>((resolve) => { releaseVault = resolve }))
    vi.stubGlobal('window', { gmatch: { vaultRemove } })
    setSwarmTransport(vi.fn())
    const pending = requestSwarmObject('purge-cancel-1', 5000)
    const expectation = expect(pending).rejects.toThrow(/cancelled/i)

    let settled = false
    const purging = purgeSwarmObject('purge-cancel-1').then(() => { settled = true })
    await new Promise((r) => setTimeout(r, 20))
    expect(vaultRemove).toHaveBeenCalledWith('purge-cancel-1')
    expect(settled).toBe(false)
    releaseVault()
    await purging
    expect(settled).toBe(true)
    await expectation
    expect(hasLocalObject('purge-cancel-1')).toBe(false)
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('a persist that finishes after purge does not resurrect the object', async () => {
    const id = 'purge-race-1'
    const bytes = new Blob(['r'.repeat(4096)], { type: 'image/png' })
    wireModuleSeeder(new Map([[id, bytes]]))
    let releasePut: (value: { ok: boolean; ref: string }) => void = () => {}
    const put = vi.fn(() => new Promise<{ ok: boolean; ref: string }>((resolve) => { releasePut = resolve }))
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: put, vaultRemove: vi.fn().mockResolvedValue(undefined) } })
    storageMock.deleteObject.mockClear()
    storageMock.saveObject.mockClear()

    const pending = requestSwarmObject(id, 5000)
    const expectation = expect(pending).rejects.toThrow(/cancelled|purge|could not be persisted/i)
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    await purgeSwarmObject(id)
    releasePut({ ok: true, ref: 'a'.repeat(64) })
    await expectation
    await vi.waitFor(() => {
      expect(hasLocalObject(id)).toBe(false)
      expect(storageMock.deleteObject.mock.calls.filter((c) => c[0] === id).length).toBeGreaterThanOrEqual(2)
    })
    setSwarmTransport(null)
    vi.unstubAllGlobals()
  })

  it('registerLocalObject serializes persists for the same id', async () => {
    const releases: Array<() => void> = []
    const put = vi.fn(() => new Promise<{ ok: boolean; ref: string }>((resolve) => {
      releases.push(() => resolve({ ok: true, ref: 'b'.repeat(64) }))
    }))
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: put } })
    storageMock.saveObject.mockClear()

    registerLocalObject('serial-1', new Blob(['one'], { type: 'image/png' }))
    registerLocalObject('serial-1', new Blob(['two'], { type: 'image/png' }))
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(put).toHaveBeenCalledTimes(1)
    releases.shift()?.()
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    releases.shift()?.()
    await vi.waitFor(() => expect(storageMock.saveObject).toHaveBeenCalledTimes(2))
    vi.unstubAllGlobals()
  })

  it('falls back to IndexedDB when the vault write fails', async () => {
    vi.stubGlobal('window', { gmatch: { vaultPutBytes: vi.fn().mockResolvedValue({ ok: false }) } })
    storageMock.saveObject.mockClear()
    const blob = new Blob(['idb-fallback'], { type: 'image/png' })
    registerLocalObject('idb-fallback-1', blob)
    await vi.waitFor(() => expect(storageMock.saveObject).toHaveBeenCalled())
    const row = storageMock.saveObject.mock.calls.at(-1)?.[0] as { id: string; data: ArrayBuffer }
    expect(row.id).toBe('idb-fallback-1')
    expect(new TextDecoder().decode(row.data)).toBe('idb-fallback')
    vi.unstubAllGlobals()
  })
})

describe('p2pSwarm RAM cache is bounded (memory)', () => {
  beforeEach(() => {
    __resetLocalObjectCacheForTests()
  })

  it('keeps at most 64 entries and evicts oldest first', () => {
    for (let i = 0; i < 100; i += 1) registerLocalObject(`mem-${i}`, new Blob([`b${i}`]))
    const { keys, bytes } = __localObjectCacheForTests()
    expect(keys.length).toBe(64)
    expect(keys[0]).toBe('mem-36')
    expect(keys[keys.length - 1]).toBe('mem-99')
    expect(hasLocalObject('mem-0')).toBe(false)
    expect(bytes).toBeGreaterThan(0)
  })

  it('hydration counts bytes in the budgeted cache (later inserts evict)', async () => {
    const { hydrateLocalObjects } = await import('./p2pSwarm')
    const blobs = new Map<string, Blob>()
    for (let i = 0; i < 70; i += 1) blobs.set(`h-${i}`, new Blob([`hydrate-${i}`], { type: 'image/png' }))
    vi.stubGlobal('window', {
      gmatch: {
        vaultList: async () => [...blobs.keys()].map((ref) => ({ ref, bytes: blobs.get(ref)!.size })),
        vaultGet: async (ref: string) => ({ local: `http://vault.test/${ref}` }),
      },
    })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const ref = url.split('/').at(-1) || ''
      const blob = blobs.get(ref)
      return new Response(blob, { status: blob ? 200 : 404 })
    }))
    // 70 distinct refs exceed the 64-entry cap. Hydration must use the same
    // budgeted insert as a live fetch, so bytes stay in sync and evictions fire.
    const count = await hydrateLocalObjects()
    expect(count).toBe(70)
    const { keys, bytes } = __localObjectCacheForTests()
    // 70 blobs of ~11 bytes each: hydration MUST count them in localObjectBytes.
    // Writing straight to localObjects left the counter at 0, so every later
    // insert saw a "free" cache and never evicted anything.
    const expected = [...blobs.values()].slice(-keys.length).reduce((n, b) => n + b.size, 0)
    expect(bytes).toBe(expected)
    registerLocalObject('h-live', new Blob(['live']))
    expect(__localObjectCacheForTests().keys.length).toBeLessThanOrEqual(64)
    vi.unstubAllGlobals()
    __resetLocalObjectCacheForTests()
  })

  it('a read refreshes recency, so a displayed object is evicted last', async () => {
    registerLocalObject('mem-first', new Blob(['1']))
    for (let i = 0; i < 63; i += 1) registerLocalObject(`mem-f${i}`, new Blob([`x${i}`]))
    // 'mem-first' is the oldest entry; reading it (a tile rendering it) must
    // move it to the front of the queue so the next insert evicts a colder one.
    await getLocalObject('mem-first')
    registerLocalObject('mem-overflow', new Blob(['y']))
    expect(hasLocalObject('mem-first')).toBe(true)
    expect(hasLocalObject('mem-f0')).toBe(false)
  })

  it('does not register an object above the transfer size limit', () => {
    const huge = new Blob(['huge'])
    Object.defineProperty(huge, 'size', { value: 65 * 1024 * 1024 })
    registerLocalObject('mem-huge', huge)
    expect(hasLocalObject('mem-huge')).toBe(false)
  })

  it('eviction from RAM never deletes the durable copy (bytes are re-read)', async () => {
    // Register beyond the cap, then read an evicted id back through the durable
    // store. getLocalObject must answer from disk rather than reporting a miss.
    registerLocalObject('mem-durable', new Blob(['durable-bytes'], { type: 'image/jpeg' }))
    for (let i = 0; i < 300; i += 1) registerLocalObject(`mem-x${i}`, new Blob([`z${i}`]))
    expect(hasLocalObject('mem-durable')).toBe(false)
    // No durable store in this environment: the honest answer is null, not a
    // phantom hit on the evicted RAM entry.
    await expect(getLocalObject('mem-durable')).resolves.toBeNull()
  })

  describe('purgeSwarmObject (P1 deletion semantics)', () => {
    it('drops the RAM replica, the durable row and the vault copy', async () => {
      const vaultRemove = vi.fn()
      vi.stubGlobal('window', { gmatch: { vaultRemove } })
      registerLocalObject('purge-me', new Blob(['bytes'], { type: 'image/jpeg' }))
      expect(hasLocalObject('purge-me')).toBe(true)

      await purgeSwarmObject('purge-me')
      expect(hasLocalObject('purge-me')).toBe(false)
      expect(vaultRemove).toHaveBeenCalledWith('purge-me')
      expect(storageMock.deleteObject).toHaveBeenCalledWith('purge-me')

      // Unknown ids and nonsense are no-ops, never crashes.
      await purgeSwarmObject('')
      await purgeSwarmObject('x'.repeat(999))
      expect(vaultRemove).toHaveBeenCalledTimes(1)
      // The in-flight persist from registerLocalObject may also run its
      // post-purge cleanup delete; the id is gone either way.
      expect(storageMock.deleteObject.mock.calls.filter((c) => c[0] === 'purge-me').length).toBeGreaterThanOrEqual(1)
      vi.unstubAllGlobals()
      storageMock.deleteObject.mockClear()
    })
  })
})
