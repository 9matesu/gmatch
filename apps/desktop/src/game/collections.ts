import { parseTags } from '@orbit/shared'

/**
 * Local-only card collections. The deck is the player's kept keepsakes: no g$,
 * no network, no server bridge. Every rule is pure so it is testable without a
 * store or a node.
 */

export interface CollectionCard {
  id: string
  tags?: readonly string[] | string | null
  /** Creator identity. Canonical cards use camelCase, merged profile cards use
   *  snake_case; unknown creators are never invented. */
  creatorId?: string | null
  creator_id?: string | null
  /** Local rarity tier name (common/copper/silver/gold/diamond). */
  rarity?: string | null
}

export interface Collection<T extends CollectionCard = CollectionCard> {
  /** Stable claim key: sorted card ids. Input order never changes it. */
  setId: string
  cards: T[]
  /** Tags shared by the whole set (the collection's theme). */
  tags: string[]
  /** Local rarity-derived value — never the card's g$ `value`. */
  value: number
  /** Distinct KNOWN creators; unknown creators are excluded from this count. */
  creators: number
}

const MIN_SHARED_TAGS = 2
const MIN_SET_SIZE = 3
export const COLLECTION_MAX_PTS = 5_000
export const COLLECTION_MAX_SHARDS = 5

const RARITY_WEIGHT: Record<string, number> = {
  common: 1, copper: 2, silver: 3, gold: 4, diamond: 5,
}
/** Weight -> the score computeCardRarity uses to paint that same tier. */
const RARITY_SCORE: Record<number, number> = {
  0: 0, 1: 0, 2: 100, 3: 500, 4: 1500, 5: 5000,
}

function normalizedTags(card: CollectionCard): string[] {
  // parseTags is the app's one tag normalizer (trims/lowercases, splits comma
  // lists, drops blocklist + noise). Unify hyphen/underscore so "sci-fi" and
  // "sci_fi" are one theme.
  return [...new Set(parseTags(card.tags).map((t) => t.replace(/-/g, '_')))].filter(Boolean)
}

function knownCreator(card: CollectionCard): string | null {
  const raw = card.creatorId ?? card.creator_id
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

/** Local tier as a small integer (0 when unknown) — the only input to value/bonus. */
export function rarityWeight(rarity: string | null | undefined): number {
  return RARITY_WEIGHT[String(rarity ?? '').trim().toLowerCase()] ?? 0
}

/** Score for GameCard's tier paint; derived from rarity only, never from g$. */
export function rarityScore(rarity: string | null | undefined): number {
  return RARITY_SCORE[rarityWeight(rarity)] ?? 0
}

/** Sum of local rarity weights. Deliberately ignores `value` (g$). */
export function collectionValue(cards: readonly CollectionCard[]): number {
  return cards.reduce((sum, c) => sum + rarityWeight(c.rarity), 0)
}

/** Bounded local-only reward so a large set cannot mint currency. */
export function collectionBonus(cards: readonly CollectionCard[]): { pts: number; shards: number } {
  const value = collectionValue(cards)
  return {
    pts: Math.min(COLLECTION_MAX_PTS, value * 100),
    shards: Math.min(COLLECTION_MAX_SHARDS, Math.max(1, Math.floor(value / 3))),
  }
}

/** Stable one-shot key, independent of the order cards were grouped in. */
export function collectionSetId(cards: readonly CollectionCard[]): string {
  return cards.map((c) => c.id).sort().join('|')
}

/**
 * Connect cards that share at least MIN_SHARED_TAGS normalized tags. A set must
 * have >=3 members and >=2 distinct KNOWN creators. A card with no creator
 * contributes no identity, so unknown creators can never vouch for the
 * "different creators" rule on their own.
 */
export function groupIntoCollections<T extends CollectionCard>(cards: readonly T[]): Collection<T>[] {
  const n = cards.length
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const unite = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  const tagSets = cards.map(normalizedTags)

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let shared = 0
      for (const t of tagSets[i]) {
        if (tagSets[j].includes(t)) shared += 1
        if (shared >= MIN_SHARED_TAGS) break
      }
      if (shared >= MIN_SHARED_TAGS) unite(i, j)
    }
  }

  const groups = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const root = find(i)
    groups.set(root, [...(groups.get(root) ?? []), i])
  }

  const out: Collection<T>[] = []
  for (const indices of groups.values()) {
    if (indices.length < MIN_SET_SIZE) continue
    const members = indices.map((i) => cards[i])
    const creators = new Set(members.map(knownCreator).filter((c): c is string => c !== null))
    if (creators.size < 2) continue
    // Theme = tags shared by EVERY member; for a chained set with no single
    // common pair, fall back to the most frequent tags.
    const counts = new Map<string, number>()
    for (const idx of indices) for (const t of tagSets[idx]) counts.set(t, (counts.get(t) ?? 0) + 1)
    const common = [...counts.entries()]
      .filter(([, count]) => count === indices.length)
      .map(([t]) => t)
      .sort()
    const theme = common.length > 0
      ? common
      : [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 4)
    out.push({
      setId: collectionSetId(members),
      cards: members,
      tags: theme,
      value: collectionValue(members),
      creators: creators.size,
    })
  }
  return out
}
