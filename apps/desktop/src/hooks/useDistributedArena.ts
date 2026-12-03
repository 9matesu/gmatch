"use client";

import { useCallback } from 'react'
import type { OrbitIdentityLike } from '../utils/api'
import { usePeerProjection } from './usePeerProjection'
import { projectGameInvites, projectGameMatches, type GameInviteState, type GameMatch } from '../services/distributedArena'
import { publishGameInvite, publishGameMatch } from '../services/socialInteraction'
import { sharedSocialOperationLog } from '../services/socialOperationLog'

const EMPTY: GameInviteState = { incoming: [], outgoing: [] }

/**
 * The distributed arena read/write seam. Invites and matches are signed
 * operations, so two peers on different nodes exchange them over the mesh with
 * no node row.
 */
export function useDistributedArena(identity: OrbitIdentityLike | null) {
  const invites = usePeerProjection<GameInviteState>(
    (entries) => projectGameInvites(entries, identity?.orbitId),
    identity?.orbitId,
    EMPTY,
  )
  const matches = usePeerProjection<GameMatch[]>(
    (entries) => projectGameMatches(entries, identity?.orbitId),
    identity?.orbitId,
    [],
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

  const acceptInvite = useCallback(async (fromId: string, inviteId: string): Promise<{ ok: boolean; error?: string }> => {
    if (!identity) return { ok: false, error: 'Not signed in' }
    try {
      await publishGameMatch(identity, fromId, inviteId, sharedSocialOperationLog())
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Could not start the duel' }
    }
  }, [identity])

  return { incoming: invites.incoming, outgoing: invites.outgoing, matches, sendInvite, acceptInvite }
}