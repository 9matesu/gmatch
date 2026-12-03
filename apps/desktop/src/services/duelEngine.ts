/**
 * Distributed duel engine: a pure, deterministic best-of-5 card duel.
 *
 * Both peers play one card per round; the higher card value wins the round;
 * first to 3 round wins takes the match. The engine is pure so the host can
 * run it authoritatively and the guest can mirror the same state from the
 * sealed `duel_state` frames. No clock, no node, no I/O.
 */

export interface DuelCard {
  /** Content hash or object id of the played card. */
  ref: string
  /** Card value (0-100). */
  value: number
}

export type DuelPhase = 'card' | 'reveal' | 'result'
export type DuelSide = 'host' | 'guest'

export interface DuelState {
  matchId: string
  hostId: string
  guestId: string
  round: number
  maxRounds: number
  phase: DuelPhase
  cards: { host?: DuelCard; guest?: DuelCard }
  wins: { host: number; guest: number }
  winner: DuelSide | 'draw' | null
}

export function createDuel(matchId: string, hostId: string, guestId: string, maxRounds = 5): DuelState {
  return {
    matchId, hostId, guestId,
    round: 1, maxRounds,
    phase: 'card',
    cards: {},
    wins: { host: 0, guest: 0 },
    winner: null,
  }
}

function sideOf(state: DuelState, playerId: string): DuelSide | null {
  if (playerId === state.hostId) return 'host'
  if (playerId === state.guestId) return 'guest'
  return null
}

/** Play a card for the given player. Only the card phase accepts plays. */
export function playCard(state: DuelState, playerId: string, card: DuelCard): DuelState {
  if (state.phase !== 'card') return state
  const side = sideOf(state, playerId)
  if (!side) return state
  if (state.cards[side]) return state // one card per player per round
  return { ...state, cards: { ...state.cards, [side]: card } }
}

/** Reveal the round. Host-only; requires both cards. */
export function revealRound(state: DuelState, playerId: string): DuelState {
  if (state.phase !== 'card' || playerId !== state.hostId) return state
  const { host, guest } = state.cards
  if (!host || !guest) return state
  const wins = { ...state.wins }
  let winner: DuelState['winner'] = null
  if (host.value > guest.value) { wins.host += 1; winner = wins.host >= 3 ? 'host' : null }
  else if (guest.value > host.value) { wins.guest += 1; winner = wins.guest >= 3 ? 'guest' : null }
  if (winner) return { ...state, wins, phase: 'result', winner }
  return {
    ...state,
    wins,
    round: state.round + 1,
    phase: state.round + 1 > state.maxRounds ? 'result' : 'card',
    cards: {},
    winner: state.round + 1 > state.maxRounds ? 'draw' : null,
  }
}