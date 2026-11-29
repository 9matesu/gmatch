/**
 * Feed battle: every feed image is a foe with HP. Clicks deal damage equal
 * to their pts gain (crits hit x3). Draining a foe sends it to the gallery
 * with a pts kill bonus. Skipping (Next image) gives nothing.
 * HP scales with the Pornification tier (SPEC §1): a real fight, but the
 * every-25th-click crit stays the jackpot in economy.ts.
 */

export const FOE_HP_BASE = 12
export const FOE_HP_PER_TIER = 2
export const KILL_XP = 10

/** Max HP of the next foe at Pornification `tier`. Strictly increasing. */
export function foeMaxHp(tier: number): number {
  const t = Number.isFinite(tier) ? Math.max(0, Math.floor(tier)) : 0
  return FOE_HP_BASE + FOE_HP_PER_TIER * t
}

/** pts bonus for draining a foe, from its deterministic rarity base. */
export function killBonusPoints(rarityBase: number): number {
  return Math.max(1, Math.floor(rarityBase))
}
