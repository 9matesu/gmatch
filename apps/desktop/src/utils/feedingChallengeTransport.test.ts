import { describe, it, expect, vi } from 'vitest'

/** The transport keeps module-scoped state; each test gets a fresh copy. */
async function fresh() {
  vi.resetModules()
  return import('./feedingChallengeTransport')
}

function frame(t: string) {
  return { k: 'fc_accept' as const, id: `wire-${t}`, m: 'match-1', t, r: 1 }
}

describe('feedingChallengeTransport inbound buffer', () => {
  it('replays a verdict drained after the chat UI unmounted', async () => {
    const mod = await fresh()
    mod.emitFeedingInbound('peer-1', frame('t1'))

    const got: Array<[string, string]> = []
    const stop = mod.subscribeFeedingInbound((peerId, body) => got.push([peerId, body.t]))
    expect(got).toEqual([['peer-1', 't1']])
    stop()
  })

  it('dedupes by transitionId and bounds the replay window', async () => {
    const mod = await fresh()
    const limit = mod.FEEDING_INBOUND_BUFFER_LIMIT
    for (let i = 0; i < limit + 10; i += 1) {
      mod.emitFeedingInbound('peer-1', frame(`t-${i}`))
      mod.emitFeedingInbound('peer-1', frame(`t-${i}`)) // same transition, new envelope id
    }

    const got: string[] = []
    const stop = mod.subscribeFeedingInbound((_peerId, body) => got.push(body.t))
    expect(got).toHaveLength(limit)
    expect(new Set(got).size).toBe(limit)
    expect(got[0]).toBe('t-10') // oldest frames were evicted, not replayed
    stop()
  })

  it('still delivers live frames immediately to an existing subscriber', async () => {
    const mod = await fresh()
    const got: string[] = []
    const stop = mod.subscribeFeedingInbound((_peerId, body) => got.push(body.t))
    mod.emitFeedingInbound('peer-1', frame('live-1'))
    expect(got).toEqual(['live-1'])
    stop()
  })
})
