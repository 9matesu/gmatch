/**
 * Mint ticket types + dry-KO counter for the darkroom clicker
 * (docs/CLICKER-REPLAN.md §3).
 *
 * Pure only: no currency, no timers, no randomness, no side effects. The random
 * drop roll lives in `game/cardDrop.ts`; a ticket may carry its result.
 */

import type { CardDrop } from './cardDrop'
import type { Rarity } from './types'

/** Compatibility alias: the tray's rarity is the game's one Rarity ladder. */
export type MintRarity = Rarity

export interface MintTicket {
  id: string
  rarity: MintRarity
  source?: string
  /** Source foe tags carried by a drop ticket (no gallery row required). */
  tags?: string[]
  /** Random drop from `rollCardDrop`; absent on legacy deterministic mints. */
  drop?: CardDrop
}

/** KOs since the last mint: a mint resets to 0, otherwise +1 (floored at 0). */
export function nextDryKos(dryKos: number, minted: boolean): number {
  if (minted) return 0
  return Math.max(0, dryKos) + 1
}
