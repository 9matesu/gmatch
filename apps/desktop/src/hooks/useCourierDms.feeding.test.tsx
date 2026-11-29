// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import { createElement } from 'react'
import { renderHook, waitFor, act } from '@testing-library/react'
import { generateIdentity } from '@orbit/crypto'
import { seal1to1, open1to1 } from '@orbit/protocol'
import { useCourierDms } from './useCourierDms'
import { decodeBody, encodeFeedingBody, type FeedingDmBody } from '../utils/mail-dm'
import { sendFeedingBody } from '../utils/feedingChallengeTransport'
import { sendSwarmFrame } from '../utils/p2pSwarm'
import { _resetMailModeCache } from '../utils/mail-mode'
import type { MailSocket } from '../utils/mail-client'

vi.mock('../utils/p2pSwarm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/p2pSwarm')>()
  return { ...actual, sendSwarmFrame: vi.fn() }
})

const alice = generateIdentity()
const bob = generateIdentity()

const storage: Record<string, string> = {}
globalThis.localStorage = {
  getItem: (key) => storage[key] || null,
  setItem: (key, value) => { storage[key] = String(value) },
  removeItem: (key) => { delete storage[key] },
  clear: () => { for (const key of Object.keys(storage)) delete storage[key] },
  key: () => null,
  length: 0,
} as Storage

class FakeSocket implements MailSocket {
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  send(_d: string) { /* noop */ }
  close() { /* noop */ }
}

function mockFetch(box: { value: unknown[] }) {
  return vi.fn(async (input: any, init?: any) => {
    const url = String(input)
    if (url.endsWith('/api/pm')) return new Response('{}', { status: 404 })
    if (init?.method === 'PUT') {
      box.value.push(JSON.parse(String(init.body)).env)
      return new Response('{"ok":true}', { status: 202, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('/api/mail/')) {
      return new Response(JSON.stringify({ envelopes: box.value }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response('{}', { status: 404 })
  }) as unknown as typeof fetch
}

const wrapper = ({ children }: { children: ReactNode }) => createElement('div', null, children)
const body: FeedingDmBody = {
  k: 'fc_invite', id: 'wire-1', m: 'match-1', t: 'tr-1', r: 1, q: 'name the picture',
}

beforeEach(() => {
  _resetMailModeCache()
  localStorage.clear()
  vi.mocked(sendSwarmFrame).mockClear()
})

describe('feeding challenge on the existing sealed DM lane', () => {
  it('uses the SAME mesh copy + courier PUT as a normal DM, with no plaintext on the wire', async () => {
    const box: { value: unknown[] } = { value: [] }
    const { result } = renderHook(
      () => useCourierDms(alice, { fetchImpl: mockFetch(box), webSocketFactory: () => new FakeSocket() }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.courierActive).toBe(true))
    result.current.registerPeerKeys(bob.orbitId, bob.publicKeyHex, bob.encryptionPubHex)

    let ok = false
    await act(async () => { ok = await sendFeedingBody(bob.orbitId, encodeFeedingBody(body)) })
    expect(ok).toBe(true)
    expect(box.value).toHaveLength(1)
    expect(sendSwarmFrame).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sendSwarmFrame).mock.calls[0][0]).toMatchObject({ type: 'SWARM_DM' })

    const sealed = box.value[0] as Parameters<typeof open1to1>[0]
    expect(decodeBody(open1to1(sealed, bob.encryptionPrivHex).body)).toEqual(body)
    expect(JSON.stringify(box.value)).not.toContain('name the picture')
  })

  it('routes an inbound fc_* envelope to onFeeding, never to a chat thread', async () => {
    const box: { value: unknown[] } = { value: [] }
    box.value.push(seal1to1(encodeFeedingBody(body), 'mail', bob, alice))
    const onFeeding = vi.fn()
    const { result } = renderHook(
      () => useCourierDms(alice, {
        fetchImpl: mockFetch(box), webSocketFactory: () => new FakeSocket(), onFeeding,
      }),
      { wrapper },
    )
    await waitFor(() => expect(onFeeding).toHaveBeenCalled())
    expect(onFeeding.mock.calls[0][0]).toBe(bob.orbitId)
    expect(onFeeding.mock.calls[0][1]).toMatchObject({ k: 'fc_invite', q: 'name the picture' })
    expect(result.current.threadFor(bob.orbitId) ?? []).toHaveLength(0)
  })
})
