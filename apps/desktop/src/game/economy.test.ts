import { describe, expect, it } from 'vitest'
import {
  BASE_CLICK, CRIT_EVERY, IDLE_SHARD_INTERVAL_MS, INFLATION_PER_PURCHASE,
  clickGain, clickPower, idleShardAccrual, inflationMultiplier, isCrit,
  koShards, shardMultiplier, type EconomyInput, heatMultiplier, heatStreakAfter, HEAT_WINDOW_MS,
} from './economy'
import type { ActiveCap } from './types'

const NOW = 1_000_000

function caps(...specs: [ActiveCap['capId'], number][]): ActiveCap[] {
  return specs.map(([capId, expiresAt]) => ({ capId, expiresAt }))
}
const base: EconomyInput = {
  shards: 0,
  achievementsEarned: 0,
  tags: [],
  gallery: [],
  caps: [],
}

describe('crits (SPEC §1)', () => {
  it('every 25th click is a crit', () => {
    expect(CRIT_EVERY).toBe(25)
    expect(isCrit(25)).toBe(true)
    expect(isCrit(50)).toBe(true)
    expect(isCrit(1)).toBe(false)
    expect(isCrit(24)).toBe(false)
    expect(isCrit(26)).toBe(false)
    expect(isCrit(0)).toBe(false)
  })

  it('crit pays x3 click power', () => {
    const input = { ...base }
    expect(clickGain(input, 24, NOW)).toBe(BASE_CLICK)
    expect(clickGain(input, 25, NOW)).toBe(BASE_CLICK * 3)
  })
})

describe('click power', () => {
  it('base click is 1 g$', () => {
    expect(clickPower(base, NOW)).toBe(1)
  })

  it('shards give +10% each, achievements +5% each', () => {
    expect(shardMultiplier(3)).toBeCloseTo(1.3)
    expect(clickPower({ ...base, shards: 3 }, NOW)).toBeCloseTo(1.3)
    expect(clickPower({ ...base, achievementsEarned: 4 }, NOW)).toBeCloseTo(1.2)
    expect(clickPower({ ...base, shards: 3, achievementsEarned: 4 }, NOW)).toBeCloseTo(1.56)
  })

  it('E-Girl Spit doubles click, Brain Drain x10, legacy timed caps prune', () => {
    expect(clickPower({ ...base, caps: caps(['blue', NOW + 1]) }, NOW)).toBe(2)
    expect(clickPower({ ...base, caps: caps(['melt', NOW + 1]) }, NOW)).toBe(10)
    expect(clickPower({ ...base, caps: caps(['blue', NOW - 1]) }, NOW)).toBe(1)
  })

  it('different caps stack multiplicatively, same-cap stacks add', () => {
    const input = { ...base, caps: caps(['blue', NOW + 1], ['melt', NOW + 1]) }
    expect(clickPower(input, NOW)).toBe(20)
    expect(clickPower({ ...base, caps: caps(['blue', NOW + 1], ['blue', NOW + 1]) }, NOW)).toBe(3)
  })

  it('shards stay a separate linear layer on top of the cap layer', () => {
    const stacked = caps(['blue', NOW + 1], ['blue', NOW + 1])
    // 2 blue pops = x3; 3 shards = x1.3; the two layers do not compound pop-to-pop.
    expect(clickPower({ ...base, shards: 3, caps: stacked }, NOW)).toBeCloseTo(3 * 1.3)
    const pair = caps(['blue', NOW + 1], ['melt', NOW + 1])
    expect(clickPower({ ...base, shards: 3, caps: pair }, NOW)).toBeCloseTo(20 * 1.3)
    // Buying caps never touches the shard balance.
    expect(shardMultiplier(3)).toBeCloseTo(1.3)
  })
})


describe('inflation + diminishing growth (harder to farm)', () => {
  it('every purchase raises every future tag price', () => {
    expect(inflationMultiplier(0)).toBe(1)
    expect(inflationMultiplier(10)).toBeCloseTo(1 + 10 * INFLATION_PER_PURCHASE)
    expect(inflationMultiplier(10)).toBeGreaterThan(inflationMultiplier(9))
  })

  it('shards are +10% each, linear (SPEC §9)', () => {
    expect(shardMultiplier(0)).toBe(1)
    expect(shardMultiplier(3)).toBeCloseTo(1.3)
    expect(shardMultiplier(10)).toBeCloseTo(2)
    expect(shardMultiplier(20)).toBeCloseTo(3)
    expect(shardMultiplier(20) - shardMultiplier(10)).toBeCloseTo(shardMultiplier(10) - shardMultiplier(0))
  })
})

describe('idle shards + KO bursts', () => {
  it('only whole intervals bank a shard; sub-shard carry never writes', () => {
    const first = idleShardAccrual(1000, 0, 0)
    expect(first.shards).toBe(0)
    expect(first.carryMs).toBe(1000)
    const second = idleShardAccrual(IDLE_SHARD_INTERVAL_MS - 1000, first.carryMs, 0)
    expect(second.shards).toBe(1)
    expect(second.carryMs).toBe(0)
  })

  it('is bounded by the lifetime cap and ignores bad input', () => {
    expect(idleShardAccrual(IDLE_SHARD_INTERVAL_MS * 1000, 0, 100).shards).toBe(0)
    expect(idleShardAccrual(NaN, -50, -10).shards).toBe(0)
  })

  it('a win pays a shard burst every 5 KOs', () => {
    expect(koShards(1)).toBe(0)
    expect(koShards(5)).toBe(1)
    expect(koShards(5, 5)).toBe(0)
    expect(koShards(10, 5)).toBe(1)
    expect(koShards(0)).toBe(0)
  })
})

describe('heat combo', () => {
  it('stacks +0.25 per 10-click streak, capped at x3', () => {
    expect(heatMultiplier(0)).toBe(1)
    expect(heatMultiplier(9)).toBe(1)
    expect(heatMultiplier(10)).toBe(1.25)
    expect(heatMultiplier(30)).toBe(1.75)
    expect(heatMultiplier(1000)).toBe(3)
  })

  it('streak resets after the window lapses, keeps counting inside it', () => {
    expect(heatStreakAfter(15, NOW - HEAT_WINDOW_MS - 1, NOW)).toBe(1)
    expect(heatStreakAfter(15, NOW - 500, NOW)).toBe(16)
    expect(heatStreakAfter(0, 0, NOW)).toBe(1)
  })

  it('clickGain multiplies heat on top of crit', () => {
    // base click 1; streak 25 -> x1.5; click 25 is also a crit (x3)
    expect(clickGain(base, 25, NOW, 25)).toBeCloseTo(4.5)
    expect(clickGain(base, 24, NOW, 24)).toBeCloseTo(1.5)
    expect(clickGain(base, 24, NOW, 0)).toBe(1)
  })
})
