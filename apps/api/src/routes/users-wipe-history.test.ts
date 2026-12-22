import { describe, it, expect, beforeAll } from 'vitest'
import app from '../index'
import { createTestIdentity, signRequestHeaders, createMockEnv } from '../test-utils'
import { wipeUserContent, deleteUserCascade } from './users'

const victim = 'wipe-victim'
const other = 'wipe-other'

async function seedChatHistory(db: any) {
  await db.prepare('INSERT INTO Users (id, public_key) VALUES (?, ?), (?, ?)').bind(victim, 'pk1', other, 'pk2').run()
  await db.prepare("INSERT INTO Objects (id, owner_id, size_bytes, mime_type) VALUES ('v-obj', ?, 1, 'image/jpeg')").bind(victim).run()
  await db.prepare("INSERT INTO LobbyChat (id, sender_id, sender_name, body) VALUES ('lc-1', ?, 'Victim', 'hello')").bind(victim).run()
  await db.prepare("INSERT INTO MatchChat (id, match_id, sender_id, sender_name, body) VALUES ('mc-1', 'm1', ?, 'Victim', 'gg')").bind(victim).run()
  await db.prepare("INSERT INTO GroupMessages (id, group_id, sender_id, body) VALUES ('gm-1', 'g1', ?, 'group hi')").bind(victim).run()
  await db.prepare("INSERT INTO PrivateMessages (id, sender_id, recipient_id, body) VALUES ('pm-1', ?, ?, 'dm'), ('pm-2', ?, ?, 'reply')")
    .bind(victim, other, other, victim).run()
  await db.prepare("INSERT INTO ChatGroups (id, name, owner_id) VALUES ('g1', 'Crew', ?)").bind(victim).run()
  await db.prepare("INSERT INTO ChatGroupMembers (group_id, user_id) VALUES ('g1', ?), ('g1', ?)").bind(victim, other).run()
}

describe('wipeUserContent preserves chat history', () => {
  it('anonymizes authors to deleted and keeps groups, messages and other members', async () => {
    const env = await createMockEnv()
    await seedChatHistory(env.DB)

    await wipeUserContent(env.DB, victim, {})

    expect(await env.DB.prepare('SELECT id FROM Objects').all()).toMatchObject({ results: [] })
    // wipeUserContent keeps the account row (the ban record needs it); the
    // other member is untouched.
    expect(await env.DB.prepare('SELECT id FROM Users ORDER BY id').all()).toMatchObject({
      results: [{ id: other }, { id: victim }],
    })
    expect(await env.DB.prepare('SELECT sender_id, sender_name FROM LobbyChat WHERE id = ?').bind('lc-1').first())
      .toMatchObject({ sender_id: 'deleted' })
    expect(await env.DB.prepare('SELECT sender_id FROM MatchChat WHERE id = ?').bind('mc-1').first())
      .toMatchObject({ sender_id: 'deleted' })
    expect(await env.DB.prepare('SELECT sender_id FROM GroupMessages WHERE id = ?').bind('gm-1').first())
      .toMatchObject({ sender_id: 'deleted' })
    expect(await env.DB.prepare('SELECT sender_id, recipient_id FROM PrivateMessages WHERE id = ?').bind('pm-1').first())
      .toMatchObject({ sender_id: 'deleted', recipient_id: other })
    expect(await env.DB.prepare('SELECT sender_id, recipient_id FROM PrivateMessages WHERE id = ?').bind('pm-2').first())
      .toMatchObject({ sender_id: other, recipient_id: 'deleted' })
    expect(await env.DB.prepare('SELECT owner_id FROM ChatGroups WHERE id = ?').bind('g1').first())
      .toMatchObject({ owner_id: 'deleted' })
    expect(await env.DB.prepare('SELECT user_id FROM ChatGroupMembers WHERE group_id = ?').bind('g1').all())
      .toMatchObject({ results: [{ user_id: other }] })
  })
})

describe('deleteUserCascade keeps economy history', () => {
  it('retains ledger transactions and idempotent operations', async () => {
    const env = await createMockEnv()
    await seedChatHistory(env.DB)
    await env.DB.prepare("INSERT INTO Wallets (user_id, balance) VALUES (?, 10)").bind(victim).run()
    await env.DB.prepare("INSERT INTO LedgerTransactions (id, user_id, kind, delta, balance_after) VALUES ('lt-1', ?, 'credit', 10, 10)").bind(victim).run()
    await env.DB.prepare("INSERT INTO EconomicOperations (id, idempotency_key, user_id, kind) VALUES ('eo-1', 'key-1', ?, 'redeem')").bind(victim).run()

    await deleteUserCascade(env.DB, victim, {})

    expect(await env.DB.prepare('SELECT user_id FROM Wallets').all()).toMatchObject({ results: [] })
    expect(await env.DB.prepare('SELECT id FROM LedgerTransactions').all()).toMatchObject({ results: [{ id: 'lt-1' }] })
    expect(await env.DB.prepare('SELECT id FROM EconomicOperations').all()).toMatchObject({ results: [{ id: 'eo-1' }] })
    expect(await env.DB.prepare('SELECT sender_id FROM LobbyChat WHERE id = ?').bind('lc-1').first())
      .toMatchObject({ sender_id: 'deleted' })
  })
})

describe('admin ban wipe outcome', () => {
  let env: Awaited<ReturnType<typeof createMockEnv>>
  const admin = createTestIdentity()

  function auth(method: string, url: string, body?: string) {
    return { 'Content-Type': 'application/json', ...signRequestHeaders(admin, method, url, body) }
  }

  beforeAll(async () => {
    env = await createMockEnv()
    await app.request('/api/users', { headers: auth('GET', '/api/users') }, env)
    await app.request('/api/admin/verify-pin', {
      method: 'POST',
      headers: auth('POST', '/api/admin/verify-pin', JSON.stringify({ pin: 'test-pin' })),
      body: JSON.stringify({ pin: 'test-pin' }),
    }, { ...env, ADMIN_PIN: 'test-pin' })
  })

  it('reports wiped: true only when the wipe succeeded', async () => {
    await env.DB.prepare('INSERT INTO Users (id, public_key) VALUES (?, ?)').bind('ban-ok', 'pk').run()
    const raw = JSON.stringify({ wipe: true })
    const res = await app.request('/api/admin/users/ban-ok/ban', {
      method: 'POST', headers: auth('POST', '/api/admin/users/ban-ok/ban', raw), body: raw,
    }, env)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, wiped: true })
  })

  it('reports wiped: false when the wipe failed', async () => {
    await env.DB.prepare('INSERT INTO Users (id, public_key) VALUES (?, ?)').bind('ban-fail', 'pk').run()
    await env._client.execute('DROP TABLE Notifications')
    const raw = JSON.stringify({ wipe: true })
    const res = await app.request('/api/admin/users/ban-fail/ban', {
      method: 'POST', headers: auth('POST', '/api/admin/users/ban-fail/ban', raw), body: raw,
    }, env)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ success: true, wiped: false })
  })
})
