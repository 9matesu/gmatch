/**
 * One-time, version-keyed purge of CLIENT caches only. Call at boot BEFORE the
 * first await; nameDirectory loads its map at import time, so a sweep needs a
 * reload for the new maps to take effect (the boot path already reloads).
 *
 * Nothing here touches the idle save, identity/profile fields, outbox,
 * tombstones, seen stamps or any IndexedDB store.
 */
const MARKER = 'gmatch.social_cache_reset.v1'
const MARKED = '1'

/** Prefixes cover every world suffix; exact keys are matched the same way. */
const CACHE_PREFIXES = [
  'gmatch.feed.snapshot.v1:',
  'orbit_p2p_known_peers',
  'gmatch.name_directory_v1',
  'gmatch.name_directory_dm_v1',
  'gmatch.peer_nodes_v1',
  'gmatch.known_nodes_v1',
  'gmatch.meshLabels.v1',
  'orbit_node_directory_v1',
  'orbit_cached_stories',
] as const

type CacheStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem' | 'setItem'>

/** True only when this version swept the caches; false on repeat or failure. */
export function resetClientSocialCaches(storage: CacheStorage = localStorage): boolean {
  if (storage.getItem(MARKER) === MARKED) return false
  const doomed: string[] = []
  for (let i = storage.length - 1; i >= 0; i -= 1) {
    const key = storage.key(i)
    if (key && CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))) doomed.push(key)
  }
  try {
    for (const key of doomed) storage.removeItem(key)
    storage.setItem(MARKER, MARKED)
    return true
  } catch {
    // A partial sweep must be retried on the next boot, so no marker is left.
    return false
  }
}
