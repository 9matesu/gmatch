import { describe, it, expect } from 'vitest'
import { createMockEnv } from './test-utils'
import { purgeE2eFixturePosts, FIXTURE_CAPTIONS } from './cleanup-e2e-fixtures'

const FIXTURE = FIXTURE_CAPTIONS[0]
const OWNER = 'e2e-fixture-owner'

async function seedPost(db: any, id: string, caption: string, group: string) {
  await db.prepare(
    'INSERT INTO Objects (id, owner_id, size_bytes, mime_type, is_public, post_caption, post_group) VALUES (?, ?, 10, ?, 1, ?, ?)',
  ).bind(id, OWNER, 'image/png', caption, group).run()
  await db.prepare(
    'INSERT INTO Objects (id, owner_id, size_bytes, mime_type, is_public, post_group) VALUES (?, ?, 10, ?, 0, ?)',
  ).bind(`${id}-media`, OWNER, 'image/png', group).run()
}

describe('boot-time E2E fixture purge', () => {
  it('deletes only the exact fixture caption and its media, never a lookalike post', async () => {
    const env = await createMockEnv()
    await seedPost(env.DB, 'fixture-post', FIXTURE, 'g-fixture')
    await seedPost(env.DB, 'user-post', `${FIXTURE} copy`, 'g-user')

    const stats = await purgeE2eFixturePosts(env.DB, env.BUCKET)
    expect(stats).toEqual({ posts: 1, media: 1 })

    for (const id of ['fixture-post', 'fixture-post-media']) {
      expect(await env.DB.prepare('SELECT 1 FROM Objects WHERE id = ?').bind(id).first()).toBeNull()
    }
    for (const id of ['user-post', 'user-post-media']) {
      expect(await env.DB.prepare('SELECT 1 FROM Objects WHERE id = ?').bind(id).first()).not.toBeNull()
    }

    // Idempotent: a second boot simply finds nothing left to delete.
    expect(await purgeE2eFixturePosts(env.DB, env.BUCKET)).toEqual({ posts: 0, media: 0 })
  })

  it('leaves the fixture in place when a delete fails, so the next boot retries', async () => {
    const env = await createMockEnv()
    await seedPost(env.DB, 'fixture-post', FIXTURE, 'g-fixture')
    const db = new Proxy(env.DB, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver)
        if (prop !== 'prepare') return value
        return (sql: string) => {
          const stmt = value.call(target, sql)
          if (!/DELETE FROM Objects/.test(sql)) return stmt
          return { bind: () => ({ run: () => Promise.reject(new Error('db down')) }) }
        }
      },
    })
    await expect(purgeE2eFixturePosts(db as any, env.BUCKET)).rejects.toThrow('db down')
    expect(await env.DB.prepare('SELECT 1 FROM Objects WHERE id = ?').bind('fixture-post').first()).not.toBeNull()
    // A later boot, with the DB healthy, still removes it.
    expect(await purgeE2eFixturePosts(env.DB, env.BUCKET)).toEqual({ posts: 1, media: 1 })
  })
})
