import { describe, expect, it } from 'vitest'
import {
  ALL_CAP_IDS,
  CAP_PRICE_GROWTH,
  CAPS,
  activeCaps,
  capClickMult,
  capEffectLabel,
  capPrice,
  capStackMultiplier,
  capStacks,
  popCap,
} from './caps'

const NOW = 10_000

/** Only click caps are sold: the idle economy (passive, auto-click) is gone. */
describe('cap definitions (SPEC §5)', () => {
  it('two click caps on sale, and the retired ids stay inert for old saves', () => {
    expect(ALL_CAP_IDS).toEqual(['blue', 'melt'])
    expect(CAPS.blue).toMatchObject({ name: 'E-Girl Spit', cost: 150, clickMult: 2 })
    expect(CAPS.melt).toMatchObject({ name: 'Brain Drain', cost: 50_000, clickMult: 10 })
    // A loaded save may still carry `filter`/`hypno`: the lookup must resolve
    // to a no-op instead of `undefined` (which would crash the panel).
    expect(CAPS.filter.clickMult).toBe(1)
    expect(CAPS.hypno.clickMult).toBe(1)
    for (const id of ALL_CAP_IDS) expect(CAPS[id]).not.toHaveProperty('durationMs')
  })
})

describe('repeat purchase price curve (SPEC §5)', () => {
  it('keeps the documented entry price for the first pop', () => {
    expect(capPrice('blue', 0)).toBe(150)
    expect(capPrice('melt', 0)).toBe(50_000)
  })

  it('is a bounded, monotonic, integer curve', () => {
    expect(CAP_PRICE_GROWTH).toBeGreaterThan(1)
    expect(CAP_PRICE_GROWTH).toBeLessThan(2)
    let prev = capPrice('blue', 0)
    for (let n = 1; n <= 20; n++) {
      const next = capPrice('blue', n)
      expect(Number.isSafeInteger(next)).toBe(true)
      expect(next).toBeGreaterThan(prev)
      prev = next
    }
    expect(capPrice('blue', 1e9)).toBe(Number.MAX_SAFE_INTEGER) // no overflow
    expect(capPrice('blue', NaN)).toBe(150)
  })

  it('never sells a retired no-op cap', () => {
    expect(capPrice('filter', 0)).toBe(0)
    expect(capPrice('hypno', 3)).toBe(0)
  })
})

describe('stacking rules (SPEC §5)', () => {
  it('different caps stack', () => {
    let active = popCap([], 'blue', NOW)
    active = popCap(active, 'melt', NOW)
    expect(active).toHaveLength(2)
    expect(capClickMult(active, NOW)).toBe(20)
  })

  it('same cap ADDS a layer per pop — never a runaway product', () => {
    let active = popCap([], 'blue', NOW)
    expect(active[0].expiresAt).toBe(Number.POSITIVE_INFINITY)
    active = popCap(active, 'blue', NOW + 30_000)
    expect(active).toHaveLength(2)
    expect(active[1].expiresAt).toBe(Number.POSITIVE_INFINITY)
    expect(capClickMult(active, NOW + 30_000)).toBe(3)
    expect(capStackMultiplier('blue', 3)).toBe(4)
    expect(capStackMultiplier('melt', 2)).toBe(19)
  })

  it('popped caps NEVER expire — no timers, no wear', () => {
    const active = popCap([], 'melt', NOW)
    expect(capClickMult(active, NOW + 1e12)).toBe(10)
    expect(activeCaps(active, NOW + 1e12)).toHaveLength(1)
  })
})

describe('button stats helpers', () => {
  it('every cap has a non-empty effect label', () => {
    for (const id of ALL_CAP_IDS) {
      expect(capEffectLabel(id).length).toBeGreaterThan(0)
    }
    expect(capEffectLabel('blue')).toContain('x2 click')
    // The label states the RESULTING multiplier, not a per-pop promise.
    expect(capEffectLabel('blue', 2)).toContain('x3 click')
  })

  it('capStacks reports the live count', () => {
    const stacked = popCap(popCap([], 'blue', NOW), 'blue', NOW + 10_000)
    expect(capStacks(stacked, 'blue', NOW + 10_000)).toEqual({ count: 2 })
    expect(capStacks(stacked, 'melt', NOW + 10_000)).toEqual({ count: 0 })
  })
})
