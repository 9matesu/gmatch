"use client";

import type { GameInviteState } from '../../services/distributedArena'
import { generateFallbackName } from '@orbit/shared'

/**
 * Compact strip for distributed duel invites. Read-only for now: accepting a
 * distributed invite creates the match in phase 2. The point is that a peer on
 * another node is visible as a real challenge, not a silent 409.
 */
export function DistributedInvites({ state }: { state: GameInviteState }) {
  if (state.incoming.length === 0 && state.outgoing.length === 0) return null
  return (
    <div className="rounded-lg border border-edge bg-glass-w5 p-2.5 space-y-1.5">
      <div className="text-2xs font-medium uppercase tracking-wider text-retro-muted">Distributed duels</div>
      {state.incoming.map((inv) => (
        <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-retro-fg truncate">{generateFallbackName(inv.from)} challenged you</span>
          <span className="text-2xs text-retro-accent shrink-0">Accept in phase 2</span>
        </div>
      ))}
      {state.outgoing.map((inv) => (
        <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-retro-muted truncate">Waiting on {generateFallbackName(inv.to)}</span>
          <span className="text-2xs text-retro-muted shrink-0">Sent</span>
        </div>
      ))}
    </div>
  )
}
