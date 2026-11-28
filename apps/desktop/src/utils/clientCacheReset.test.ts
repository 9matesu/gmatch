import { describe, expect, it } from 'vitest'
import { resetClientSocialCaches } from './clientCacheReset'

const MARKER = 'gmatch.social_cache_reset.v1'

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    removeItem: (k: string) => { map.delete(k) },
    setItem: (k: string, v: string) => { map.set(k, v) },
  }
}

const CACHES = [
  'gmatch.feed.snapshot.v1:self',
  'gmatch.feed.snapshot.v1:w_ab12cd34',
  'orbit_p2p_known_peers',
  'orbit_p2p_known_peers::w_ab12cd34',
  'gmatch.name_directory_v1',
  'gmatch.name_directory_dm_v1',
  'gmatch.peer_nodes_v1',
  'gmatch.known_nodes_v1',
  'gmatch.meshLabels.v1',
  'orbit_node_directory_v1',
  'orbit_node_directory_v1:http://friend:8790',
  'orbit_cached_stories',
]

const KEEP = [
  'gmatch.save.v1',
  'gmatch.save.v1.backup',
  'orbit_identity',
  'orbit_display_name',
  'orbit_tags',
  'orbit_bio',
  'orbit_website',
  'gmatch_deleted_posts_v1',
  'gmatch_post_outbox_v1',
  'gmatch.settings.v1',
  'gmatch.last_dm_peer_v1',
]

function seeded() {
  return fakeStorage(Object.fromEntries([...CACHES, ...KEEP].map((key) => [key, 'x'])))
}

describe('resetClientSocialCaches', () => {
  it('sweeps only feed/peer caches, including every world suffix', () => {
    const storage = seeded()
    expect(resetClientSocialCaches(storage)).toBe(true)
    for (const key of CACHES) expect(storage.map.has(key), key).toBe(false)
    for (const key of KEEP) expect(storage.map.get(key), key).toBe('x')
    expect(storage.getItem(MARKER)).toBe('1')
  })

  it('runs once per version', () => {
    const storage = seeded()
    expect(resetClientSocialCaches(storage)).toBe(true)
    storage.setItem('gmatch.feed.snapshot.v1:later', 'fresh')
    expect(resetClientSocialCaches(storage)).toBe(false)
    expect(storage.getItem('gmatch.feed.snapshot.v1:later')).toBe('fresh')
  })

  it('does not mark a sweep that failed', () => {
    const storage = seeded()
    storage.removeItem = (key) => {
      if (key === 'orbit_cached_stories') throw new Error('quota')
      storage.map.delete(key)
    }
    expect(resetClientSocialCaches(storage)).toBe(false)
    expect(storage.getItem(MARKER)).toBeNull()
  })
})
