"use client";

import type { DuelState } from '../../services/duelEngine'
import type { OrbitObject } from '@orbit/shared'
import { generateFallbackName } from '@orbit/shared'
import { useState } from 'react'

export interface DuelPanelProps {
  duels: Record<string, DuelState>
  selfId: string
  myCards: OrbitObject[]
  onPlayCard: (matchId: string, card: { ref: string; value: number }) => void
  onReveal: (matchId: string) => void
}

/** Compact distributed-duel panel: round, wins, and the host's reveal. */
export function DuelPanel({ duels, selfId, myCards, onPlayCard, onReveal }: DuelPanelProps) {
  const list = Object.values(duels)
  const [selectedId, setSelectedId] = useState(myCards[0]?.id ?? '')
  const selected = myCards.find((c) => c.id === selectedId) ?? myCards[0]
  if (list.length === 0) return null
  return (
    <div className="rounded-lg border border-edge bg-glass-w5 p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-2xs font-medium uppercase tracking-wider text-retro-muted">Distributed duels</div>
        {myCards.length > 0 && (
          <select
            aria-label="Card to play"
            value={selected?.id ?? ''}
            onChange={(e) => setSelectedId(e.target.value)}
            className="text-2xs bg-surface-raised text-retro-fg rounded px-1 py-0.5 border border-edge"
          >
            {myCards.slice(0, 20).map((c) => (
              <option key={c.id} value={c.id}>{c.id.slice(0, 8)}</option>
            ))}
          </select>
        )}
      </div>
      {list.map((d) => {
        const isHost = d.hostId === selfId
        const opp = isHost ? d.guestId : d.hostId
        const myCard = d.cards[isHost ? 'host' : 'guest']
        const bothIn = !!d.cards.host && !!d.cards.guest
        return (
          <div key={d.matchId} className="rounded-md border border-edge bg-surface-raised p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-retro-fg truncate">vs {generateFallbackName(opp)}</span>
              <span className="text-2xs text-retro-muted shrink-0">R{d.round}/{d.maxRounds} · {d.wins.host}-{d.wins.guest}</span>
            </div>
            {d.phase === 'result' ? (
              <div className="text-2xs text-retro-accent">{d.winner === 'draw' ? 'Draw' : d.winner === (isHost ? 'host' : 'guest') ? 'You win' : 'You lose'}</div>
            ) : !myCard && selected ? (
              <button
                type="button"
                onClick={() => onPlayCard(d.matchId, {
                  ref: selected.id,
                  value: Math.max(0, (selected as { value?: number }).value ?? (selected as { score?: number }).score ?? selected.gacha_downloads_count ?? 0),
                })}
                className="px-2 py-0.5 text-2xs font-medium bg-retro-accent text-retro-accent-text rounded cursor-pointer"
              >
                Play card
              </button>
            ) : isHost && bothIn ? (
              <button
                type="button"
                onClick={() => onReveal(d.matchId)}
                className="px-2 py-0.5 text-2xs font-medium bg-surface-interactive text-retro-fg rounded cursor-pointer"
              >
                Reveal
              </button>
            ) : (
              <div className="text-2xs text-retro-muted">{myCard ? 'Waiting for opponent' : 'No card'}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}