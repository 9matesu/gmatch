import { useEffect, useRef, useState } from 'react'
import type { FeedingMatch } from '../../../game/feedingChallenge'
import { PEER_MEDIA_TIMEOUT_MS, resolveContentAddressedMedia } from '../../../utils/contentAddressedMedia'
import { registerLocalObject } from '../../../utils/p2pSwarm'

export type FeedingMediaStatus = 'loading' | 'ready' | 'failed'
export interface FeedingMediaState {
  crop: FeedingMediaStatus
  full: FeedingMediaStatus
}

/**
 * One content address -> verified bytes in THIS replica. The guest's stage
 * reads local bytes only, so the picture must be fetched through the same
 * ladder a peer post uses before it is registered and shown. The ladder hashes
 * every candidate (local or swarm) against the address: wrong bytes are a miss
 * and are never registered.
 */
export async function ensureFeedingMedia(hash: string | undefined): Promise<boolean> {
  if (!hash) return false
  const blob = await resolveContentAddressedMedia(null, hash, { timeoutMs: PEER_MEDIA_TIMEOUT_MS })
  if (!blob) return false
  registerLocalObject(hash, blob)
  return true
}

/**
 * The guest accepts first and receives the hashes with the crop. Fetch both as
 * soon as they arrive; the verdict and the first rejection then read the same
 * registered bytes, with no re-hash flicker over a picture we already hold.
 * A status, never an optimistic URL: "No preview" only follows a real miss.
 */
export function useFeedingMedia(match: FeedingMatch): FeedingMediaState {
  const [state, setState] = useState<FeedingMediaState>({ crop: 'loading', full: 'loading' })
  const attempted = useRef<string | null>(null)
  const hashes = `${match.id}|${match.cropHash ?? ''}|${match.fullHash ?? ''}`
  useEffect(() => {
    if (attempted.current === hashes) return
    attempted.current = hashes
    let live = true
    setState({ crop: 'loading', full: 'loading' })
    void (async () => {
      const crop: FeedingMediaStatus = match.cropHash
        ? await ensureFeedingMedia(match.cropHash) ? 'ready' : 'failed'
        : 'ready'
      const full: FeedingMediaStatus = match.fullHash
        ? await ensureFeedingMedia(match.fullHash) ? 'ready' : 'failed'
        : 'ready'
      if (live) setState({ crop, full })
    })()
    return () => { live = false }
  }, [hashes, match.cropHash, match.fullHash])
  return state
}
