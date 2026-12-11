/**
 * Random card drops for the darkroom clicker (docs/CLICKER-REPLAN.md rev 3).
 *
 * ANY KO may drop a card at `CARD_DROP_RATE` — the rate is a constant the UI
 * prints, not a hidden roll. There is no pity, no cost and no second currency:
 * the KO's existing pts/shards are the only faucet.
 *
 * Every value here is one the app already uses: the Rarity ladder from
 * `game/types.ts` and the four frames accepted by `POST /api/cards`
 * (`apps/api/src/cards.ts`) and printed by `GameCard`. The label is a plain
 * description of the rolled rarity + frame — no lore, no emoji.
 */

import type { Rarity } from './types'

/** Shown in the UI: roughly one card per five KOs, with no hidden modifier. */
export const CARD_DROP_RATE = 0.2

/** The four frame finishes the card catalog accepts. */
export type CardFrame = 'chrome' | 'holo' | 'carbon' | 'neon'

export interface CardDrop {
  rarity: Rarity
  frame: CardFrame
  name: string
}

const RARITIES: readonly Rarity[] = ['Common', 'Copper', 'Silver', 'Gold', 'Diamond']
const FRAMES: readonly CardFrame[] = ['chrome', 'holo', 'carbon', 'neon']

/** One draw; the clamp only defends a stub returning exactly 1. */
function pick<T>(rand: () => number, values: readonly T[]): T {
  return values[Math.min(values.length - 1, Math.floor(rand() * values.length))]
}

/**
 * Gate first, then roll rarity and frame. Three `rand()` calls on a hit, one
 * on a miss — no extra draws, so an injected sequence is exact.
 */
export function rollCardDrop(rand: () => number = Math.random): CardDrop | null {
  if (!(rand() < CARD_DROP_RATE)) return null
  const rarity = pick(rand, RARITIES)
  const frame = pick(rand, FRAMES)
  const label = frame.charAt(0).toUpperCase() + frame.slice(1)
  return { rarity, frame, name: `${rarity} ${label} Find` }
}

/**
 * Paid capsule roll: the ticket is guaranteed, so the KO gate is re-rolled
 * until it hits. Rarity and frame stay uniform, which is what the UI prints.
 */
export function rollCapsuleDrop(rand: () => number = Math.random): CardDrop {
  let drop = rollCardDrop(rand)
  while (!drop) drop = rollCardDrop(rand)
  return drop
}

/** Printed capsule odds: uniform rarity and frame, ticket always granted. */
export const CAPSULE_ODDS_LABEL = `${Math.round(100 / RARITIES.length)}% per rarity · ${Math.round(100 / FRAMES.length)}% per frame`
