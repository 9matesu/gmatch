"use client";

import { useCallback } from 'react'
import type { OrbitIdentityLike } from '../utils/api'
import { usePeerProjection } from './usePeerProjection'
import { projectGameInvites, type GameInviteState } from '../services/distributedArena'
import { publishGameInvite } from '../services/socialInteraction'
import { sharedSocialOperationLog } from '../services/socialOperationLog'

const EMPTY: GameInviteState = { incoming: [], outgoing: [] }

/**
 * The distributed arena read/write seam. Invites are signed operations, so two
 * peers on different nodes exchange them over the mesh with no node row.
 */
export function useDistributedArena(identity: OrbitIdentityLike | null) {
  const state = usePeerProjection<GameInviteState>(
    (entries) => projectGameInvites(entries, identity?.orbitId),
    identity?.orbitId,
    EMPTY,
  )

  const sendInvite = useCallback(async (targetId: string): Promise<{ ok: boolean; error?: string }> => {
    if (!identity) return { ok: false, error: 'Not signed in' }
    try {
      await publishGameInvite(identity, targetId, sharedSocialOperationLog())
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Invite failed' }
    }
  }, [identity])

  return { incoming: state.incoming, outgoing: state.outgoing, sendInvite }
}