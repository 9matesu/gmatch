import { describe, it, expect, beforeEach } from 'vitest'
import { createMockEnv } from './test-utils'
import { ReportError, resolveReport, unhideContent } from './reports'

let env: Awaited<ReturnType<typeof createMockEnv>>

beforeEach(async () => {
  env = await createMockEnv()
  await env.DB.prepare("INSERT INTO Users (id, public_key) VALUES ('owner', 'pk'), ('reporter', 'pk2')").run()
})

describe('unhideContent', () => {
  it('clears is_sensitive and sensitive_reason alongside hidden_at', async () => {
    await env.DB.prepare(
      "INSERT INTO Objects (id, owner_id, size_bytes, mime_type, is_sensitive, sensitive_reason, hidden_at) VALUES ('sensitive-post', 'owner', 3, 'image/jpeg', 1, 'spam', '2026-01-01T00:00:00.000Z')"
    ).run()
    await unhideContent(env.DB, 'post', 'sensitive-post')
    const row = await env.DB.prepare('SELECT hidden_at, is_sensitive, sensitive_reason FROM Objects WHERE id = ?')
      .bind('sensitive-post').first<{ hidden_at: string | null; is_sensitive: number; sensitive_reason: string | null }>()
    expect(row!.hidden_at).toBeNull()
    expect(row!.is_sensitive).toBe(0)
    expect(row!.sensitive_reason).toBeNull()
  })
})

describe('resolveReport', () => {
  it('claims the report before side effects so a concurrent resolve cannot act twice', async () => {
    await env.DB.prepare(
      "INSERT INTO Objects (id, owner_id, size_bytes, mime_type, content_url) VALUES ('report-post', 'owner', 3, 'image/jpeg', '/api/objects/report-post')"
    ).run()
    await env.DB.prepare(
      "INSERT INTO ContentReports (id, reporter_id, target_type, target_id, status) VALUES ('report-1', 'reporter', 'post', 'report-post', 'open')"
    ).run()

    // Simulate another admin having claimed the report between our read and
    // our claim: the conditional UPDATE reports zero changes.
    const db = env.DB
    const realPrepare = db.prepare.bind(db)
    db.prepare = ((sql: string) => {
      const stmt = realPrepare(sql)
      if (!sql.startsWith('UPDATE ContentReports SET status')) return stmt
      const denied = { success: true, meta: { changes: 0 } }
      return {
        sql: stmt.sql,
        args: stmt.args,
        run: async () => denied,
        first: stmt.first,
        all: stmt.all,
        bind: (...args: any[]) => ({ sql: stmt.sql, args, run: async () => denied, first: stmt.first, all: stmt.all }),
      }
    }) as typeof db.prepare

    await expect(resolveReport(db, env.BUCKET, 'report-1', 'admin', 'delete')).rejects.toBeInstanceOf(ReportError)
    const post = await db.prepare("SELECT id FROM Objects WHERE id = 'report-post'").first()
    expect(post).toBeTruthy()
  })

  it('reopens a claimed report when a side effect throws so a retry succeeds', async () => {
    await env.DB.prepare(
      "INSERT INTO Objects (id, owner_id, size_bytes, mime_type) VALUES ('retry-post', 'owner', 3, 'image/jpeg')"
    ).run()
    await env.DB.prepare(
      "INSERT INTO Comments (id, object_id, author_id, body) VALUES ('retry-comment', 'retry-post', 'owner', 'bad')"
    ).run()
    await env.DB.prepare(
      "INSERT INTO ContentReports (id, reporter_id, target_type, target_id, status) VALUES ('report-2', 'reporter', 'post_comment', 'retry-comment', 'open')"
    ).run()

    // Fail the first DELETE of the side effect only; claim and rollback use
    // different SQL, so they still run.
    const realPrepare = env.DB.prepare.bind(env.DB)
    let failOnce = true
    env.DB.prepare = ((sql: string) => {
      if (failOnce && sql.startsWith('DELETE FROM CommentLikes')) {
        failOnce = false
        throw new Error('injected side-effect failure')
      }
      return realPrepare(sql)
    }) as typeof env.DB.prepare

    await expect(resolveReport(env.DB, env.BUCKET, 'report-2', 'admin', 'delete'))
      .rejects.toThrow('injected side-effect failure')

    const report = await realPrepare('SELECT status FROM ContentReports WHERE id = ?')
      .bind('report-2').first<{ status: string }>()
    expect(report?.status).toBe('open')

    await expect(resolveReport(env.DB, env.BUCKET, 'report-2', 'admin', 'delete'))
      .resolves.toEqual({ action: 'delete' })
    expect(await realPrepare('SELECT id FROM Comments WHERE id = ?').bind('retry-comment').first()).toBeNull()
  })
})
