/**
 * Distributed arena projection: invites folded from the accepted operation log.
 *
 * A `game.invite` op is the first block of the cross-node arena. Two peers on
 * different nodes exchange invites as signed operations over the mesh; each
 * side projects the log into incoming/outgoing invites. No node row is needed.
 */
import type { SocialOperation } from '@orbit/protocol'

export interface GameInvite {
  /** The invite operation id (stable key). */
  id: string
  from: string
  to: string
  createdAt: number
}

export interface GameInviteState {
  incoming: GameInvite[]
  outgoing: GameInvite[]
}

const EMPTY: GameInviteState = { incoming: [], outgoing: [] }

/** Fold accepted `game.invite` ops into the invites around one identity. */
export function projectGameInvites(
  entries: readonly { record: unknown }[],
  selfId: string | null | undefined,
): GameInviteState {
  if (!selfId) return EMPTY
  const incoming: GameInvite[] = []
  const outgoing: GameInvite[] = []
  for (const entry of entries) {
    const op = entry.record as Partial<SocialOperation> | null
    if (!op || typeof op !== 'object' || op.type !== 'game.invite') continue
    const payload = op.payload as { targetId?: unknown } | undefined
    const targetId = payload?.targetId
    if (typeof targetId !== 'string' || !op.operationId || typeof op.actorId !== 'string') continue
    const invite: GameInvite = { id: op.operationId, from: op.actorId, to: targetId, createdAt: op.createdAt ?? 0 }
    if (op.actorId === selfId) outgoing.push(invite)
    else if (targetId === selfId) incoming.push(invite)
  }
  return { incoming, outgoing }
}