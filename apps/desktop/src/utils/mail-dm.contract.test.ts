// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { generateIdentity } from '@orbit/crypto'
import { seal1to1, open1to1, deliveryToken, type Envelope } from '@orbit/protocol'
import { DmStore, DmManager, type MailClientLike } from './mail-dm'
import { peerAddressToken } from './handleRotation'

/**
 * THE DM CONTRACT, in memory. Two managers, two stores, one fake mailbox hub.
 *
 * This is the test the browser specs keep re-proving slowly and flakily
 * (chat-two-peer rehearsed exactly these transitions through menus, scroll
 * and real timers). Here the pipe is deterministic: `settle()` drains every
 * box until quiescent, in both directions — "user in the US" is just the
 * other manager. If a transition breaks, the failing assertion names the
 * stage (sent / stored / acked / read / edited / reacted / tombstoned)
 * instead of a selector timeout five minutes later.
 *
 * The hub models the production contract: senders seal to the recipient's
 * token-addressed box; receivers drain and `handleOpened` stores + acks.
 * Restart = a fresh manager/store over the same localStorage.
 */

// Attachment wire conversion hashes bytes this device holds (pinned in the
// existing mail-dm tests); here only WHICH id travels matters.
vi.mock('./p2pSwarm', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./p2pSwarm')>()
  return {
    ...mod,
    getLocalObject: vi.fn(async () => new Blob(['x'])),
    sha256HexBlob: vi.fn(async () => 'f'.repeat(64)),
  }
})

const storage: Record<string, string> = {}
globalThis.localStorage = {
  getItem: (key) => storage[key] || null,
  setItem: (key, value) => { storage[key] = String(value) },
  removeItem: (key) => { delete storage[key] },
  clear: () => { for (const key of Object.keys(storage)) delete storage[key] },
  key: () => null,
  length: 0,
} as Storage

const alice = generateIdentity()
const bob = generateIdentity()

class Hub {
  boxes = new Map<string, Envelope[]>()
  down = false
  private seq = 0

  mailFor(identity: typeof alice): MailClientLike {
    return {
      send: async (body, kind, recipient, opts) => {
        if (this.down) throw new Error('mailbox down')
        const env = seal1to1(body, kind, identity, recipient, { ...opts, id: opts?.id ?? `env-${++this.seq}` })
        const box = this.boxes.get(env.to) ?? []
        box.push(env)
        this.boxes.set(env.to, box)
        return env
      },
    }
  }

  private tokenFor(identity: typeof alice): string {
    return peerAddressToken(
      { publicKeyHex: identity.publicKeyHex, encryptionPubHex: identity.encryptionPubHex },
      deliveryToken,
    )
  }

  drain(identity: typeof alice, mgr: DmManager): void {
    const box = this.boxes.get(this.tokenFor(identity)) ?? []
    this.boxes.set(this.tokenFor(identity), [])
    for (const env of box) mgr.handleOpened(open1to1(env, identity.encryptionPrivHex), env)
  }

  get pending(): number {
    let n = 0
    for (const box of this.boxes.values()) n += box.length
    return n
  }
}

function setup() {
  localStorage.clear()
  const hub = new Hub()
  const mk = (identity: typeof alice, peer: typeof bob) => {
    const store = new DmStore(identity)
    store.rememberPeer(peer.orbitId, { publicKeyHex: peer.publicKeyHex, encryptionPubHex: peer.encryptionPubHex })
    const mgr = new DmManager({ mail: hub.mailFor(identity), store, identity, onThreadChanged: () => {} })
    return { store, mgr }
  }
  const A = mk(alice, bob)
  const B = mk(bob, alice)
  const settle = async () => {
    for (let i = 0; i < 20 && hub.pending > 0; i++) {
      hub.drain(bob, B.mgr)
      hub.drain(alice, A.mgr)
      await new Promise((r) => setTimeout(r, 0))
    }
  }
  return { hub, A, B, settle }
}

describe('DM contract (two managers, in-memory mailbox)', () => {
  beforeEach(() => localStorage.clear())

  it('text crosses both ways: stored → acked (delivered) → read watermark', async () => {
    const { A, B, settle } = setup()

    const sent = await A.mgr.send(bob.orbitId, 'oi dos EUA', undefined, 'Alice')
    expect(sent.status).toBe('sent')
    await settle()

    // Received: bob's store holds HER copy, under Alice's sealed name.
    const landed = B.store.thread(alice.orbitId).find((m) => m.id === sent.id)
    expect(landed?.text).toBe('oi dos EUA')
    expect(landed?.own).toBe(false)
    expect(landed?.senderName).toBe('Alice')
    // Acked: alice's row flipped to delivered by bob's dm_ack, not by hope.
    expect(A.store.thread(bob.orbitId)[0].status).toBe('delivered')

    // Read: bob's watermark lands on alice's row.
    B.mgr.markRead(alice.orbitId, sent.ts)
    await settle()
    expect(A.store.thread(bob.orbitId)[0].readTs).toBeGreaterThanOrEqual(sent.ts)

    // And the reverse direction is the same contract, not a second path.
    const back = await B.mgr.send(alice.orbitId, 'recebi aqui', undefined, 'Bob')
    await settle()
    expect(A.store.thread(bob.orbitId).find((m) => m.id === back.id)?.text).toBe('recebi aqui')
    expect(B.store.thread(alice.orbitId).find((m) => m.id === back.id)?.status).toBe('delivered')
  })

  it('edit, react and delete-for-everyone propagate; tombstone survives a restart', async () => {
    const { A, B, settle } = setup()

    const sent = await A.mgr.send(bob.orbitId, 'versão um', undefined, 'Alice')
    await settle()

    // Edit is author-only and reaches bob's copy with its timestamp.
    expect(await A.mgr.edit(bob.orbitId, sent.id, 'versão dois')).toBe(true)
    await settle()
    const edited = B.store.thread(alice.orbitId).find((m) => m.id === sent.id)
    expect(edited?.text).toBe('versão dois')
    expect(edited?.editedTs).toBeGreaterThan(sent.ts)

    // Reaction aggregates per actor on alice's copy.
    expect(await B.mgr.react(alice.orbitId, sent.id, '🔥', true)).toBe(true)
    await settle()
    expect(A.store.thread(bob.orbitId).find((m) => m.id === sent.id)?.reactions).toEqual({ '🔥': [bob.orbitId] })

    // Delete-for-everyone tombstones BOTH copies.
    expect(await A.mgr.remove(bob.orbitId, sent.id)).toBe(true)
    await settle()
    for (const side of [A.store.thread(bob.orbitId), B.store.thread(alice.orbitId)]) {
      const row = side.find((m) => m.id === sent.id)
      expect(row?.deletedTs).toBeTruthy()
      expect(row?.text).toBe('')
    }

    // Restart: fresh store+manager over the same storage keeps the tombstone
    // (a replayed original cannot resurrect it — hasMessage still true).
    const aliceAgain = new DmStore(alice)
    expect(aliceAgain.thread(bob.orbitId).find((m) => m.id === sent.id)?.deletedTs).toBeTruthy()
    expect(aliceAgain.hasMessage(bob.orbitId, sent.id)).toBe(true)
  })

  it('an attachment travels as its content address, never the sender-local id', async () => {
    const { A, B, settle } = setup()

    await A.mgr.send(bob.orbitId, '', 'local-object-1')
    await settle()

    const landed = B.store.thread(alice.orbitId)[0]
    expect(landed?.attachmentId).toBe('f'.repeat(64))
  })

  it('mailbox down → failed row (honest), mailbox back → resend delivers once', async () => {
    const { hub, A, B, settle } = setup()

    hub.down = true
    const sent = await A.mgr.send(bob.orbitId, 'segura aí')
    expect(sent.status).toBe('failed')
    await settle()
    expect(B.store.thread(alice.orbitId)).toHaveLength(0)

    hub.down = false
    await A.mgr.resendFailed(bob.orbitId)
    await settle()
    expect(B.store.thread(alice.orbitId).filter((m) => m.id === sent.id)).toHaveLength(1)
    expect(A.store.thread(bob.orbitId)[0].status).toBe('delivered')
  })
})
