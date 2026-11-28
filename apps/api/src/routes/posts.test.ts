import { describe, it, expect, beforeAll } from 'vitest'
import app from '../index'
import { createTestIdentity, signRequestHeaders, createMockEnv } from '../test-utils'

const alice = createTestIdentity()
const bob = createTestIdentity()

function authHeaders(identity: ReturnType<typeof createTestIdentity>, method: string, url: string, body?: string) {
  return signRequestHeaders(identity, method, url, body)
}

async function registerUser(env: any, identity: ReturnType<typeof createTestIdentity>) {
  await app.request('/api/users', { headers: authHeaders(identity, 'GET', '/api/users') }, env)
}

async function setDisplayName(env: any, identity: ReturnType<typeof createTestIdentity>, name: string) {
  const body = JSON.stringify({ display_name: name })
  await app.request('/api/users/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders(identity, 'PATCH', '/api/users/profile', body) },
    body,
  }, env)
}

it('rejects name-bearing profile updates on a nameless user; allows bio-only saves', async () => {
  const env = await createMockEnv()
  await registerUser(env, alice)
  // An empty display_name on a nameless row stays illegal (onboarding gate).
  const body = JSON.stringify({ display_name: '   ', bio: 'No name yet' })
  const response = await app.request('/api/users/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders(alice, 'PATCH', '/api/users/profile', body) },
    body,
  }, env)

  expect(response.status).toBe(400)
  await expect(response.json()).resolves.toEqual({ error: 'Display name cannot be empty or whitespace-only' })

  // fix/resilience: a bio-only save (no identity fields) must work so an
  // account with a provisioned-but-nameless row can still fix its profile.
  const bioBody = JSON.stringify({ bio: 'hello' })
  const ok = await app.request('/api/users/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders(alice, 'PATCH', '/api/users/profile', bioBody) },
    body: bioBody,
  }, env)
  expect(ok.status).toBe(200)
})

function makePngBlob(seed = 0): Blob {
  const bytes = new Uint8Array([
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
    0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82,
  ])
  // The object store is CONTENT-ADDRESSED: two posts with identical bytes are
  // the same object (the API answers 200 `reused` instead of 201). A fixture
  // that needs two DISTINCT posts must therefore carry different bytes. The
  // trailing bytes sit after the IEND chunk, which every PNG decoder ignores,
  // so the image still decodes.
  const out = new Uint8Array(bytes.length + (seed > 0 ? 2 : 0))
  out.set(bytes, 0)
  if (seed > 0) out.set([0x00, seed & 0xff], bytes.length)
  return new Blob([out], { type: 'image/png' })
}

async function createPublicPost(env: any, identity: ReturnType<typeof createTestIdentity>, caption: string, seed = 0, postGroup?: string) {
  const formData = new FormData()
  formData.append('image', makePngBlob(seed), 'card.png')
  formData.append('is_public', '1')
  formData.append('post_caption', caption)
  formData.append('location', 'Testville')
  formData.append('tags', 'anime, test')
  if (postGroup) formData.append('post_group', postGroup)
  const res = await app.request('/api/objects', {
    method: 'POST',
    headers: signRequestHeaders(identity, 'POST', '/api/objects'),
    body: formData,
  }, env)
  expect(res.status).toBe(201)
  const json: any = await res.json()
  expect(json.id).toBeTruthy()
  return json.id as string
}

async function createTextPost(env: any, identity: ReturnType<typeof createTestIdentity>, caption: string, postGroup?: string) {
  const formData = new FormData()
  formData.append('is_public', '1')
  formData.append('post_caption', caption)
  if (postGroup) formData.append('post_group', postGroup)
  const res = await app.request('/api/objects', {
    method: 'POST',
    headers: signRequestHeaders(identity, 'POST', '/api/objects'),
    body: formData,
  }, env)
  expect(res.status).toBe(200)
  const json: any = await res.json()
  expect(json.type).toBe('text')
  return json.id as string
}

describe('Posts API (gMatch feed engagement)', () => {
  let env: Awaited<ReturnType<typeof createMockEnv>>
  let postId: string

  beforeAll(async () => {
    env = await createMockEnv()
    await registerUser(env, alice)
    await registerUser(env, bob)
    await setDisplayName(env, alice, 'Alice Arcade')
    await setDisplayName(env, bob, 'Bob Builder')
    postId = await createPublicPost(env, alice, 'My first public card #anime')
  })

  it('GET /api/posts lists the public post', async () => {
    const res = await app.request('/api/posts', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    expect(res.status).toBe(200)
    const json: any = await res.json()
    expect(Array.isArray(json.posts)).toBe(true)
    expect(json.posts.length).toBeGreaterThanOrEqual(1)
    const post = json.posts.find((p: any) => p.id === postId)
    expect(post).toBeTruthy()
    expect(post.caption).toBe('My first public card #anime')
    expect(post.location).toBe('Testville')
    expect(post.author_name).toBe('Alice Arcade')
    expect(post.is_liked).toBe(false)
  })

  it('a text-only post has no invented media url, and a text sibling is not a media item', async () => {
    const textId = await createTextPost(env, alice, 'only words, no bytes')
    const feed = await app.request('/api/posts?limit=200', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const json: any = await feed.json()
    const post = json.posts.find((p: any) => p.id === textId)
    expect(post).toBeTruthy()
    expect(post.caption).toBe('only words, no bytes')
    expect(post.mime_type).toBe('text/plain')
    expect(post.url).toBeUndefined()
    expect(post.media).toBeUndefined()

    // A grouped media post keeps its picture; the text sibling in the same
    // group must never become a broken image tile in the carousel.
    const imageId = await createPublicPost(env, alice, 'grouped picture', 9, 'mixed-text-group')
    await createTextPost(env, alice, 'grouped words', 'mixed-text-group')
    const groupedFeed = await app.request('/api/posts?limit=200', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const groupedJson: any = await groupedFeed.json()
    const grouped = groupedJson.posts.find((p: any) => p.id === imageId)
    expect(grouped.media).toHaveLength(1)
    expect(grouped.media[0].id).toBe(imageId)

    // A text row WITH a real http URL is a link post: it stays media.
    const linkId = crypto.randomUUID()
    await env.DB.prepare(
      "INSERT INTO Objects (id, owner_id, size_bytes, mime_type, content_url, caption, is_public, post_caption) VALUES (?, ?, 42, 'text/plain', 'https://example.com/card.png', ?, 1, ?)"
    ).bind(linkId, alice.orbitId, 'link post', 'link post').run()
    const linkFeed = await app.request('/api/posts?limit=200', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const linkJson: any = await linkFeed.json()
    const link = linkJson.posts.find((p: any) => p.id === linkId)
    expect(link.url).toBe('https://example.com/card.png')
  })

  it('a text row inserted before the image in a group keeps its media siblings', async () => {
    // The group primary is the earliest row: when that row is text, dropping
    // media on a text-only primary erased every real picture in the group.
    const textId = await createTextPost(env, alice, 'text first in group', 'text-first-group')
    const imageId = await createPublicPost(env, alice, 'image after text', 11, 'text-first-group')

    const feed = await app.request('/api/posts?limit=200', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const json: any = await feed.json()
    const primary = json.posts.find((p: any) => p.id === textId)
    expect(primary).toBeTruthy()
    expect(primary.url).toBeUndefined()
    expect(primary.media).toHaveLength(1)
    expect(primary.media[0].id).toBe(imageId)

    const detail = await app.request(`/api/posts/${textId}`, { headers: authHeaders(bob, 'GET', `/api/posts/${textId}`) }, env)
    const detailJson: any = await detail.json()
    expect(detailJson.media?.map((m: any) => m.id)).toContain(imageId)
  })

  it('POST /api/posts/:id/like increments and marks liked', async () => {
    const res = await app.request(`/api/posts/${postId}/like`, { method: 'POST', headers: authHeaders(bob, 'POST', `/api/posts/${postId}/like`) }, env)
    expect(res.status).toBe(200)
    const json: any = await res.json()
    expect(json.liked).toBe(true)
    expect(json.like_count).toBe(1)

    const feed = await app.request('/api/posts', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    const post = feedJson.posts.find((p: any) => p.id === postId)
    expect(post.is_liked).toBe(true)
    expect(post.like_count).toBe(1)
  })

  it('DELETE /api/posts/:id/like is idempotent and decrements', async () => {
    const res = await app.request(`/api/posts/${postId}/like`, { method: 'DELETE', headers: authHeaders(bob, 'DELETE', `/api/posts/${postId}/like`) }, env)
    expect(res.status).toBe(200)
    const json: any = await res.json()
    expect(json.liked).toBe(false)
    expect(json.like_count).toBe(0)

    // Double-unlike stays at 0
    const res2 = await app.request(`/api/posts/${postId}/like`, { method: 'DELETE', headers: authHeaders(bob, 'DELETE', `/api/posts/${postId}/like`) }, env)
    const json2: any = await res2.json()
    expect(json2.like_count).toBe(0)
  })

  it('save + unsave a post', async () => {
    const save = await app.request(`/api/posts/${postId}/save`, { method: 'POST', headers: authHeaders(bob, 'POST', `/api/posts/${postId}/save`) }, env)
    expect(save.status).toBe(200)
    const saveJson: any = await save.json()
    expect(saveJson.saved).toBe(true)

    const feed = await app.request('/api/posts', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    expect(feedJson.posts.find((p: any) => p.id === postId).is_saved).toBe(true)

    const unsave = await app.request(`/api/posts/${postId}/save`, { method: 'DELETE', headers: authHeaders(bob, 'DELETE', `/api/posts/${postId}/save`) }, env)
    expect(unsave.status).toBe(200)
  })

  it('GET /api/posts?saved=1 lists exactly the posts the caller saved', async () => {
    // The profile "Saved" tab reads this. Without it the tab is structurally
    // dead: the save writes a row, but nothing can ever list it.
    const env = await createMockEnv()
    await registerUser(env, alice)
    await registerUser(env, bob)
    const savedId = await createPublicPost(env, alice, 'a post bob saves', 1)
    const otherId = await createPublicPost(env, alice, 'a post bob does NOT save', 2)

    const save = await app.request(`/api/posts/${savedId}/save`, { method: 'POST', headers: authHeaders(bob, 'POST', `/api/posts/${savedId}/save`) }, env)
    expect(save.status).toBe(200)

    // The signature covers the PATHNAME only (the server signs
    // `new URL(req.url).pathname`), so the query string is not signed.
    const list = await app.request('/api/posts?saved=1&limit=200&sort=latest', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    expect(list.status).toBe(200)
    const json: any = await list.json()
    const ids = (json.posts || []).map((p: any) => p.id)
    expect(ids).toContain(savedId)
    expect(ids).not.toContain(otherId)

    // Another caller's saved list must not leak into this one.
    const asAlice = await app.request('/api/posts?saved=1&limit=200&sort=latest', { headers: authHeaders(alice, 'GET', '/api/posts') }, env)
    const aliceJson: any = await asAlice.json()
    expect((aliceJson.posts || []).map((p: any) => p.id)).not.toContain(savedId)

    // Un-saving removes it from the list again.
    const unsave = await app.request(`/api/posts/${savedId}/save`, { method: 'DELETE', headers: authHeaders(bob, 'DELETE', `/api/posts/${savedId}/save`) }, env)
    expect(unsave.status).toBe(200)
    const after = await app.request('/api/posts?saved=1&limit=200&sort=latest', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const afterJson: any = await after.json()
    expect((afterJson.posts || []).map((p: any) => p.id)).not.toContain(savedId)
  })

  it('comments: create, list, like, delete', async () => {
    const body = JSON.stringify({ body: 'sick card!' })
    const create = await app.request(`/api/posts/${postId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(bob, 'POST', `/api/posts/${postId}/comments`, body) },
      body,
    }, env)
    expect(create.status).toBe(201)
    const created: any = await create.json()
    expect(created.id).toBeTruthy()

    const list = await app.request(`/api/posts/${postId}/comments`, { headers: authHeaders(bob, 'GET', `/api/posts/${postId}/comments`) }, env)
    const listJson: any = await list.json()
    expect(listJson.length).toBe(1)
    expect(listJson[0].text).toBe('sick card!')
    expect(listJson[0].author_name).toBe('Bob Builder')

    const like = await app.request(`/api/posts/${postId}/comments/${created.id}/like`, {
      method: 'POST',
      headers: authHeaders(alice, 'POST', `/api/posts/${postId}/comments/${created.id}/like`),
    }, env)
    expect(like.status).toBe(200)
    const likeJson: any = await like.json()
    expect(likeJson.like_count).toBe(1)

    const del = await app.request(`/api/posts/${postId}/comments/${created.id}`, { method: 'DELETE', headers: authHeaders(bob, 'DELETE', `/api/posts/${postId}/comments/${created.id}`) }, env)
    expect(del.status).toBe(200)
  })

  it('report a post hides it instantly and feeds the admin queue', async () => {
    const body = JSON.stringify({ category: 'spam', reason: 'fake ad' })
    const res = await app.request(`/api/posts/${postId}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(bob, 'POST', `/api/posts/${postId}/report`, body) },
      body,
    }, env)
    expect(res.status).toBe(201)
    const json: any = await res.json()
    expect(json.ok).toBe(true)
    expect(json.reported).toBe(true)
    expect(json.hidden).toBe(true)

    // Hidden instantly: gone from the feed and the detail route 404s.
    const feed = await app.request('/api/posts', { headers: authHeaders(alice, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    expect(feedJson.posts.find((p: any) => p.id === postId)).toBeUndefined()
    const detail = await app.request(`/api/posts/${postId}`, { headers: authHeaders(bob, 'GET', `/api/posts/${postId}`) }, env)
    expect(detail.status).toBe(404)

    const queued = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM ContentReports WHERE target_type = 'post' AND target_id = ? AND status = 'open'"
    ).bind(postId).first<{ n: number }>()
    expect(Number(queued?.n || 0)).toBe(1)
  })

  it('non-owner cannot delete a post', async () => {
    const res = await app.request(`/api/posts/${postId}`, { method: 'DELETE', headers: authHeaders(bob, 'DELETE', `/api/posts/${postId}`) }, env)
    expect(res.status).toBe(403)
  })

  it('owner can delete a post', async () => {
    const res = await app.request(`/api/posts/${postId}`, { method: 'DELETE', headers: authHeaders(alice, 'DELETE', `/api/posts/${postId}`) }, env)
    expect(res.status).toBe(200)

    const feed = await app.request('/api/posts', { headers: authHeaders(alice, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    expect(feedJson.posts.find((p: any) => p.id === postId)).toBeUndefined()
  })

  it('a deleted post is GONE FOR GOOD: the row is removed and no read path lists it', async () => {
    // The durable proof. The feed query is not enough: the row can be hidden
    // from a read path and still sit in the table, where the next snapshot or
    // the profile query brings it back.
    const id = await createPublicPost(env, alice, 'An old post that must stay deleted')

    const before = await env.DB.prepare('SELECT id FROM Objects WHERE id = ?').bind(id).first<{ id: string }>()
    expect(before?.id).toBe(id)

    const del = await app.request(`/api/posts/${id}`, { method: 'DELETE', headers: authHeaders(alice, 'DELETE', `/api/posts/${id}`) }, env)
    expect(del.status).toBe(200)

    // 1. The row itself is gone.
    const after = await env.DB.prepare('SELECT id FROM Objects WHERE id = ?').bind(id).first<{ id: string }>()
    expect(after).toBeFalsy()

    // 2. The public feed does not list it.
    const feed = await app.request('/api/posts', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    expect(feedJson.posts.find((p: any) => p.id === id)).toBeUndefined()

    // 3. The PROFILE query does not list it — this is the path the own profile
    //    uses, and it is the one that used to keep showing deleted posts.
    //    The signature covers the PATHNAME only (the server signs
    //    `new URL(req.url).pathname`), so the query string is not signed.
    const profile = await app.request(`/api/posts?author_id=${alice.orbitId}&limit=200&sort=latest`, { headers: authHeaders(alice, 'GET', '/api/posts') }, env)
    const profileJson: any = await profile.json()
    expect(profileJson.posts.find((p: any) => p.id === id)).toBeUndefined()

    // 4. The detail route 404s.
    const detail = await app.request(`/api/posts/${id}`, { headers: authHeaders(alice, 'GET', `/api/posts/${id}`) }, env)
    expect(detail.status).toBe(404)

    // 5. Deleting it again is still the goal state, not a failure.
    const again = await app.request(`/api/posts/${id}`, { method: 'DELETE', headers: authHeaders(alice, 'DELETE', `/api/posts/${id}`) }, env)
    expect(again.status).toBe(404)
  })
})

describe('Editing a post caption (PATCH /api/posts/:id)', () => {
  let env: Awaited<ReturnType<typeof createMockEnv>>
  let postId: string

  beforeAll(async () => {
    env = await createMockEnv()
    await registerUser(env, alice)
    await registerUser(env, bob)
    await setDisplayName(env, alice, 'Alice Arcade')
    postId = await createPublicPost(env, alice, 'the original caption')
  })

  async function patch(caption: unknown, identity = alice) {
    const body = JSON.stringify({ caption })
    return app.request(`/api/posts/${postId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders(identity, 'PATCH', `/api/posts/${postId}`, body) },
      body,
    }, env)
  }

  it('the owner can edit the caption and the feed shows the new one', async () => {
    const res = await patch('the EDITED caption')
    expect(res.status).toBe(200)
    const json: any = await res.json()
    expect(json.success).toBe(true)
    expect(json.caption).toBe('the EDITED caption')

    const feed = await app.request('/api/posts', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    const post = feedJson.posts.find((p: any) => p.id === postId)
    expect(post.caption).toBe('the EDITED caption')
  })

  it('a NON-owner cannot edit the caption', async () => {
    const res = await patch('hijacked', bob)
    expect(res.status).toBe(403)

    const feed = await app.request('/api/posts', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    expect(feedJson.posts.find((p: any) => p.id === postId).caption).toBe('the EDITED caption')
  })

  it('editing a post that does not exist is a 404', async () => {
    const body = JSON.stringify({ caption: 'nope' })
    const res = await app.request('/api/posts/does-not-exist', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders(alice, 'PATCH', '/api/posts/does-not-exist', body) },
      body,
    }, env)
    expect(res.status).toBe(404)
  })

  it('rejects a caption that is not a string', async () => {
    const res = await patch(42)
    expect(res.status).toBe(400)
  })

  it('rejects an absurdly long caption', async () => {
    const res = await patch('x'.repeat(2001))
    expect(res.status).toBe(400)
  })

  it('an empty caption CLEARS the text (it does not fall back to the old one)', async () => {
    const res = await patch('   ')
    expect(res.status).toBe(200)
    // The API serializes an empty caption as null (a caption is text or
    // absent) — the point is that the OLD text does not come back.
    const json: any = await res.json()
    expect(json.caption).toBeNull()
    const feed = await app.request('/api/posts', { headers: authHeaders(bob, 'GET', '/api/posts') }, env)
    const feedJson: any = await feed.json()
    expect(feedJson.posts.find((p: any) => p.id === postId).caption).toBeNull()
  })
})

describe('Report abuse prevention', () => {
  let env: Awaited<ReturnType<typeof createMockEnv>>
  let postId: string
  const reporter = createTestIdentity()
  const reporter2 = createTestIdentity()
  const owner = createTestIdentity()

  beforeAll(async () => {
    env = await createMockEnv()
    await registerUser(env, owner)
    await registerUser(env, reporter)
    await registerUser(env, reporter2)
    postId = await createPublicPost(env, owner, 'report me')
  })

  it('dedupes repeated reports from the same reporter', async () => {
    const body = JSON.stringify({ category: 'spam', reason: 'spam' })
    const first = await app.request(`/api/posts/${postId}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(reporter, 'POST', `/api/posts/${postId}/report`, body) },
      body,
    }, env)
    const firstJson: any = await first.json()
    expect(firstJson.reported).toBe(true)
    expect(firstJson.hidden).toBe(true)

    // Same reporter repeating is a no-op — no new queue rows.
    for (let i = 0; i < 5; i++) {
      const res = await app.request(`/api/posts/${postId}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders(reporter, 'POST', `/api/posts/${postId}/report`, body) },
        body,
      }, env)
      const json: any = await res.json()
      expect(json.reported).toBe(false)
    }

    // A second reporter queues a new report.
    const other = await app.request(`/api/posts/${postId}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(reporter2, 'POST', `/api/posts/${postId}/report`, body) },
      body,
    }, env)
    const otherJson: any = await other.json()
    expect(otherJson.reported).toBe(true)

    const total = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM ContentReports WHERE target_type = 'post' AND target_id = ?"
    ).bind(postId).first<{ n: number }>()
    expect(Number(total?.n || 0)).toBe(2)
  })
})

describe('Follows API', () => {
  let env: Awaited<ReturnType<typeof createMockEnv>>

  beforeAll(async () => {
    env = await createMockEnv()
    await registerUser(env, alice)
    await registerUser(env, bob)
  })

  it('POST /api/users/:id/follow adds a follower', async () => {
    const res = await app.request(`/api/users/${bob.orbitId}/follow`, { method: 'POST', headers: authHeaders(alice, 'POST', `/api/users/${bob.orbitId}/follow`) }, env)
    expect(res.status).toBe(200)
    const json: any = await res.json()
    expect(json.following).toBe(true)
  })

  it('cannot follow yourself', async () => {
    const res = await app.request(`/api/users/${alice.orbitId}/follow`, { method: 'POST', headers: authHeaders(alice, 'POST', `/api/users/${alice.orbitId}/follow`) }, env)
    expect(res.status).toBe(400)
  })

  it('GET followers and following lists', async () => {
    const followers = await app.request(`/api/users/${bob.orbitId}/followers`, { headers: authHeaders(alice, 'GET', `/api/users/${bob.orbitId}/followers`) }, env)
    const followersJson: any = await followers.json()
    expect(followersJson.some((f: any) => f.id === alice.orbitId)).toBe(true)

    const following = await app.request(`/api/users/${alice.orbitId}/following`, { headers: authHeaders(alice, 'GET', `/api/users/${alice.orbitId}/following`) }, env)
    const followingJson: any = await following.json()
    expect(followingJson.some((f: any) => f.id === bob.orbitId)).toBe(true)
  })

  it('DELETE /api/users/:id/follow unfollows', async () => {
    const res = await app.request(`/api/users/${bob.orbitId}/follow`, { method: 'DELETE', headers: authHeaders(alice, 'DELETE', `/api/users/${bob.orbitId}/follow`) }, env)
    expect(res.status).toBe(200)
    const json: any = await res.json()
    expect(json.following).toBe(false)

    const following = await app.request(`/api/users/${alice.orbitId}/following`, { headers: authHeaders(alice, 'GET', `/api/users/${alice.orbitId}/following`) }, env)
    const followingJson: any = await following.json()
    expect(followingJson.some((f: any) => f.id === bob.orbitId)).toBe(false)
  })
})

describe('Post vs Card separation', () => {
  let env: Awaited<ReturnType<typeof createMockEnv>>

  beforeAll(async () => {
    env = await createMockEnv()
    await registerUser(env, alice)
  })

  it('creating a public post does not appear in /api/inbox or /api/cards', async () => {
    const pubPostId = await createPublicPost(env, alice, 'Clean post test')

    // 1. Post is in the public feed
    const feedRes = await app.request('/api/posts', { headers: authHeaders(alice, 'GET', '/api/posts') }, env)
    expect(feedRes.status).toBe(200)
    const feedJson: any = await feedRes.json()
    expect(feedJson.posts.some((p: any) => p.id === pubPostId)).toBe(true)

    // 2. Post is NOT in /api/inbox (which is for private cards/items)
    const inboxRes = await app.request('/api/inbox', { headers: authHeaders(alice, 'GET', '/api/inbox') }, env)
    expect(inboxRes.status).toBe(200)
    const inboxJson: any = await inboxRes.json()
    expect(inboxJson.some((item: any) => item.id === pubPostId)).toBe(false)

    // 3. Post is NOT in /api/cards collection
    const cardsRes = await app.request('/api/cards', { headers: authHeaders(alice, 'GET', '/api/cards') }, env)
    expect(cardsRes.status).toBe(200)
    const cardsJson: any = await cardsRes.json()
    expect(cardsJson.cards.some((c: any) => c.mediaObjectId === pubPostId)).toBe(false)
  })
})

it('names a nameless post author with the generated fallback, never "Unknown User"', async () => {
  const namelessEnv = await createMockEnv()
  await registerUser(namelessEnv, bob) // no setDisplayName call
  const pid = await createPublicPost(namelessEnv, bob, 'no name here')
  const res = await app.request('/api/posts', {
    headers: authHeaders(bob, 'GET', '/api/posts'),
  }, namelessEnv)
  const json: any = await res.json()
  const post = json.posts.find((p: any) => p.id === pid)
  expect(post).toBeTruthy()
  expect(post.author_name).not.toBe('Unknown User')
  expect(post.author_name).toMatch(/^User_/)
})

describe('Post Likers', () => {
  it('records likes and returns list of likers via GET /api/posts/:id/likers', async () => {
    const env = await createMockEnv()
    await registerUser(env, alice)
    await setDisplayName(env, alice, 'Alice In Wonderland')
    await registerUser(env, bob)
    await setDisplayName(env, bob, 'Bob The Builder')

    const postId = await createPublicPost(env, alice, 'Likers test post')

    // Alice likes it
    const likeResAlice = await app.request(`/api/posts/${postId}/like`, {
      method: 'POST',
      headers: authHeaders(alice, 'POST', `/api/posts/${postId}/like`),
    }, env)
    expect(likeResAlice.status).toBe(200)

    // Bob likes it
    const likeResBob = await app.request(`/api/posts/${postId}/like`, {
      method: 'POST',
      headers: authHeaders(bob, 'POST', `/api/posts/${postId}/like`),
    }, env)
    expect(likeResBob.status).toBe(200)

    // Query likers
    const likersRes = await app.request(`/api/posts/${postId}/likers`, {
      headers: authHeaders(bob, 'GET', `/api/posts/${postId}/likers`),
    }, env)
    expect(likersRes.status).toBe(200)
    const likersJson: any = await likersRes.json()
    expect(likersJson.likers).toHaveLength(2)
    const bobLiker = likersJson.likers.find((l: any) => l.user_id === bob.orbitId)
    const aliceLiker = likersJson.likers.find((l: any) => l.user_id === alice.orbitId)
    expect(bobLiker).toBeDefined()
    expect(bobLiker.display_name).toBe('Bob The Builder')
    expect(aliceLiker).toBeDefined()
    expect(aliceLiker.display_name).toBe('Alice In Wonderland')

    // Bob unlikes
    const unlikeRes = await app.request(`/api/posts/${postId}/like`, {
      method: 'DELETE',
      headers: authHeaders(bob, 'DELETE', `/api/posts/${postId}/like`),
    }, env)
    expect(unlikeRes.status).toBe(200)

    // Query likers again
    const likersResAfter = await app.request(`/api/posts/${postId}/likers`, {
      headers: authHeaders(alice, 'GET', `/api/posts/${postId}/likers`),
    }, env)
    const likersJsonAfter: any = await likersResAfter.json()
    expect(likersJsonAfter.likers).toHaveLength(1)
    expect(likersJsonAfter.likers[0].user_id).toBe(alice.orbitId)
  })
})

