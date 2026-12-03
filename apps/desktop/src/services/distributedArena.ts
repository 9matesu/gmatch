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

export interface GameMatch {
  /** The match operation id. */
  id: string
  /** The player who opened the match (authoritative host). */
  hostId: string
  opponentId: string
  inviteId: string
  createdAt: number
  /** True when an accepted game.end op references this match. */
  ended: boolean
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

/** Fold accepted `game.match` ops into the matches around one identity. */
export function projectGameMatches(
  entries: readonly { record: unknown }[],
  selfId: string | null | undefined,
): GameMatch[] {
  if (!selfId) return []
  const endedInvites = new Set<string>()
  for (const entry of entries) {
    const op = entry.record as Partial<SocialOperation> | null
    if (!op || typeof op !== 'object' || op.type !== 'game.end') continue
    const payload = op.payload as { inviteId?: unknown } | undefined
    if (typeof payload?.inviteId === 'string') endedInvites.add(payload.inviteId)
  }
  const matches: GameMatch[] = []
  for (const entry of entries) {
    const op = entry.record as Partial<SocialOperation> | null
    if (!op || typeof op !== 'object' || op.type !== 'game.match') continue
    const payload = op.payload as { opponentId?: unknown; inviteId?: unknown } | undefined
    const opponentId = payload?.opponentId
    const inviteId = payload?.inviteId
    if (typeof opponentId !== 'string' || typeof inviteId !== 'string' || !op.operationId || typeof op.actorId !== 'string') continue
    if (op.actorId !== selfId && opponentId !== selfId) continue
    matches.push({ id: op.operationId, hostId: op.actorId, opponentId, inviteId, createdAt: op.createdAt ?? 0, ended: endedInvites.has(inviteId) })
  }
  return matches
}