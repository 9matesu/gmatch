import { describe, it, expect, beforeAll } from 'vitest'
import app from '../index'
import { createTestIdentity, signRequestHeaders, createMockEnv } from '../test-utils'

const reader = createTestIdentity()
const OLD = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()

function auth(method: string, url: string) {
  // The server signs the pathname only (middleware/auth.ts), not the query.
  return signRequestHeaders(reader, method, url.split('?')[0])
}

describe('lobby chat history has no 12-hour read window', () => {
  let env: Awaited<ReturnType<typeof createMockEnv>>

  beforeAll(async () => {
    env = await createMockEnv()
    await app.request('/api/users', { headers: auth('GET', '/api/users') }, env)
    await env.DB.prepare(
      "INSERT INTO LobbyChat (id, sender_id, sender_name, body, created_at, channel) VALUES ('old-global', ?, 'Old', 'two days old', ?, 'global_lobby')"
    ).bind(reader.orbitId, OLD).run()
    await env.DB.prepare(
      "INSERT INTO LobbyChat (id, sender_id, sender_name, body, created_at, channel) VALUES ('old-channel', ?, 'Old', 'old channel message', ?, 'card_queue')"
    ).bind(reader.orbitId, OLD).run()
    await env.DB.prepare(
      "INSERT INTO LobbyChat (id, sender_id, sender_name, body, created_at, channel, hidden_at) VALUES ('old-hidden', ?, 'Old', 'reported', ?, 'global_lobby', ?)"
    ).bind(reader.orbitId, OLD, OLD).run()
  })

  it('returns messages older than 12 hours in the global stream', async () => {
    const url = '/api/lobby/chat'
    const res = await app.request(url, { headers: auth('GET', url) }, env)
    expect(res.status).toBe(200)
    const { messages }: any = await res.json()
    expect(messages.find((m: any) => m.id === 'old-global')).toBeTruthy()
    // Every other filter survives the removed time window.
    expect(messages.find((m: any) => m.id === 'old-hidden')).toBeUndefined()
  })

  it('returns old messages in a channel-filtered stream', async () => {
    const url = '/api/lobby/chat?channel=card_queue'
    const res = await app.request(url, { headers: auth('GET', url) }, env)
    expect(res.status).toBe(200)
    const { messages }: any = await res.json()
    expect(messages.find((m: any) => m.id === 'old-channel')).toBeTruthy()
    expect(messages.find((m: any) => m.id === 'old-global')).toBeUndefined()
  })
})
