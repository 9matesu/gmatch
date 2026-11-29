"use client";

import { useMemo } from 'react'
import type { FeedingMatch, FeedingScore } from '../../../game/feedingChallenge'
import { CHROME, COLOR, GAP, MONO, TYPE, WEIGHT, classes } from '../../../ui/styles'

export interface FeedingChallengeScoreboardProps {
  matches: FeedingMatch[]
  tally: FeedingScore
  /** When opened from a thread, keep the history to that peer. */
  peerId?: string | null
}

/** W/L only — no pts, g$ or shards (SPEC §2). Each row is one replica's own
 *  score, already perspective-corrected by `scoreFor` in the core reducer. */
export function FeedingChallengeScoreboard({ matches, tally, peerId }: FeedingChallengeScoreboardProps) {
  const history = useMemo(() => {
    const byPeer = new Map<string, FeedingMatch[]>()
    for (const match of matches) {
      if (peerId && match.peerId !== peerId) continue
      const rows = byPeer.get(match.peerId) ?? []
      rows.push(match)
      byPeer.set(match.peerId, rows)
    }
    return [...byPeer.entries()].slice(0, 4).map(([id, rows]) => ({
      id,
      rows: rows.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6),
    }))
  }, [matches, peerId])

  return (
    <section aria-label="Feeding record" className={classes(CHROME.tile, 'shrink-0 space-y-2 p-3')}>
      <div className={classes('flex items-center justify-between', GAP[2])}>
        <span className={CHROME.headerTitle}>Record</span>
        <div className={classes('flex items-center', GAP[2])}>
          <span
            key={`w-${tally.wins}`}
            title="Wins"
            aria-label="Wins"
            className={classes(MONO, TYPE.base, WEIGHT.bold, 'text-success-fg', 'animate-[gg-gacha-reveal_180ms_ease-out_both] motion-reduce:animate-none')}
          >
            {tally.wins}
          </span>
          <span aria-hidden="true" className={COLOR.muted}>/</span>
          <span
            key={`l-${tally.losses}`}
            title="Losses"
            aria-label="Losses"
            className={classes(MONO, TYPE.base, WEIGHT.bold, 'text-danger-fg', 'animate-[gg-gacha-reveal_180ms_ease-out_both] motion-reduce:animate-none')}
          >
            {tally.losses}
          </span>
        </div>
      </div>
      {history.length > 0 && (
        <ul className={classes('space-y-1', GAP[1])}>
          {history.map(({ id, rows }) => (
            <li key={id} className="space-y-0.5">
              {rows.map((match) => (
                <div key={match.id} className={classes('flex items-center justify-between', CHROME.metaMono)}>
                  <span className={MONO}>R{match.round}</span>
                  <span className={MONO}>W{match.wins} L{match.losses}</span>
                  <span className={MONO}>
                    {match.phase === 'finished' ? (match.wins > match.losses ? 'Win' : 'Loss') : 'Live'}
                  </span>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
