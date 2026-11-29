import { describe, expect, it } from 'vitest'
import { FOE_HP_BASE, FOE_HP_PER_TIER, foeMaxHp, killBonusPoints } from './battle'

describe('foeMaxHp (progressive by Pornification tier)', () => {
  it('starts at ~12 HP and grows ~2 per tier', () => {
    expect(FOE_HP_BASE).toBe(12)
    expect(FOE_HP_PER_TIER).toBe(2)
    expect(foeMaxHp(0)).toBe(12)
    expect(foeMaxHp(1)).toBe(14)
    expect(foeMaxHp(5)).toBe(22)
    expect(foeMaxHp(10)).toBe(32)
  })

  it('grows monotonically with every tier', () => {
    let prev = foeMaxHp(0)
    for (let tier = 1; tier <= 30; tier++) {
      const hp = foeMaxHp(tier)
      expect(hp).toBeGreaterThan(prev)
      prev = hp
    }
  })

  it('clamps garbage input to the base HP', () => {
    expect(foeMaxHp(-5)).toBe(FOE_HP_BASE)
    expect(foeMaxHp(NaN)).toBe(FOE_HP_BASE)
    expect(foeMaxHp(Infinity)).toBe(FOE_HP_BASE)
  })
})

describe('killBonusPoints', () => {
  it('pays the rarity base, floored, minimum 1', () => {
    expect(killBonusPoints(250)).toBe(250)
    expect(killBonusPoints(49.7)).toBe(49)
    expect(killBonusPoints(0)).toBe(1)
  })
})
