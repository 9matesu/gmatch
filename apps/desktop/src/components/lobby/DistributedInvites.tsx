"use client";

import type { GameInviteState, GameMatch } from '../../services/distributedArena'
import { generateFallbackName } from '@orbit/shared'

export interface DistributedInvitesProps {
  state: GameInviteState
  matches: GameMatch[]
  onAccept: (fromId: string, inviteId: string) => void
}

/**
 * Compact strip for distributed duel invites and matches. Accepting an invite
 * publishes a signed `game.match`; both peers then see the duel here. The point
 * is that a peer on another node is a real challenge, not a silent 409.
 */
export function DistributedInvites({ state, matches, onAccept }: DistributedInvitesProps) {
  // An invite that already became a match must not linger with an Accept button.
  const matched = new Set(matches.map((m) => m.inviteId))
  const incoming = state.incoming.filter((i) => !matched.has(i.id))
  const outgoing = state.outgoing.filter((i) => !matched.has(i.id))
  if (incoming.length === 0 && outgoing.length === 0 && matches.length === 0) return null
  return (
    <div className="rounded-lg border border-edge bg-glass-w5 p-2.5 space-y-1.5">
      <div className="text-2xs font-medium uppercase tracking-wider text-retro-muted">Distributed duels</div>
      {incoming.map((inv) => (
        <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-retro-fg truncate">{generateFallbackName(inv.from)} challenged you</span>
          <button
            type="button"
            onClick={() => onAccept(inv.from, inv.id)}
            className="px-2 py-0.5 text-2xs font-medium bg-retro-accent text-retro-accent-text rounded shrink-0 cursor-pointer"
          >
            Accept
          </button>
        </div>
      ))}
      {outgoing.map((inv) => (
        <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-retro-muted truncate">Waiting on {generateFallbackName(inv.to)}</span>
          <span className="text-2xs text-retro-muted shrink-0">Sent</span>
        </div>
      ))}
      {matches.map((m) => (
        <div key={m.id} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-retro-accent truncate">Duel vs {generateFallbackName(m.opponentId)}</span>
          <span className="text-2xs text-retro-muted shrink-0">Phase 2</span>
        </div>
      ))}
    </div>
  )
}