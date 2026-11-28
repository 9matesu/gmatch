/**
 * The store's read model. Boot fetches the node's market, cards, rate and
 * inventory ONCE into an identity-scoped snapshot; the shop then renders from
 * it with no fetch effects (so opening the Store never waits on the network).
 * `STORE_ITEMS` is already synchronous, so the gear catalogue is never fetched.
 *
 * `useSyncExternalStore` subscribers hear every refresh (a buy, a cash-out, a
 * card change elsewhere). Nothing here is durable: a cold cache simply renders
 * empty until boot warms it.
 */
import { STORE_ITEMS, clampCashoutRateBps, DEFAULT_CASHOUT_RATE_BPS, type StoreItem } from '@orbit/shared'
import type { OrbitIdentity } from '@orbit/crypto'
import { orbitFetch, invalidateCache } from '../utils/api'
import type { StoreMarketListing } from '../components/store/storeCatalog'
import type { CanonicalCard } from '../utils/cardCollection'
import { setBootStatus } from '../bootStatus'

export interface StoreSnapshot {
  storeItems: StoreItem[]
  marketListings: StoreMarketListing[]
  portfolio: CanonicalCard[]
  cashoutRate: number
  inventory: Record<string, number>
}

const EMPTY_SNAPSHOT: StoreSnapshot = {
  storeItems: STORE_ITEMS,
  marketListings: [],
  portfolio: [],
  cashoutRate: DEFAULT_CASHOUT_RATE_BPS,
  inventory: {},
}

const snapshots = new Map<string, StoreSnapshot>()
const warmed = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
let activeIdentity: OrbitIdentity | null = null
let eventBound = false

function onCardsRefresh(): void {
  void refreshStoreData(activeIdentity)
}

/** The cache owns the event subscription: a card changed in another view must
 *  refresh it even while the Store tab is not mounted. */
function bindEvents(identity: OrbitIdentity): void {
  activeIdentity = identity
  if (eventBound || typeof window === 'undefined') return
  eventBound = true
  window.addEventListener('orbit-cards-refresh', onCardsRefresh)
}

type IdentityRef = OrbitIdentity | string | null | undefined
const keyOf = (id: IdentityRef): string => (typeof id === 'string' ? id : id?.orbitId ?? 'anonymous')

function patch(key: string, change: Partial<StoreSnapshot>): void {
  snapshots.set(key, { ...(snapshots.get(key) ?? EMPTY_SNAPSHOT), ...change })
  for (const listener of listeners) listener()
}

/** Synchronous read for the first render, `useSyncExternalStore` and tests. */
export function getStoreSnapshot(identity?: IdentityRef): StoreSnapshot {
  return snapshots.get(keyOf(identity)) ?? EMPTY_SNAPSHOT
}

export function subscribeStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

async function fetchStoreData(identity: OrbitIdentity): Promise<void> {
  const key = keyOf(identity)
  // One response-cache invalidation covers market/cards/buy after a mutation;
  // the 3s GET cache would otherwise serve the pre-purchase rows.
  invalidateCache('/api/cards')
  const json = (url: string) => orbitFetch(url, {}, identity)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
  const [marketData, cardsData, rateData, inventoryData] = await Promise.all([
    json('/api/cards/market?limit=48'),
    json('/api/cards'),
    json('/api/economy/cashout-rate'),
    json('/api/users/store/inventory'),
  ])

  const listings = Array.isArray(marketData?.listings) ? marketData.listings as StoreMarketListing[] : []
  const cards = Array.isArray(cardsData?.cards)
    ? (cardsData.cards as CanonicalCard[]).filter((c) => c.marketStatus !== 'cashed_out')
    : []
  const inventory: Record<string, number> = {}
  if (Array.isArray(inventoryData)) {
    for (const it of inventoryData as { item_id?: string; quantity?: number }[]) {
      if (it && typeof it.item_id === 'string') inventory[it.item_id] = Number(it.quantity || 0)
    }
  }
  patch(key, {
    marketListings: listings.map((l) => ({ ...l, sellerName: l.card?.ownerName ?? null })),
    portfolio: cards,
    cashoutRate: clampCashoutRateBps(rateData?.rateBps),
    inventory,
  })
}

/** Boot-only warm. Repeating it for the same identity is a no-op. */
export function warmStoreData(identity: OrbitIdentity | null | undefined): Promise<void> {
  if (!identity) return Promise.resolve()
  const key = keyOf(identity)
  // Always rebind: returning to a previously warmed identity must not leave
  // refresh events pointing at the last account that was actually fetched.
  bindEvents(identity)
  const pending = warmed.get(key)
  if (pending) return pending
  setBootStatus('Warming the store…')
  const task = fetchStoreData(identity)
  warmed.set(key, task)
  return task
}

/** Re-read the same fields after a purchase, cash-out or external card change. */
export function refreshStoreData(identity: OrbitIdentity | null | undefined): Promise<void> {
  if (!identity) return Promise.resolve()
  bindEvents(identity)
  return fetchStoreData(identity)
}

export function __resetStoreForTests(): void {
  snapshots.clear()
  warmed.clear()
  listeners.clear()
  if (eventBound && typeof window !== 'undefined') window.removeEventListener('orbit-cards-refresh', onCardsRefresh)
  eventBound = false
  activeIdentity = null
}
