import type { ActiveCap, CapId } from './types'

export interface CapDef {
  id: CapId
  name: string
  cost: number
  clickMult: number
}

/**
 * GoonCaps vending machine (SPEC §5). Pops are PERMANENT — no timers, no wear.
 *
 * Only CLICK caps are sold. `filter` (auto-click) and `hypno` (passive
 * multiplier) are kept as inert rows because old saves still carry their
 * ids: the lookup must never be `undefined` on a loaded save. They are not
 * in ALL_CAP_IDS, so nothing can buy them again.
 */
export const CAPS: Record<CapId, CapDef> = {
  blue: {
    id: 'blue',
    name: 'E-Girl Spit',
    cost: 150,
    clickMult: 2,
  },
  filter: {
    id: 'filter',
    name: 'Braceface',
    cost: 0,
    clickMult: 1,
  },
  hypno: {
    id: 'hypno',
    name: 'Pornmeat',
    cost: 0,
    clickMult: 1,
  },
  melt: {
    id: 'melt',
    name: 'Brain Drain',
    cost: 50_000,
    clickMult: 10,
  },
}

/** What the machine sells (the two that multiply a click). */
export const ALL_CAP_IDS: readonly CapId[] = ['blue', 'melt']

/** Bounded growth for repeat pops: the first is always the documented price. */
export const CAP_PRICE_GROWTH = 1.6

/** Integer price of the NEXT pop (owned = live stack count). Never overflows. */
export function capPrice(id: CapId, owned: number): number {
  const def = CAPS[id]
  if (!def || def.cost <= 0) return 0
  const n = Number.isFinite(owned) ? Math.max(0, Math.floor(owned)) : 0
  const raw = def.cost * Math.pow(CAP_PRICE_GROWTH, n)
  return Number.isFinite(raw)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.round(raw))
    : Number.MAX_SAFE_INTEGER
}

/**
 * One cap's multiplier layer: each same-cap pop ADDS its bonus to this cap's
 * layer, never multiplies it into a runaway value. Different caps are then
 * multiplied together in `capClickMult`.
 */
export function capStackMultiplier(id: CapId, stacks: number): number {
  const def = CAPS[id]
  if (!def) return 1
  const n = Number.isFinite(stacks) ? Math.max(0, Math.floor(stacks)) : 0
  return 1 + n * (def.clickMult - 1)
}

/**
 * Pop a cap: EVERY pop stacks permanently — same-id pops add another live
 * entry so its layer grows linearly. Nothing expires; activeCaps only prunes
 * legacy timed entries from old saves.
 */
export function popCap(active: ActiveCap[], capId: CapId, now: number): ActiveCap[] {
  void now
  return [...active, { capId, expiresAt: Number.POSITIVE_INFINITY }]
}

export function activeCaps(active: ActiveCap[], now: number): ActiveCap[] {
  return active.filter((a) => a.expiresAt > now)
}

export function capClickMult(active: ActiveCap[], now: number): number {
  const counts = new Map<CapId, number>()
  for (const a of activeCaps(active, now)) {
    counts.set(a.capId, (counts.get(a.capId) ?? 0) + 1)
  }
  let mult = 1
  for (const [id, count] of counts) mult *= capStackMultiplier(id, count)
  return mult
}

/** Short effect line for buttons: the multiplier after `stacks` pops. */
export function capEffectLabel(id: CapId, stacks = 1): string {
  const mult = capStackMultiplier(id, stacks)
  if (mult <= 1) return 'no effect'
  return `x${mult} click`
}

/** Live stack count for one cap id. Pops never expire, so no time math. */
export function capStacks(
  active: ActiveCap[],
  capId: CapId,
  now: number,
): { count: number } {
  void now
  return { count: active.filter((a) => a.capId === capId).length }
}
