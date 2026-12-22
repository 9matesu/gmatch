// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { generateIdentity } from '@orbit/crypto'
import { open1to1, deliveryToken } from '@orbit/protocol'
import { MailClient, ackBody, type MailSocket } from './mail-client'

const alice = generateIdentity()
const bob = generateIdentity()
const BOB_TOKEN = deliveryToken(bob.publicKeyHex)

class FakeSocket implements MailSocket {
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  closed = false
  send(d: string) { this.sent.push(d) }
  close() { this.closed = true }
  emitOpen() { this.onopen?.() }
  emit(data: string) { this.onmessage?.({ data }) }
  emitClose() { this.onclose?.() }
}

function makeFetch(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn(async (input: any, init?: any) => handler(String(input), init)) as unknown as typeof fetch
}

function okJson(obj: unknown): Response {
  return new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function client(deps: Partial<Record<'fetchImpl' | 'onMail' | 'now' | 'apiBase' | 'extraBases', unknown>> = {}) {
  const sockets: FakeSocket[] = []
  const c = new MailClient({
    apiBase: 'http://courier.test',
    identity: bob,
    onMail: vi.fn(),
    webSocketFactory: () => {
      const s = new FakeSocket()
      sockets.push(s)
      return s
    },
    ...deps,
  } as any)
  return { c, sockets }
}

describe('MailClient (blind courier)', () => {
  it('inbox token is the delivery token of MY pubkey', () => {
    const { c } = client()
    expect(c.token).toBe(BOB_TOKEN)
  })

  it('start() watches the token anonymously — the frame carries no identity', async () => {
    const { c, sockets } = client({ fetchImpl: makeFetch(async () => okJson({ envelopes: [] })) })
    c.start()
    expect(sockets).toHaveLength(1)
    sockets[0].emitOpen()
    await Promise.resolve()
    const watchFrame = JSON.parse(sockets[0].sent[0])
    expect(watchFrame).toEqual({ type: 'watch', tokens: [BOB_TOKEN] })
    expect(sockets[0].sent.join()).not.toContain(bob.orbitId)
    expect(sockets[0].sent.join()).not.toContain(bob.publicKeyHex)
  })

  it('a base whose websocket never opens falls back to polling it', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = makeFetch(async () => okJson({ envelopes: [] }))
      const { c, sockets } = client({ apiBase: 'http://no-ws.test', fetchImpl })
      c.start()
      expect(sockets).toHaveLength(1)
      // A proxy that drops the upgrade: the socket dies without ever opening.
      sockets[0].emitClose()
      await vi.advanceTimersByTimeAsync(5_000) // backoff -> one more attempt
      expect(sockets).toHaveLength(2)
      sockets[1].emitClose()
      await vi.advanceTimersByTimeAsync(0)
      // Two failed attempts: this node offers the HTTP mailbox only.
      expect(fetchImpl).toHaveBeenCalled()
      const before = (fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length
      await vi.advanceTimersByTimeAsync(20_000)
      expect((fetchImpl as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(before)
      // No third socket: the base is poll-only now.
      expect(sockets).toHaveLength(2)
      c.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a socket that OPENED and then dropped is retried, not downgraded to polling', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = makeFetch(async () => okJson({ envelopes: [] }))
      const { c, sockets } = client({ apiBase: 'http://busy.test', fetchImpl })
      c.start()
      sockets[0].emitOpen() // a real node: it talked to us
      sockets[0].emitClose()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(sockets).toHaveLength(2)
      c.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a mail notice for my token triggers a pull, opens envelopes, acks consumed', async () => {
    // Alice -> bob sealed message, pre-generated through the protocol:
    const { seal1to1 } = await import('@orbit/protocol')
    const env = seal1to1('ping', 'mail', alice, bob)

    const onMail = vi.fn()
    const calls: Array<{ url: string; init?: RequestInit }> = []
    let box = [env] // stateful courier: ack drains the fake box
    const fetchImpl = makeFetch(async (url, init) => {
      calls.push({ url, init })
      if (url.endsWith('/ack')) {
        const ackJson = JSON.parse(String(init!.body))
        box = box.filter((e) => !ackJson.ids.includes(e.id))
        return okJson({ ok: true })
      }
      return okJson({ envelopes: box })
    })
    const { c, sockets } = client({ fetchImpl, onMail })
    c.start()
    sockets[0].emitOpen()
    await new Promise((r) => setTimeout(r, 0))
    sockets[0].emit(JSON.stringify({ type: 'mail', to: BOB_TOKEN, id: env.id }))
    await new Promise((r) => setTimeout(r, 0))
    // Second pull after the ack finds an empty box -> consumed exactly once.
    sockets[0].emit(JSON.stringify({ type: 'mail', to: BOB_TOKEN, id: env.id }))
    await new Promise((r) => setTimeout(r, 0))

    expect(onMail).toHaveBeenCalledTimes(1)
    const opened = onMail.mock.calls[0][0]
    expect(opened.body).toBe('ping')
    expect(opened.senderOrbitId).toBe(alice.orbitId)

    const ackCall = calls.find((x) => x.url.endsWith('/ack'))
    expect(ackCall).toBeTruthy()
    const ackJson = JSON.parse(String(ackCall!.init!.body))
    expect(ackJson.ids).toEqual([env.id])
    expect(ackJson.pubkey).toBe(bob.publicKeyHex)
  })

  it('a mailbox learned late is drained and watched too', async () => {
    // The node this client is connected to can be learned AFTER start (a
    // browser build rides the dev proxy and only then learns the node's real
    // address). A peer that learned our node from the signed beacon drops
    // envelopes exactly there.
    const calls: string[] = []
    const fetchImpl = makeFetch(async (url) => {
      calls.push(url)
      return okJson({ envelopes: [] })
    })
    const { c, sockets } = client({ fetchImpl })
    c.start()
    expect(sockets).toHaveLength(1)
    c.addBases(['http://node.test:8790'])
    // a watch socket for the new box
    expect(sockets).toHaveLength(2)
    await c.pull()
    expect(calls.some((u) => u.startsWith('http://node.test:8790/api/mail/'))).toBe(true)
  })

  it('envelopes I cannot open are never acked (no DoS by acking foreign ids)', async () => {
    const eve = generateIdentity()
    const other = generateIdentity()
    const { seal1to1 } = await import('@orbit/protocol')
    // Eve mails the WRONG token slot (pretend collision): bob lists but cannot open.
    const foreign = seal1to1('not for you', 'mail', eve, other)

    const fetchImpl = makeFetch(async (url) => {
      if (url.includes('/ack')) throw new Error('ack must not be called')
      // A fresh Response per call: the fixture used to hand back ONE object,
      // and a queued second pass (a notice can land during a drain) then read
      // the same body twice.
      return url.endsWith(`/api/mail/${BOB_TOKEN}`) ? okJson({ envelopes: [foreign] }) : okJson({ envelopes: [] })
    })
    const { c, sockets } = client({ fetchImpl })
    c.start()
    sockets[0].emitOpen()
    const opened = await c.pull()
    expect(opened).toHaveLength(0)
  })

  it('send() PUTs a sealed envelope whose wire form leaks nothing', async () => {
    let putBody = ''
    const fetchImpl = makeFetch(async (url, init) => {
      if (init?.method === 'PUT') putBody = String(init.body)
      return okJson({ ok: true })
    })
    const { c } = client({ fetchImpl })
    const env = await c.send('TOP SECRET DM', 'mail', alice)
    expect(env.to).toBe(deliveryToken(alice.publicKeyHex))
    expect(putBody).not.toContain('TOP SECRET DM')
    // Alice can open it with her keys.
    const opened = open1to1(env, alice.encryptionPrivHex)
    expect(opened.body).toBe('TOP SECRET DM')
    expect(opened.senderOrbitId).toBe(bob.orbitId)
  })

  it('reconnect uses jittered backoff and restarts the watch', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = makeFetch(async () => okJson({ envelopes: [] }))
      const { c, sockets } = client({ fetchImpl })
      c.start()
      sockets[0].emitClose()
      expect(sockets).toHaveLength(1)
      vi.advanceTimersByTime(70_000)
      expect(sockets.length).toBeGreaterThan(1)
      const s = sockets[sockets.length - 1]
      s.emitOpen()
      await vi.waitFor(() => expect(s.sent[0]).toContain('watch'))
      c.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reconnects BOTH bases when their sockets drop in the same window', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = makeFetch(async () => okJson({ envelopes: [] }))
      const { c, sockets } = client({
        apiBase: 'https://hub.test', extraBases: ['http://node:8790'], fetchImpl,
      })
      c.start()
      expect(sockets).toHaveLength(2)
      sockets[0].emitOpen(); sockets[1].emitOpen()
      // Both drop before either backoff fires. A single shared timer slot used
      // to overwrite the first, leaving that mailbox's push lane dead.
      sockets[0].emitClose(); sockets[1].emitClose()
      vi.advanceTimersByTime(70_000)
      expect(sockets.length).toBeGreaterThan(3)
      c.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens its watch socket on the page origin when the API base is relative (browser dev)', () => {
    // Regression: the mail watch socket was built from the base alone, so a
    // relative base (browser dev — it rides the vite proxy) asked for
    // `ws:///api/mail/ws`. That is not a valid URL, the constructor throws, and
    // every push (inbound DM, delivery ack, read receipt) was lost — messages
    // only appeared when something happened to pull by hand.
    const urls: string[] = []
    const c = new MailClient({
      apiBase: '',
      identity: bob,
      onMail: vi.fn(),
      webSocketFactory: (url: string) => {
        urls.push(url)
        return new FakeSocket()
      },
    } as any)
    c.start()
    expect(urls).toHaveLength(1)
    expect(urls[0]).toBe(`ws://${window.location.host}/api/mail/ws`)
    expect(() => new URL(urls[0])).not.toThrow()
    c.stop()
  })

  it('a mail notice that lands during an in-flight pull still gets its own pass', async () => {
    // The delivery race: a notice is sent AFTER the envelope is stored, so the
    // box listing that was already running does not contain it. Sharing that
    // in-flight pull (the old behaviour) meant the notice was absorbed and the
    // message stayed on the courier.
    const { seal1to1 } = await import('@orbit/protocol')
    const env = seal1to1('late arrival', 'mail', alice, bob)

    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let listings = 0
    let box: unknown[] = []
    const fetchImpl = makeFetch(async (url, init) => {
      if (url.endsWith('/ack')) {
        const ack = JSON.parse(String(init!.body))
        box = box.filter((e) => !ack.ids.includes((e as { id: string }).id))
        return okJson({ ok: true })
      }
      listings += 1
      if (listings === 1) await gate // first listing: envelope not stored yet
      return okJson({ envelopes: box })
    })

    const onMail = vi.fn()
    const { c, sockets } = client({ fetchImpl, onMail })
    c.start()
    sockets[0].emitOpen() // onopen pull opens the (empty) box and blocks
    await new Promise((r) => setTimeout(r, 0))

    // The envelope is written, then the push arrives, while that pull is still
    // in flight.
    box = [env]
    sockets[0].emit(JSON.stringify({ type: 'mail', to: BOB_TOKEN, id: env.id }))
    release()
    await vi.waitFor(() => expect(onMail).toHaveBeenCalledTimes(1))
    expect(onMail.mock.calls[0][0].body).toBe('late arrival')
    expect(listings).toBeGreaterThan(1)
    c.stop()
  })

  it('ackBody signs exactly the contract the courier verifies', async () => {
    const { verifySignature, hexToBytes } = await import('@orbit/crypto')
    const body = ackBody(bob, BOB_TOKEN, ['aabbccdd', 'eeff0011'])
    expect(body.pubkey).toBe(bob.publicKeyHex)
    expect(verifySignature(hexToBytes(body.sig), new TextEncoder().encode(`${BOB_TOKEN}|aabbccdd,eeff0011`), bob.publicKeyHex)).toBe(true)
  })

  it('watches session delivery tokens and supplies epoch in ackBody when draining session mail', async () => {
    const { sessionDeliveryToken, seal1to1 } = await import('@orbit/protocol')
    const curEpoch = 'a'.repeat(32)
    const prevEpoch = 'b'.repeat(32)
    const curSessionToken = sessionDeliveryToken(bob.publicKeyHex, curEpoch)
    const prevSessionToken = sessionDeliveryToken(bob.publicKeyHex, prevEpoch)

    const sessionEnv = seal1to1('session message', 'mail', alice, bob, { to: curSessionToken })
    let ackPayload: any = null
    const fetchImpl = makeFetch(async (url, init) => {
      if (url.endsWith('/ack')) {
        ackPayload = JSON.parse(String(init!.body))
        return okJson({ ok: true })
      }
      if (url.endsWith(`/api/mail/${curSessionToken}`)) {
        return okJson({ envelopes: [sessionEnv] })
      }
      return okJson({ envelopes: [] })
    })

    const { c } = client({ fetchImpl })
    c.epoch = { cur: curEpoch, prev: prevEpoch }
    expect(c.watchedTokens()).toEqual([BOB_TOKEN, curSessionToken, prevSessionToken])

    await c.pull()
    expect(ackPayload).toBeTruthy()
    expect(ackPayload.ids).toEqual([sessionEnv.id])
    expect(ackPayload.epoch).toBe(curEpoch)
    expect(ackPayload.pubkey).toBe(bob.publicKeyHex)
  })

  it('dispatches dm bodies before dm_edit/dm_react, acking only after the handler runs', async () => {
    const { seal1to1 } = await import('@orbit/protocol')
    const dmEnv = seal1to1(JSON.stringify({ t: 'dm', id: 'm1', text: 'hi', ts: 1 }), 'mail', alice, bob)
    const editEnv = seal1to1(JSON.stringify({ t: 'dm_edit', id: 'm1', text: 'fixed', ts: 2 }), 'mail', alice, bob)
    const reactEnv = seal1to1(JSON.stringify({ t: 'dm_react', id: 'm1', emoji: '🔥', op: 'add', ts: 3 }), 'mail', alice, bob)
    // Adversarial box order: edit and reaction listed before the original.
    let box = [editEnv, reactEnv, dmEnv]
    const ackedIds: string[] = []
    const fetchImpl = makeFetch(async (url, init) => {
      if (url.endsWith('/ack')) {
        const ids = (JSON.parse(String(init!.body)) as { ids: string[] }).ids
        ackedIds.push(...ids)
        box = box.filter((e) => !ids.includes(e.id))
        return okJson({ ok: true })
      }
      return okJson({ envelopes: box })
    })
    const order: string[] = []
    const onMail = vi.fn((opened: { body: string }) => { order.push(JSON.parse(opened.body).t as string) })
    const { c } = client({ fetchImpl, onMail })
    await c.pull()
    expect(order).toEqual(['dm', 'dm_edit', 'dm_react'])
    expect(ackedIds).toEqual([dmEnv.id, editEnv.id, reactEnv.id])
  })

  it('a handler failure leaves its envelope unacked for redelivery; others still ack', async () => {
    const { seal1to1 } = await import('@orbit/protocol')
    const envA = seal1to1('first', 'mail', alice, bob)
    const envB = seal1to1('second', 'mail', alice, bob)
    let box = [envA, envB]
    const ackedIds: string[] = []
    const fetchImpl = makeFetch(async (url, init) => {
      if (url.endsWith('/ack')) {
        const ids = (JSON.parse(String(init!.body)) as { ids: string[] }).ids
        ackedIds.push(...ids)
        box = box.filter((e) => !ids.includes(e.id))
        return okJson({ ok: true })
      }
      return okJson({ envelopes: box })
    })
    const handled: string[] = []
    let failFirst = true
    const onMail = vi.fn((opened: { body: string }) => {
      if (opened.body === 'first' && failFirst) throw new Error('store down')
      handled.push(opened.body)
    })
    const { c } = client({ fetchImpl, onMail })
    await c.pull()
    expect(handled).toEqual(['second'])
    expect(ackedIds).toEqual([envB.id])

    failFirst = false
    await c.pull()
    expect(handled).toEqual(['second', 'first'])
    expect(ackedIds).toEqual([envB.id, envA.id])
  })

  it('mailbox requests carry abort deadlines; a hung base times out as a transport failure', async () => {
    vi.useFakeTimers()
    try {
      const signals: Array<AbortSignal | null | undefined> = []
      let deadGets = 0
      let hubGets = 0
      const fetchImpl = makeFetch(async (url, init) => {
        signals.push(init?.signal)
        if (url.startsWith('http://dead.test')) {
          if (init?.method !== 'PUT') deadGets += 1
          // Hang until the request deadline aborts us, like a dead LAN box.
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')))
          })
        }
        if (url.endsWith('/ack')) return okJson({ ok: true })
        hubGets += 1
        return okJson({ envelopes: [] })
      })
      const { c } = client({ apiBase: 'https://hub.test', extraBases: ['http://dead.test'], fetchImpl })
      const pulling = c.pull()
      await vi.advanceTimersByTimeAsync(9_000)
      await pulling
      expect(hubGets).toBeGreaterThan(0)
      expect(deadGets).toBe(1)
      expect(signals.length).toBeGreaterThan(0)
      expect(signals.every((s) => s && typeof s.addEventListener === 'function')).toBe(true)

      // The dead base timed out at transport level: it is cooled, not re-dialed.
      await c.pull()
      expect(deadGets).toBe(1)

      // PUT carries its (longer) deadline too and rejects when it fires.
      const sending = c.send('hello', 'mail', alice, { base: 'http://dead.test' }).then(
        () => 'sent', (e: unknown) => e,
      )
      await vi.advanceTimersByTimeAsync(16_000)
      expect(await sending).toBeInstanceOf(Error)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('MailClient multi-base mailboxes (receiver drains every legitimate box)', () => {
  // A sender chooses the recipient's mailbox: the peer's own node (learned
  // from a signed beacon) or the rendezvous when it never learned a node.
  // A receiver connected to a node must therefore drain BOTH its node's
  // boxes and the rendezvous — draining only the primary once dropped every
  // envelope a peer addressed to our node's mailbox.

  function multiFetch(byUrl: (url: string) => Response | 'ack') {
    const seen: string[] = []
    const fetchImpl = makeFetch(async (url) => {
      seen.push(`${new URL(url).origin}${new URL(url).pathname}`)
      const r = byUrl(String(url))
      if (r === 'ack') return okJson({ ok: true })
      return r
    })
    return { seen, fetchImpl }
  }

  it('pull drains the node box AND the hub box, acking on both', async () => {
    const { seal1to1 } = await import('@orbit/protocol')
    const nodeEnv = seal1to1('mail to my node box', 'mail', alice, bob)
    const { seen, fetchImpl } = multiFetch((url) =>
      url.startsWith('http://node:8790/') && url.endsWith(`/api/mail/${BOB_TOKEN}`)
        ? okJson({ envelopes: [nodeEnv] })
        : okJson({ envelopes: [] }),
    )
    const { c } = client({ apiBase: 'https://hub.test', extraBases: ['http://node:8790'], fetchImpl })
    await c.pull()
    expect(seen.filter((u) => u === `http://node:8790/api/mail/${BOB_TOKEN}`)).toHaveLength(1)
    expect(seen.filter((u) => u === `https://hub.test/api/mail/${BOB_TOKEN}`)).toHaveLength(1)
    expect(seen.find((u) => u === `http://node:8790/api/mail/${BOB_TOKEN}/ack`)).toBeTruthy()
  })

  it('an extra base equal to the primary (normalized) is not pulled twice', async () => {
    const { seen, fetchImpl } = multiFetch(() => okJson({ envelopes: [] }))
    const { c } = client({ apiBase: 'http://node:8790', extraBases: ['http://node:8790/'], fetchImpl })
    await c.pull()
    expect(seen.filter((u) => u === `http://node:8790/api/mail/${BOB_TOKEN}`)).toHaveLength(1)
  })

  it('watch opens one socket per distinct mailbox base', async () => {
    const { c, sockets } = client({ apiBase: 'http://a.test', extraBases: ['http://node:8790'], fetchImpl: makeFetch(async () => okJson({ envelopes: [] })) })
    c.start()
    expect(sockets).toHaveLength(2)
    sockets[0].emitOpen()
    const watchFrame = JSON.parse(sockets[0].sent[0])
    expect(watchFrame).toEqual({ type: 'watch', tokens: [BOB_TOKEN] })
  })

  it('stop() closes every watch socket', async () => {
    const { c, sockets } = client({ apiBase: 'http://node:8790', extraBases: ['http://other:8790'], fetchImpl: makeFetch(async () => okJson({ envelopes: [] })) })
    c.start()
    expect(sockets).toHaveLength(2)
    c.stop()
    expect(sockets.every((s) => s.closed)).toBe(true)
  })

  it('a transport failure on an extra base never stops the primary, and the dead base is cooled then retried', async () => {
    // Browser dev: the primary is the hosted rendezvous (always reachable);
    // an extra LAN node box times out (transport-level). The dead box must not
    // be re-dialed every poll (the ERR_CONNECTION_TIMED_OUT storm), and a
    // timeout to it must never silence the rendezvous.
    let now = 1_000_000
    const hub: string[] = []
    const dead: string[] = []
    const fetchImpl = makeFetch(async (url) => {
      if (url.startsWith('https://hub.test/')) {
        hub.push(url)
        return okJson({ envelopes: [] })
      }
      if (url.startsWith('http://dead:8790/')) {
        dead.push(url)
        throw new TypeError('network down') // transport failure, not an HTTP status
      }
      return okJson({ envelopes: [] })
    })
    const { c } = client({ apiBase: 'https://hub.test', extraBases: ['http://dead:8790'], fetchImpl, now: () => now })

    // First pull: both bases attempted; the dead one fails but the hub drains.
    await c.pull()
    expect(hub.some((u) => u.endsWith(`/api/mail/${BOB_TOKEN}`))).toBe(true)
    const deadFirst = dead.length
    expect(deadFirst).toBeGreaterThan(0)

    // Immediate next pull: the dead base is in cooldown -> skipped; hub still drained.
    await c.pull()
    expect(dead.length).toBe(deadFirst)
    expect(hub.length).toBeGreaterThan(0)

    // After the cooldown window the dead base is retried.
    now += 2 * 20_000 + 1
    await c.pull()
    expect(dead.length).toBeGreaterThan(deadFirst)
  })
})

