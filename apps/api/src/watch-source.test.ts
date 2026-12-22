import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('./proxy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./proxy')>()
  return {
    ...actual,
    proxyAndStoreExternal: vi.fn(),
    classifyAndResolve: vi.fn(),
    isPrivateTarget: vi.fn(async () => false),
    pageTitleFor: () => null,
  }
})

import { proxyAndStoreExternal, classifyAndResolve } from './proxy'
import { resolveWatchSource, refreshWatchMediaLease } from './watch-source'
import { createClient } from '@libsql/client'
import { D1Turso, ensureSchema } from './db'

const env = { DB: { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) }, BUCKET: {} }

beforeEach(() => {
  vi.mocked(proxyAndStoreExternal).mockReset()
  vi.mocked(classifyAndResolve).mockReset()
})

describe('resolveWatchSource', () => {
  it('rejects images and dangerous schemes without probing', async () => {
    const image = await resolveWatchSource(env as never, 'u1', 'https://cdn.example.com/pic.jpg')
    expect(image.kind).toBe('invalid')
    expect(image.reason).toMatch(/image/i)
    expect(proxyAndStoreExternal).not.toHaveBeenCalled()

    const dangerous = await resolveWatchSource(env as never, 'u1', 'javascript:alert(1)')
    expect(dangerous.kind).toBe('invalid')
    expect(dangerous.sync).toBe('none')
  })

  it('maps stored direct video to stored-video', async () => {
    vi.mocked(proxyAndStoreExternal).mockResolvedValueOnce({ storedUrl: '/api/objects/1', mimeType: 'video/mp4', isVideo: true, bytesStored: 10, proxiedMime: 'video/mp4' } as never)
    const res = await resolveWatchSource(env as never, 'u1', 'https://cdn.example.com/clip.mp4')
    expect(res.kind).toBe('stored-video')
    expect(res.playableUrl).toMatch(/\/api\/objects\//)
    expect(res.sync).toBe('full')
  })

  it('maps provider pages to resolved or honest unresolved states', async () => {
    vi.mocked(proxyAndStoreExternal).mockResolvedValueOnce({ storedUrl: '/api/objects/2', mimeType: 'video/mp4', isVideo: true, bytesStored: 10, proxiedMime: 'video/mp4' } as never)
    const ok = await resolveWatchSource(env as never, 'u1', 'https://www.redgifs.com/watch/abc')
    expect(ok.kind).toBe('provider-resolved')
    expect(ok.provider).toBe('redgifs')

    vi.mocked(proxyAndStoreExternal).mockResolvedValueOnce(null)
    vi.mocked(classifyAndResolve).mockResolvedValueOnce(null)
    const bad = await resolveWatchSource(env as never, 'u1', 'https://example.com/article')
    expect(bad.kind).toBe('provider-unresolved')
    expect(bad.reason).toMatch(/externally|direct video/i)
    expect(bad.sync).toBe('none')
  })
})

describe('refreshWatchMediaLease', () => {
  it('leases only transient watch media and never stamps permanent posts', async () => {
    const client = createClient({ url: ':memory:' })
    await ensureSchema(client)
    const db = new D1Turso(client)
    for (const id of ['transient', 'permanent-post', 'story', 'avatar', 'chat']) {
      await db.prepare("INSERT INTO Objects (id, owner_id, size_bytes, mime_type, is_proxied) VALUES (?, 'u1', 1, 'video/mp4', 1)").bind(id).run()
    }
    await db.prepare("UPDATE Objects SET is_public = 1 WHERE id IN ('permanent-post', 'story', 'avatar', 'chat')").run()
    await db.prepare("UPDATE Objects SET expires_at = datetime('now') WHERE id = 'transient'").run()
    await db.prepare("UPDATE Objects SET is_story = 1 WHERE id = 'story'").run()
    await db.prepare("UPDATE Objects SET is_avatar = 1 WHERE id = 'avatar'").run()
    await db.prepare("UPDATE Objects SET is_chat = 1 WHERE id = 'chat'").run()

    await refreshWatchMediaLease(db, ['transient', 'permanent-post', 'story', 'avatar', 'chat'])

    const exp = await db.prepare('SELECT id, expires_at FROM Objects').all<{ id: string; expires_at: string | null }>()
    const byId = Object.fromEntries(exp.results.map((r) => [r.id, r.expires_at]))
    expect(byId.transient).not.toBeNull()
    expect(byId['permanent-post']).toBeNull()
    expect(byId.story).toBeNull()
    expect(byId.avatar).toBeNull()
    expect(byId.chat).toBeNull()
  })
})
