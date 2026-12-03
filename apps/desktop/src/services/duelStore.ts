/**
 * Local durable store for distributed duels + the deterministic apply step.
 *
 * Both peers run the same pure engine over the same sealed `duel_card` /
 * `duel_reveal` frames, so the state converges without a shared DB. The store
 * is per identity (localStorage), keyed by match id.
 */
import type { DuelDmBody } from '../utils/mail-dm'
import { playCard, revealRound, type DuelState } from './duelEngine'

const KEY = 'gmatch.duel.v1'

type DuelMap = Record<string, DuelState>

function read(): DuelMap {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed as DuelMap : {}
  } catch {
    return {}
  }
}

function write(map: DuelMap): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(map))
  } catch { /* quota: the match is session-only */ }
}

export function loadDuels(): DuelMap {
  return read()
}

export function saveDuel(state: DuelState): void {
  const map = read()
  map[state.matchId] = state
  write(map)
}

/** Apply one sealed duel frame to the local state. Returns the new state. */
export function applyDuelBody(state: DuelState, senderId: string, body: DuelDmBody): DuelState {
  if (body.m !== state.matchId) return state
  if (body.k === 'duel_card') return playCard(state, senderId, { ref: body.ref, value: body.value })
  return revealRound(state, senderId)
}