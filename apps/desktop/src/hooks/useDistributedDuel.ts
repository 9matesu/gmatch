"use client";

import { useCallback, useEffect, useState } from 'react'
import type { OrbitIdentityLike } from '../utils/api'
import type { DuelDmBody } from '../utils/mail-dm'
import { applyDuelBody, loadDuels, saveDuel } from '../services/duelStore'
import { playCard as enginePlayCard, revealRound, createDuel, type DuelCard, type DuelState } from '../services/duelEngine'
import type { GameMatch } from '../services/distributedArena'

type DuelMap = Record<string, DuelState>
const uid = () => crypto.randomUUID()

/**
 * Distributed duel controller. Both peers run the same pure engine over the
 * same sealed frames; the host reveals rounds. No node row is involved.
 */
export function useDistributedDuel(
  identity: OrbitIdentityLike | null,
  sendDuel: (peerId: string, body: DuelDmBody) => Promise<boolean>,
  matches: GameMatch[] = [],
) {
  const [duels, setDuels] = useState<DuelMap>(() => loadDuels())

  // A projected game.match becomes a local DuelState (host = the match author).
  useEffect(() => {
    if (!identity) return
    setDuels((prev) => {
      let changed = false
      const next = { ...prev }
      for (const m of matches) {
        if (next[m.id]) continue
        const opp = m.hostId === identity.orbitId ? m.opponentId : m.hostId
        next[m.id] = createDuel(m.id, m.hostId, opp)
        saveDuel(next[m.id])
        changed = true
      }
      return changed ? next : prev
    })
  }, [matches, identity])

  const onDuel = useCallback((peerId: string, body: DuelDmBody) => {
    setDuels((prev) => {
      const state = prev[body.m]
      if (!state) return prev
      const next = applyDuelBody(state, peerId, body)
      if (next === state) return prev
      saveDuel(next)
      return { ...prev, [next.matchId]: next }
    })
  }, [])

  // Inbound frames arrive from useCourierDms via a window event (avoids a
  // circular prop chain App -> courier -> hook).
  useEffect(() => {
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<{ peerId: string; body: DuelDmBody }>).detail
      if (d?.body) onDuel(d.peerId, d.body)
    }
    window.addEventListener('gmatch:duel-in', onEvent)
    return () => window.removeEventListener('gmatch:duel-in', onEvent)
  }, [onDuel])

  const playCard = useCallback(async (matchId: string, card: DuelCard) => {
    const state = duels[matchId]
    if (!state || !identity) return
    const next = enginePlayCard(state, identity.orbitId, card)
    if (next === state) return
    saveDuel(next)
    setDuels((p) => ({ ...p, [matchId]: next }))
    const opp = state.hostId === identity.orbitId ? state.guestId : state.hostId
    await sendDuel(opp, { k: 'duel_card', id: uid(), m: matchId, t: uid(), r: state.round, ref: card.ref, value: card.value })
  }, [duels, identity, sendDuel])

  const reveal = useCallback(async (matchId: string) => {
    const state = duels[matchId]
    if (!state || !identity || state.hostId !== identity.orbitId) return
    const next = revealRound(state, identity.orbitId)
    if (next === state) return
    saveDuel(next)
    setDuels((p) => ({ ...p, [matchId]: next }))
    await sendDuel(state.guestId, { k: 'duel_reveal', id: uid(), m: matchId, t: uid(), r: state.round })
  }, [duels, identity, sendDuel])

  return { duels, onDuel, playCard, reveal }
}