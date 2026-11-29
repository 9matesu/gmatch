// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateIdentity } from '@orbit/crypto'
import { seal1to1, open1to1, deliveryToken } from '@orbit/protocol'
import {
  DmManager,
  DmStore,
  decodeBody,
  encodeFeedingBody,
  type FeedingDmBody,
} from './mail-dm'
import { FEEDING_LIMITS } from '../game/feedingChallenge'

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
const hash = 'a'.repeat(64)
const shortHash = 'b'.repeat(40)
const epoch = 'c'.repeat(32)

function base<K extends FeedingDmBody['k']>(kind: K) {
  return { k: kind, id: 'msg-1', m: 'match-1', t: 'tr-1', r: 1 as number, e: epoch }
}

function fakeMail() {
  const sent: Array<{ body: string; recipient: { publicKeyHex: string; encryptionPubHex: string } }> = []
  return {
    sent,
    send: vi.fn(async (body: string, _kind: string, recipient: { publicKeyHex: string; encryptionPubHex: string }) => {
      sent.push({ body, recipient })
      return { v: 2 as const, kind: 'mail' as const, to: deliveryToken(recipient.publicKeyHex), id: `env-${sent.length}`, sealed: 'x', fromEph: alice.encryptionPubHex }
    }),
  }
}

function managerFor(identity: typeof alice, onFeeding?: (peerId: string, body: FeedingDmBody) => void) {
  localStorage.clear()
  const store = new DmStore(identity)
  const mail = fakeMail()
  const changed = vi.fn()
  const mgr = new DmManager({
    mail: mail as any, store, identity, onThreadChanged: changed, onFeeding,
  })
  return { mgr, mail, store, changed }
}

describe('feeding challenge sealed wire', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips all six kinds with bounded fields and the epoch', () => {
    const bodies: FeedingDmBody[] = [
      { ...base('fc_invite'), q: 'what is this?' },
      { ...base('fc_accept') },
      { ...base('fc_crop'), c: hash, f: shortHash },
      { ...base('fc_answer'), a: 'a guess' },
      { ...base('fc_verdict'), v: 'right' },
      { ...base('fc_advance') },
    ]
    for (const body of bodies) expect(decodeBody(encodeFeedingBody(body))).toEqual(body)
  })

  it('never carries the host hidden answer on the invite', () => {
    const wire = encodeFeedingBody({ ...base('fc_invite'), q: 'name the picture' })
    expect(wire).not.toContain('host-only-secret')
    expect(decodeBody(wire)).not.toHaveProperty('a')
  })

  it('rejects malformed bodies instead of half-applying them', () => {
    const bad: unknown[] = [
      { ...base('fc_invite'), q: '' },
      { ...base('fc_invite'), q: 'q'.repeat(FEEDING_LIMITS.question + 1) },
      { ...base('fc_invite'), q: 'ok', t: 't'.repeat(FEEDING_LIMITS.transitionId + 1) },
      { ...base('fc_invite'), q: 'ok', r: 0 },
      { ...base('fc_invite'), q: 'ok', r: 4 },
      { ...base('fc_invite'), q: 'ok', r: Number.NaN },
      { ...base('fc_invite'), q: 'ok', r: 1.5 },
      { ...base('fc_crop'), c: 'xyz', f: hash },
      { ...base('fc_crop'), c: 'a'.repeat(39), f: hash },
      { ...base('fc_crop'), c: hash, f: 'a'.repeat(65) },
      { ...base('fc_answer'), a: '' },
      { ...base('fc_answer'), a: 'x'.repeat(FEEDING_LIMITS.answer + 1) },
      { ...base('fc_verdict'), v: 'maybe' },
      { ...base('fc_accept'), id: 'bad id with spaces' },
      { ...base('fc_accept'), m: 'x'.repeat(FEEDING_LIMITS.id + 1) },
      { t: 'fc_invite', id: 'm', q: 'older client must not see this' }, // no `k`: unknown old kind
      { k: 'fc_future', id: 'm', m: 'x', t: 't', r: 1 },
    ]
    for (const body of bad) expect(decodeBody(JSON.stringify(body))).toBeNull()
  })

  it('handleOpened routes a feeding body to the hook, not to a chat row or room', () => {
    const onFeeding = vi.fn()
    const { mgr, store, mail } = managerFor(bob, onFeeding)
    const wire = encodeFeedingBody({ ...base('fc_invite'), q: 'who?' })
    const env = seal1to1(wire, 'mail', alice, bob)
    const handled = mgr.handleOpened(open1to1(env, bob.encryptionPrivHex), env)

    expect(handled).toBe(true)
    expect(onFeeding).toHaveBeenCalledTimes(1)
    expect(onFeeding.mock.calls[0][0]).toBe(alice.orbitId)
    expect(onFeeding.mock.calls[0][1]).toMatchObject({ k: 'fc_invite', q: 'who?' })
    expect(Object.keys(store.threads())).toHaveLength(0)
    // No fabricated ack: this is a game transition, not a delivered message.
    expect(mail.sent).toHaveLength(0)
  })

  it('sendFeedingBody reuses the ordinary sealed DM transport', async () => {
    const { mgr, mail, store } = managerFor(alice)
    store.rememberPeer(bob.orbitId, { publicKeyHex: bob.publicKeyHex, encryptionPubHex: bob.encryptionPubHex })
    const wire = encodeFeedingBody({ ...base('fc_crop'), c: hash, f: shortHash })
    await mgr.sendFeedingBody(bob.orbitId, wire)

    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0].recipient.publicKeyHex).toBe(bob.publicKeyHex)
    expect(decodeBody(mail.sent[0].body)).toEqual({ ...base('fc_crop'), c: hash, f: shortHash })
  })

  it('a malformed feeding body falls through so room/signal routing can proceed', () => {
    const onFeeding = vi.fn()
    const { mgr } = managerFor(bob, onFeeding)
    const env = { v: 2 as const, kind: 'mail' as const, to: 'x', id: 'e1', sealed: 's', fromEph: alice.encryptionPubHex }
    const opened = {
      kind: 'mail', id: 'e1', to: 'x',
      body: JSON.stringify({ k: 'fc_answer', id: 'm', m: 'x', t: 't', r: 2, a: '' }),
      senderPubHex: alice.publicKeyHex, senderOrbitId: alice.orbitId,
    }
    expect(mgr.handleOpened(opened as never, env as never)).toBe(false)
    expect(onFeeding).not.toHaveBeenCalled()
  })
})
