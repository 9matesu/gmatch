/**
 * Does this node host stateful routes?
 *
 * `detectMailMode` answers a different question: it reports whether the
 * legacy `/api/pm` inbox still exists. Every current node — full or blind —
 * answers "courier" there, so mail mode cannot tell a node that hosts matches
 * from one that only forwards sealed envelopes. Chat used to treat the two as
 * the same thing, which is how a game invite ended up as a 404 toast.
 *
 * The probe is a GET on a route only a stateful node mounts. Signed (when an
 * identity is available) a full node answers 200 and the browser console
 * stays clean; unsigned it answers 401/403, which still proves the route is
 * mounted. A 404 or a network failure means we cannot prove it exists, and
 * the UI says so instead of pretending.
 */

import { signRequestHeaders } from './api'
import type { OrbitIdentityLike } from './api'

const CAPABILITY_TTL_MS = 60_000
const cache = new Map<string, { value: boolean; at: number }>()
const inflight = new Map<string, Promise<boolean>>()

function base(url: string): string {
  return url.replace(/\/+$/, '')
}

function live(url: string): boolean | undefined {
  const hit = cache.get(base(url))
  if (!hit) return undefined
  // A node that boots blind can later mount stateful routes; without a TTL a
  // single 404 disabled invites for the whole session.
  if (Date.now() - hit.at > CAPABILITY_TTL_MS) {
    cache.delete(base(url))
    return undefined
  }
  return hit.value
}

export function cachedNodeCapability(url: string): boolean | undefined {
  return live(url)
}

export async function hasStatefulRoutes(
  url: string,
  identity?: OrbitIdentityLike | null,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<boolean> {
  const key = base(url)
  const known = live(url)
  if (known !== undefined) return known
  const ongoing = inflight.get(key)
  if (ongoing) return ongoing
  const p = (async (): Promise<boolean> => {
    try {
      const headers = identity
        ? signRequestHeaders('GET', '/api/lobby/invites', '', identity)
        : undefined
      const res = await fetchImpl(`${key}/api/lobby/invites`, {
        method: 'GET',
        ...(headers ? { headers } : {}),
      }).catch(() => null)
      // 404 = blind courier (route intentionally absent). Anything else means
      // the node mounts stateful gameplay; an auth failure still proves it.
      const value = !!res && res.status !== 404
      cache.set(key, { value, at: Date.now() })
      return value
    } catch {
      return live(url) ?? false
    } finally {
      inflight.delete(key)
    }
  })()
  inflight.set(key, p)
  return p
}

/** test seam */
export function _resetNodeCapabilityCache(): void {
  cache.clear()
  inflight.clear()
}
