/**
 * Mint ticket types + dry-KO counter for the darkroom clicker
 * (docs/CLICKER-REPLAN.md §3).
 *
 * Pure only: no currency, no timers, no randomness, no side effects. The random
 * drop roll lives in `game/cardDrop.ts`; a ticket may carry its result.
 */

import { CAP_PRICE_GROWTH } from './caps'
import type { CardDrop } from './cardDrop'
import type { Rarity } from './types'

/** Compatibility alias: the tray's rarity is the game's one Rarity ladder. */
export type MintRarity = Rarity

export interface MintTicket {
  id: string
  rarity: MintRarity
  source?: string
  /** Random drop from `rollCardDrop`; absent on legacy deterministic mints. */
  drop?: CardDrop
  /** Deliberate stage capture (Capture button): charged CAPTURE_SHARD_COST
   *  shards only when the forge confirms a card was created. */
  capture?: boolean
}

/** What a deliberate capture costs, charged on confirmed creation. */
export const CAPTURE_SHARD_COST = 1

/**
 * Pts capsule price: the caps curve (base × 1.6^owned) with `owned` = capsules
 * opened this run. The next price is printed on the buy control, never hidden.
 */
export const CAPSULE_BASE_PRICE = 1000

/** Integer price of the NEXT capsule (opened = capsules opened this run). */
export function capsulePrice(opened: number): number {
  const n = Number.isFinite(opened) ? Math.max(0, Math.floor(opened)) : 0
  const raw = CAPSULE_BASE_PRICE * Math.pow(CAP_PRICE_GROWTH, n)
  return Number.isFinite(raw)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.round(raw))
    : Number.MAX_SAFE_INTEGER
}

/** KOs since the last mint: a mint resets to 0, otherwise +1 (floored at 0). */
export function nextDryKos(dryKos: number, minted: boolean): number {
  if (minted) return 0
  return Math.max(0, dryKos) + 1
}
