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

  it('keeps the newest 500 lobby messages in chronological order', async () => {
    const local = await createMockEnv()
    await app.request('/api/users', { headers: auth('GET', '/api/users') }, local)
    for (let i = 0; i < 505; i++) {
      await local.DB.prepare(
        'INSERT INTO LobbyChat (id, sender_id, sender_name, body, created_at, channel) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(`msg-${String(i).padStart(3, '0')}`, reader.orbitId, 'Old', `m${i}`,
        new Date(Date.parse('2026-01-01T00:00:00Z') + i * 1000).toISOString(), 'global_lobby').run()
    }
    const res = await app.request('/api/lobby/chat', { headers: auth('GET', '/api/lobby/chat') }, local)
    const { messages }: any = await res.json()
    expect(messages.length).toBe(500)
    expect(messages[0].id).toBe('msg-005')
    expect(messages[499].id).toBe('msg-504')
  })

  it('keeps the newest 50 match chat messages in chronological order', async () => {
    const local = await createMockEnv()
    await app.request('/api/users', { headers: auth('GET', '/api/users') }, local)
    await local.DB.prepare(
      'INSERT INTO GameMatches (id, user_a, user_b, status, phase_deadline) VALUES (?, ?, ?, ?, ?)'
    ).bind('hist-match', reader.orbitId, 'other', 'active', Date.now() + 60_000).run()
    for (let i = 0; i < 55; i++) {
      await local.DB.prepare(
        'INSERT INTO MatchChat (id, match_id, sender_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(`mc-${String(i).padStart(3, '0')}`, 'hist-match', reader.orbitId, 'Old', `m${i}`,
        new Date(Date.parse('2026-01-01T00:00:00Z') + i * 1000).toISOString()).run()
    }
    const url = '/api/lobby/match/hist-match/chat'
    const res = await app.request(url, { headers: auth('GET', url) }, local)
    expect(res.status).toBe(200)
    const { messages }: any = await res.json()
    expect(messages.length).toBe(50)
    expect(messages[0].id).toBe('mc-005')
    expect(messages[49].id).toBe('mc-054')
  })
})
