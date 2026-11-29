import { describe, expect, it } from 'vitest'
import {
  CLICKER_RESET_FLAG,
  SAVE_KEY,
  SAVE_VERSION,
  defaultSave,
  deserialize,
  serialize,
} from './save'

/** Keep the one-time reset out of the way so a test can pin pure field migration. */
const flagged = (raw: object): string => JSON.stringify({ ...raw, [CLICKER_RESET_FLAG]: true })

describe('save key + version (SPEC §11)', () => {
  it('uses gmatch.save.v1', () => {
    expect(SAVE_KEY).toBe('gmatch.save.v1')
    expect(SAVE_VERSION).toBe(3)
  })
})

describe('serialize / deserialize round-trip', () => {
  it('preserves all fields', () => {
    const data = {
      ...defaultSave(123),
      points: 4200,
      totalEarned: 99_000,
      xp: 1_600,
      clickCount: 300,
      critCount: 12,
      shards: 3,
      prestigeCount: 1,
      tags: [{ name: 'wet', level: 2, base: 10, income: 1, weight: 1 }],
      gallery: [{ id: 'g', url: 'u', tags: ['1girl'], rarityBase: 2, clicks: 5, rarity: 'Silver' as const }],
      caps: [{ capId: 'blue' as const, expiresAt: 999 }],
      capsUsed: ['blue' as const],
      achievements: ['first_click'],
      ageAccepted: true,
      defeated: 4,
      backgroundUrl: 'https://x/bg.jpg',
    }
    const back = deserialize(serialize(data))
    expect(back).toEqual(data)
  })

  it('returns null for corrupt, empty or wrong-version payloads', () => {
    expect(deserialize(null)).toBeNull()
    expect(deserialize(undefined)).toBeNull()
    expect(deserialize('not json')).toBeNull()
    expect(deserialize('{"version":999}')).toBeNull()
    expect(deserialize('[1,2,3]')).toBeNull()
  })

  it('fills missing fields with defaults', () => {
    const back = deserialize(flagged({ version: SAVE_VERSION, points: 7 }))
    expect(back).not.toBeNull()
    expect(back!.points).toBe(7)
    expect(back!.tags).toEqual([])
    expect(back!.defeated).toBe(0)
    expect(back!.freePicksUsed).toBe(0) // backward-compatible load default
    expect(back!.idleCarryMs).toBe(0)
  })

  it('migrates legacy gp saves 1:1 to points (plan D4)', () => {
    const back = deserialize(flagged({ version: SAVE_VERSION, gp: 1500, totalEarnedGP: 9000 }))
    expect(back).not.toBeNull()
    expect(back!.points).toBe(1500)
    expect(back!.totalEarned).toBe(9000)
  })

  it('migrates legacy gc saves 1:1 to points', () => {
    const back = deserialize(flagged({ version: SAVE_VERSION, gc: 777, totalEarnedGc: 888 }))
    expect(back).not.toBeNull()
    expect(back!.points).toBe(777)
    expect(back!.totalEarned).toBe(888)
  })

  it('migrates pre-v3 saves instead of discarding the whole run', () => {
    const v1 = deserialize(flagged({ version: 1, gp: 1500, totalEarnedGP: 9000, clickCount: 42 }))
    expect(v1?.version).toBe(SAVE_VERSION)
    expect(v1?.points).toBe(1500)
    expect(v1?.totalEarned).toBe(9000)
    expect(v1?.clickCount).toBe(42)
    expect(v1?.maxHeatStreak).toBe(0) // field did not exist yet

    const v2 = deserialize(flagged({ version: 2, gc: 777, totalEarnedGc: 888 }))
    expect(v2?.version).toBe(SAVE_VERSION)
    expect(v2?.points).toBe(777)
    expect(v2?.totalEarned).toBe(888)
  })

  it('floors the lifetime shard/keepsake counters on a save that predates them', () => {
    const legacy = deserialize(flagged({
      version: 2,
      shards: 40,
      idleShardsEarned: 6,
      gallery: [{ id: 'g1', url: 'u', tags: [], rarityBase: 2, clicks: 0, rarity: 'Common' }],
    }))
    expect(legacy?.totalShardsEarned).toBe(40)
    expect(legacy?.totalGallerySaved).toBe(1)
  })

  it('keeps an existing lifetime counter verbatim, so a spent balance never relocks a badge', () => {
    const back = deserialize(flagged({
      version: SAVE_VERSION,
      shards: 0,
      totalShardsEarned: 100,
      totalGallerySaved: 100,
    }))
    expect(back?.totalShardsEarned).toBe(100)
    expect(back?.totalGallerySaved).toBe(100)
  })
})

describe('additive local collection claims', () => {
  it('defaults to an empty claimed-id list', () => {
    expect(defaultSave(1).collections).toEqual({ claimedIds: [] })
    const back = deserialize(JSON.stringify({ version: SAVE_VERSION, points: 7 }))
    expect(back?.collections).toEqual({ claimedIds: [] })
  })

  it('round-trips claimed ids verbatim', () => {
    const data = { ...defaultSave(1), collections: { claimedIds: ['a|b|c', 'x|y|z'] } }
    expect(deserialize(serialize(data))?.collections).toEqual({ claimedIds: ['a|b|c', 'x|y|z'] })
  })

  it('sanitizes malformed, duplicate and non-string claimed ids', () => {
    const back = deserialize(JSON.stringify({
      version: SAVE_VERSION,
      collections: { claimedIds: ['a|b|c', 42, null, 'a|b|c', '', 'x|y|z'] },
    }))
    expect(back?.collections).toEqual({ claimedIds: ['a|b|c', 'x|y|z'] })
    expect(deserialize(JSON.stringify({ version: SAVE_VERSION, collections: { claimedIds: 'nope' } }))?.collections)
      .toEqual({ claimedIds: [] })
  })
})

describe('one-time full-run reset (SPEC §11)', () => {
  // A real pre-reset run: every run field has a value, keepsakes/settings exist.
  const legacyRun = {
    version: SAVE_VERSION,
    points: 4200,
    totalEarned: 99_000,
    xp: 1600,
    clickCount: 300,
    critCount: 12,
    shards: 3,
    totalShardsEarned: 40,
    idleShardsEarned: 6,
    idleCarryMs: 1234,
    freePicksUsed: 2,
    purchases: 5,
    prestigeCount: 1,
    tags: [{ name: 'wet', level: 2, base: 10, income: 1, weight: 1 }],
    gallery: [{ id: 'g', url: 'u', tags: ['1girl'], rarityBase: 2, clicks: 5, rarity: 'Silver' as const }],
    totalGallerySaved: 9,
    caps: [{ capId: 'blue' as const, expiresAt: 999 }],
    capsUsed: ['blue' as const],
    achievements: ['first_click'],
    defeated: 4,
    maxHeatStreak: 17,
    ageAccepted: true,
    userExcludes: ['rape', 'yaoi'],
    coRules: [{ a: 'x', b: 'y', count: 2 }],
    customSources: [{ id: 'cs1', label: 'My folder', kind: 'folder' as const, enabled: true, urls: [], folderId: 'f', folderPath: '/p', addedAt: 1 }],
    collections: { claimedIds: ['a|b|c'] },
    viewMode: '3x3' as const,
    backgroundUrl: 'https://x/bg.jpg',
    allowReal: false,
    allowHentai: true,
    lastSeenAt: 12345,
  }

  it('(a) zeroes run state on first load but keeps keepsakes', () => {
    const d = deserialize(JSON.stringify(legacyRun))!
    for (const key of [
      'points', 'totalEarned', 'xp', 'clickCount', 'critCount', 'shards',
      'totalShardsEarned', 'idleShardsEarned', 'idleCarryMs', 'freePicksUsed',
      'purchases', 'prestigeCount', 'defeated', 'maxHeatStreak',
    ] as const) expect(d[key], key).toBe(0)
    expect(d.tags).toEqual([])
    expect(d.caps).toEqual([])
    expect(d.capsUsed).toEqual([])
    expect(d.achievements).toEqual([])
    // Keepsakes (and their lifetime count) survive the reset.
    expect(d.gallery).toEqual(legacyRun.gallery)
    expect(d.totalGallerySaved).toBe(9)
    expect(d.version).toBe(SAVE_VERSION)
    expect(d[CLICKER_RESET_FLAG]).toBe(true)
  })

  it('(b) does not re-zero on a later load after new progress is saved', () => {
    const first = deserialize(JSON.stringify(legacyRun))!
    // The store rebuilds SaveData from state on save; serialize stamps the flag.
    const saved = serialize({ ...first, points: 55, clickCount: 9, xp: 12, totalEarned: 100 })
    expect(JSON.parse(saved)[CLICKER_RESET_FLAG]).toBe(true)
    const second = deserialize(saved)!
    expect(second.points).toBe(55)
    expect(second.clickCount).toBe(9)
    expect(second.xp).toBe(12)
    expect(second.totalEarned).toBe(100)
    expect(second.gallery).toEqual(legacyRun.gallery)
  })

  it('(c) keeps the 18+ gate, excludes, sources, collections and view prefs', () => {
    const d = deserialize(JSON.stringify(legacyRun))!
    expect(d.ageAccepted).toBe(true)
    expect(d.userExcludes).toEqual(['rape', 'yaoi'])
    expect(d.coRules).toEqual([{ a: 'x', b: 'y', count: 2 }])
    expect(d.customSources).toEqual(legacyRun.customSources)
    expect(d.collections).toEqual({ claimedIds: ['a|b|c'] })
    expect(d.allowReal).toBe(false)
    expect(d.allowHentai).toBe(true)
    expect(d.viewMode).toBe('3x3')
    expect(d.backgroundUrl).toBe('https://x/bg.jpg')
    expect(d.lastSeenAt).toBe(12345)
  })

  it('does not reset a fresh install that already carries the flag', () => {
    const fresh = { ...legacyRun, points: 777 }
    const d = deserialize(flagged(fresh))!
    expect(d.points).toBe(777)
    expect(d.clickCount).toBe(300)
  })
})
