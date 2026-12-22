import { create } from 'zustand'
import { getSecureItem } from '../utils/secure-storage'
import { clickGain, heatMultiplier, heatStreakAfter, IDLE_SHARD_INTERVAL_MS, idleShardAccrual, inflationMultiplier, isCrit, koShards } from './economy'
import type { EconomyInput } from './economy'
import { buyTag as buyTagLevel, deriveTagStats, discoverTags, feedQuery, FREE_TAG_PICKS, mergeTags as mergeTagList, newTagCost, normalizeCustomTag, removeTag as removeTagList, soloTag as soloTagList, toggleTag as toggleTagLevel, validateCustomTag } from './tags'
import { buildRoundQueries, roundQueryKey, PILLS_PER_ROUND, RECENT_QUERY_DEPTH, RECENT_TAG_WINDOW } from './queryBuilder'
import { anyTagBlocked, getUserExcludes, banTagsInBlocklist, isNoise, isQueryBlocked, rankTags, setUserExcludes } from './tagFilter'
import { tagHitsAnyTerm } from '@orbit/shared'
import * as sfx from '../utils/sounds'
import { ensurePermanentMedia } from '../utils/mediaVault'
import { learnPurge, setCoRules, setFeedIntent } from './tagCooccur'
import { KILL_XP, foeMaxHp, killBonusPoints } from './battle'
import { ALL_CAP_IDS, CAPS, activeCaps, capPrice, capStackMultiplier, capStacks, popCap as popCapList } from './caps'
import { imageRarity } from './rarity'
import { collectionBonus, collectionSetId, groupIntoCollections, type CollectionCard } from './collections'
import { applyBrainmelt, canBrainmelt, tierForXp, titleForTier } from './prestige'
import { ACHIEVEMENTS, newlyEarned } from './achievements'
import type { AchievementStats } from './achievements'
import {
  SAVE_KEY,
  SAVE_VERSION,
  defaultSave,
  deserialize,
  serialize,
} from './save'
import type { SaveData } from './save'
import { fetchPosts, fetchPostsMulti, matchesQuery, clearMirrorCooldowns, clearSeenMemory } from '../services/booru'
import { vaultUnpin, vaultRemove } from '../services/vault'
import * as imageCache from '../services/imageCache'
import { isCustomMediaUrl, sampleCustomSources } from '../services/customSources'
import type { ActiveCap, BooruPost, CapId, CustomSource, GalleryImage, GridCell, KoDrop, OwnedTag, ViewMode } from './types'

export interface Toast {
  id: number
  msg: string
}

export interface ClickResult {
  gain: number
  crit: boolean
  killed: boolean
  /** Heat combo multiplier applied to this click (>=1). */
  heat: number
}

/**
 * The visual half of a KO held back until the renderer confirms the
 * replacement's bytes decoded. Scoring/gallery/shards land immediately; the
 * drained picture stays mounted (and `imageReady` stays false) until commit.
 */
export interface PendingNext {
  current: BooruPost | null
  queue: BooruPost[]
  foeHp: number
  foeMaxHp: number
  foeClicks: number
  grid: GridCell[]
}

export interface GameState {
  loaded: boolean
  /** Idle-game points — purely local, never the server g$ wallet. */
  points: number
  totalEarned: number
  xp: number
  clicks: number
  crits: number
  tags: OwnedTag[]
  gallery: GalleryImage[]
  /**
   * Lifetime keepsakes ever added to the gallery. `gallery.length` can shrink
   * (a keep can be deleted), so a badge that never relocks reads this instead.
   */
  totalGallerySaved: number
  caps: ActiveCap[]
  capsUsed: CapId[]
  shards: number
  /**
   * Lifetime shards ever EARNED (KO + idle + Brainmelt). `shards` is a current
   * balance a redemption spends, so a badge that never relocks reads this.
   */
  totalShardsEarned: number
  /** Lifetime idle shards banked (bounds the passive trickle across launches). */
  idleShardsEarned: number
  /** Lifetime free custom-tag picks — a delete never refunds one. */
  freePicksUsed: number
  /** Global tag purchases; every one raises every future tag price. */
  purchases: number
  prestigeCount: number
  achievements: string[]
  collectedOfflineEarnings: boolean
  ageVerified: boolean
  lastSaved: number
  lastSeenAt: number
  current: BooruPost | null
  queue: BooruPost[]
  /** Viewed-image history for the back arrow (session-only, not saved). */
  past: BooruPost[]
  /** Skipped-grid snapshots for the grid back arrow (session-only). */
  gridPast: GridCell[][]
  /** Gallery image used as the app backdrop (persisted). Null = flat steel. */
  backgroundUrl: string | null
  /** Feed stage layout: single foe or 3x3 grid (persisted). Grid cells are session-only. */
  viewMode: ViewMode
  /** Live 3x3 grid squares (session-only, refilled from the queue). */
  grid: GridCell[]
  /** Live foe: HP left / max, clicks landed, lifetime KOs. max 0 = no battle. */
  foeHp: number
  foeMaxHp: number
  foeClicks: number
  /** Heat combo: current streak + timestamp of the last click (session-only). */
  heatStreak: number
  lastClickAt: number
  /** Best heat streak ever banked (persisted, achievement stat). */
  maxHeatStreak: number
  defeated: number
  /** Round-robin cursor over the tag pool — one tag per fetch, never stacked. */
  feedCursor: number
  priorityTag: string | null
  /** Recent round query keys (order-independent pill sets): consecutive
   * rounds never repeat the same queries (session-only, not saved). */
  recentQueryKeys: string[]
  /** Individual recently-fed tags: one theme cannot dominate consecutive rounds. */
  recentTags: string[]
  feedOffline: boolean
  /** True when sources answer but everything was already seen (pool
   *  exhausted) — distinct from network-offline for UI copy. */
  feedEmptyFresh: boolean
  fetching: boolean
  /** True only while the CURRENT stage image is resolved + decoded. Clicks
   *  are dead until it flips — the game never runs on a missing/uncached
   *  picture (session RAM cache only, nothing hits disk). */
  imageReady: boolean
  setImageReady: (ready: boolean) => void
  /** Held KO swap — applied atomically by `commitNextFoe` once decoded. */
  pendingNext: PendingNext | null
  commitNextFoe: () => void
  toasts: Toast[]

  clickImage: () => ClickResult
  clickCell: (index: number) => ClickResult
  dropCell: (index: number) => void
  setViewMode: (mode: ViewMode) => void
  reorderGrid: (from: number, to: number) => void
  /** KO novelty pipeline (session-only): generated per drain from foe tags. */
  pendingDrops: KoDrop[]
  claimDropTag: (id: string, tag: string) => boolean
  /** Ban a tag for good. Resolves true only when the DURABLE write landed
   *  (the term is now in the user's blocklist.json). */
  claimDropAntiTag: (id: string, tag: string) => Promise<boolean>
  /** Ban a tag for good: it lands in the user's blocklist.json (enforced by
   *  the main process on every query) AND in the runtime exclude list. */
  banTag: (tag: string) => Promise<boolean>
  dismissDrop: (id: string) => void
  userExcludes: string[]
  coRules: { a: string; b: string; count: number }[]
  /** Player-owned feed sources (custom URLs / local folders, tried first). */
  customSources: CustomSource[]
  addUrlSource: (label: string, rawUrls: string[]) => { added: boolean; message: string }
  addFolderSource: (folderId: string, folderPath: string, label?: string) => { added: boolean; message: string }
  removeCustomSource: (id: string) => void
  toggleCustomSource: (id: string) => void
  addUserExclude: (raw: string) => boolean
  removeUserExclude: (term: string) => boolean
  buyTag: (name: string) => boolean
  toggleTag: (name: string) => boolean
  soloTag: (name: string) => boolean
  deleteTag: (name: string) => boolean
  mergeTags: (a: string, b: string) => boolean
  refreshTagMarket: () => Promise<void>
  addCustomTag: (raw: string) => Promise<{ added: boolean; message: string }>
  allowReal: boolean
  allowHentai: boolean
  toggleFeedCategory: (cat: 'real' | 'hentai') => void
  fetchFeed: (opts?: { manual?: boolean }) => Promise<void>
  /** Manual retry: clears backoff + mirror cooldowns, then fetches. */
  retryFeedManual: () => void
  advanceFeed: () => void
  goBack: () => boolean
  /** Grid mode: swap the whole board for a fresh one (session-only history). */
  skipGrid: () => void
  /** Save a cached picture to the gallery (the cache viewer's action). The
   *  bytes are captured durably, exactly like a drained foe. */
  addGalleryImage: (url: string, tags?: string[]) => boolean
  /** "Never show this again": seen + bytes evicted + rarest content tags
   * learned as anti-tags (player intent beats algorithm: feed tags never
   * become excludes). */
  purgePost: (post: BooruPost) => void
  undoGrid: () => boolean
  setBackground: (url: string | null) => void
  featureImage: (id: string) => void
  /** Permanently delete a keepsake from the gallery (never blocks play). */
  removeGalleryImage: (id: string) => boolean
  popCap: (capId: CapId) => boolean
  /** Deduct shards ONLY after a confirmed redemption; never credits g$ locally. */
  spendShards: (amount: number) => boolean
  /** One-shot LOCAL collection bonus claims (set ids). */
  claimedCollections: string[]
  /** Credit a set's local pts/shard bonus once. Returns null if already claimed
   *  or the cards do not form a real collection. Never touches g$. */
  redeemCollection: (cards: readonly CollectionCard[]) => { pts: number; shards: number } | null
  brainmelt: () => boolean
  tick: (dtMs?: number) => void
  save: () => void
  load: () => void
  /** Re-read the save from the slot the active identity owns (plan A1). */
  reload: () => void
  verifyAge: () => void
  dismissToast: (id: number) => void
  clearToasts: () => void
  /** Push a message into the header toast log from outside the game loop (e.g. domination payout). */
  notify: (msg: string) => void
  resetGame: () => void
}

let toastSeq = 1

/**
 * Save slot keyed by the active Orbit identity (plan 4.3): switching accounts
 * on the same machine never leaks the idle run across wallets. Before an
 * identity exists the plain SAVE_KEY slot is used (pre-login play).
 */
function saveKey(): string {
  try {
    const raw = getSecureItem('orbit_identity')
    const id = raw ? (JSON.parse(raw) as { orbitId?: string }).orbitId : null
    return id ? `${SAVE_KEY}:${id}` : SAVE_KEY
  } catch {
    return SAVE_KEY
  }
}

/**
 * The slot the in-memory run belongs to. `load()` pins it, and every read and
 * write goes through it — so an identity that appears mid-session (login) can
 * never silently redirect the next autosave into another wallet's slot, and a
 * logout can never write the account's run back into the pre-login slot. Only
 * `syncIdleSaveSlotToIdentity` moves the run between slots. Before the store is
 * loaded at all, the slot follows the current identity (lazy pin), which keeps
 * pre-load saves honest without inventing a second rule.
 */
let activeSlot: string | null = null

function currentSlot(): string {
  if (activeSlot === null) activeSlot = saveKey()
  return activeSlot
}

function readStorage(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(currentSlot()) : null
  } catch {
    return null
  }
}

function writeStorage(raw: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(currentSlot(), raw)
  } catch {
    /* storage unavailable — game still runs in-memory */
  }
}

/** Deterministic per-post base price (SPEC §4 rarity ladder 0-5000+). */
export function rarityBaseForPost(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return 50 + (h % 4951)
}

function econ(s: GameState): EconomyInput {
  return {
    shards: s.shards,
    achievementsEarned: s.achievements.length,
    tags: s.tags,
    gallery: s.gallery,
    caps: s.caps,
  }
}

function statsOf(s: GameState): AchievementStats {
  return {
    clicks: s.clicks,
    crits: s.crits,
    tagsOwned: s.tags.reduce((n, t) => n + (t.level > 0 ? 1 : 0), 0),
    galleryOwned: s.gallery.length,
    hasDiamond: s.gallery.some((g) => g.rarity === 'Diamond'),
    capsUsed: s.capsUsed,
    prestiges: s.prestigeCount,
    shards: s.shards,
    tier: tierForXp(s.xp),
    maxHeatStreak: s.maxHeatStreak,
  }
}

function pushToast(s: GameState, msg: string): Toast[] {
  const next = [...s.toasts, { id: toastSeq++, msg }]
  // Cap the log so a long session can't bloat the save; header tab pages it.
  return next.slice(-50)
}

/** Achievement + tier-up side effects, applied after any state change. */
function progress(s: GameState, prevXp: number): Pick<GameState, 'achievements' | 'toasts'> {
  let toasts = s.toasts
  let achievements = s.achievements
  const fresh = newlyEarned(achievements, statsOf(s))
  if (fresh.length > 0) {
    achievements = [...achievements, ...fresh]
    for (const id of fresh) {
      const def = ACHIEVEMENTS.find((a) => a.id === id)
      if (def) toasts = [...toasts, { id: toastSeq++, msg: `Achievement unlocked: ${def.name}` }]
    }
  }
  const after = tierForXp(s.xp)
  if (after > tierForXp(prevXp)) {
    toasts = [...toasts, { id: toastSeq++, msg: `Pornification up — you are now a ${titleForTier(after)}` }]
  }
  return { achievements, toasts }
}

/**
 * Session-only run state: never persisted, so load() resets it to the same
 * defaults without touching localStorage (which may be unavailable or throw).
 */
function freshSession() {
  return {
    current: null as BooruPost | null,
    queue: [] as BooruPost[],
    past: [] as BooruPost[],
    grid: [] as GridCell[],
    gridPast: [] as GridCell[][],
    foeHp: 0,
    foeMaxHp: 0,
    foeClicks: 0,
    heatStreak: 0,
    lastClickAt: 0,
    feedCursor: 0,
    recentQueryKeys: [] as string[],
    pendingDrops: [] as KoDrop[],
    imageReady: false,
    pendingNext: null as PendingNext | null,
    fetching: false,
  }
}

function freshData() {
  return {
    ...freshSession(),
    loaded: false,
    points: 0,
    totalEarned: 0,
    xp: 0,
    clicks: 0,
    crits: 0,
    tags: [] as OwnedTag[],
    userExcludes: [] as string[],
    coRules: [] as { a: string; b: string; count: number }[],
    customSources: [] as CustomSource[],
    gallery: [] as GalleryImage[],
    totalGallerySaved: 0,
    caps: [] as ActiveCap[],
    capsUsed: [] as CapId[],
    shards: 0,
    totalShardsEarned: 0,
    idleShardsEarned: 0,
    claimedCollections: [] as string[],
    freePicksUsed: 0,
    purchases: 0,
    prestigeCount: 0,
    achievements: [] as string[],
    collectedOfflineEarnings: false,
    ageVerified: false,
    lastSaved: 0,
    lastSeenAt: Date.now(),
    backgroundUrl: null as string | null,
    viewMode: 'single' as ViewMode,
    maxHeatStreak: 0,
    defeated: 0,
    priorityTag: null,
    recentTags: [] as string[],
    feedOffline: false,
    feedEmptyFresh: false,
    allowReal: typeof localStorage !== 'undefined' ? localStorage.getItem('gmatch.feed.allowReal') !== '0' : true,
    allowHentai: typeof localStorage !== 'undefined' ? localStorage.getItem('gmatch.feed.allowHentai') !== '0' : true,
    toasts: [] as Toast[],
  }
}

/** Idle carry lives outside the store: a sub-shard fraction must never re-render. */
let idleCarryMs = 0

/**
 * Drain a foe into the gallery. Shared by manual clicks and auto-click ticks.
 * Caller supplies the state snapshot and clicks landed on this foe.
 */

/** Viewed-image history cap for the back arrow. */
export const HISTORY_CAP = 50

/** Cap on player-excluded terms (Config tab). */
export const MAX_USER_EXCLUDES = 100

/**
 * Fisher-Yates shuffle (new array). Feed posts are randomized on receipt so
 * the game never pushes API result order sequentially (SPEC §6).
 */
export function shufflePosts<T>(posts: readonly T[]): T[] {
  const out = [...posts]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Push the leaving image onto the back-arrow history. */
function pushPast(past: BooruPost[], post: BooruPost | null): BooruPost[] {
  if (!post) return past
  return [...past, post].slice(-HISTORY_CAP)
}

/**
 * Drop every foe that carries a banned term: the current one, the queued
 * ones, the grid squares and the back-arrow history.
 *
 * The ban is durable (blocklist.json), so a foe that already slipped into the
 * feed must not stay on screen — and the back arrow must not be a way back
 * to it.
 */
function purgeFoesWithTag(
  s: { current: BooruPost | null; queue: BooruPost[]; grid: GridCell[]; past: BooruPost[]; gridPast: GridCell[][] },
  term: string,
): { current: BooruPost | null; queue: BooruPost[]; grid: GridCell[]; past: BooruPost[]; gridPast: GridCell[][] } {
  const hits = (p: BooruPost) => p.tags.some((t) => tagHitsAnyTerm(t, [term]))
  return {
    current: s.current && hits(s.current) ? null : s.current,
    queue: s.queue.filter((p) => !hits(p)),
    grid: s.grid.filter((c) => !hits(c.post)),
    past: s.past.filter((p) => !hits(p)),
    gridPast: s.gridPast.map((cells) => cells.filter((c) => !hits(c.post))),
  }
}

/**
 * Keep rule for unseen posts after a tag-intent change (solo/remove/
 * deselect): untagged posts can't be attributed to any tag (they come from
 * tag-targeted searches), so they stay; tagged posts stay only when they
 * match the new intent. Gallery/past history is never touched.
 */
function postMatchesIntent(post: BooruPost, intent: string): boolean {
  if (post.tags.length === 0) return true
  return matchesQuery(post, intent)
}

/** Silent feed retry: sources are never allowed to kill the game.
 * Backoff 5s → 10s → 20s → 40s → 60s cap (session-only, module timer).
 * Success clears via clearFeedRetry. Test hook: lastFeedRetryMs + reset. */
let feedRetryTimer: ReturnType<typeof setTimeout> | null = null
let feedRetryStep = 0
/**
 * A fetch was requested while a round was in flight. Drained once, when that
 * round finishes — see fetchFeed's guard. Coalesced to a single follow-up:
 * the feed only needs "something new once", and a KO burst must not queue a
 * burst of rounds behind itself.
 */
let feedRerunPending = false
export let feedRerunCount = 0
export let lastFeedRetryMs = 0
export function __resetFeedRetryForTests() {
  if (feedRetryTimer) clearTimeout(feedRetryTimer)
  feedRetryTimer = null
  feedRetryStep = 0
  feedRerunPending = false
  feedRerunCount = 0
  lastFeedRetryMs = 0
}
function clearFeedRetry() {
  if (feedRetryTimer) clearTimeout(feedRetryTimer)
  feedRetryTimer = null
  feedRetryStep = 0
  lastFeedRetryMs = 0
}
function scheduleFeedRetry(gentle = false) {
  if (feedRetryTimer) return
  if (gentle) feedRetryStep = 0
  const delay = Math.min(60_000, 5_000 * 2 ** feedRetryStep)
  feedRetryStep += 1
  lastFeedRetryMs = delay
  // ponytail: module timer, unref'd so tests/exit never hang; store.fetchFeed on fire
  feedRetryTimer = setTimeout(() => {
    feedRetryTimer = null
    void useGame.getState().fetchFeed()
  }, delay)
  if (typeof feedRetryTimer === 'object' && feedRetryTimer !== null && 'unref' in feedRetryTimer) {
    ; (feedRetryTimer as { unref: () => void }).unref()
  }
}
/**
 * The single way a fetch owner gives up the lock. A rerun latched while ANY
 * owner held it (a KO during a tag probe, for example) is drained here, not
 * only when the feed round happens to be the owner.
 */
function releaseFetch() {
  useGame.setState({ fetching: false })
  if (feedRerunPending) {
    feedRerunPending = false
    feedRerunCount += 1
    void useGame.getState().fetchFeed()
  }
}
/** Session-only snapshots of skipped grids (undo stack for the grid arrows). */
export const GRID_HISTORY_CAP = 10

/** 3x3 grid size — nine live squares (ceiling; per-layout targets below). */
export const GRID_SIZE = 9

/** Live grid squares per layout: 1x1=1, 1x2=2, 2x2=4, 3x3=9. */
export function gridSizeForMode(mode: ViewMode): number {
  switch (mode) {
    case '1x1': return 1
    case '1x2': return 2
    case '2x2': return 4
    case '3x3': return 9
    case 'grid': return 9
    default: return 0
  }
}

/**
 * Pre-cache the foe that steps in next the moment a foe becomes active (and
 * on a KO), so a swap lands on local bytes instead of holding the defeated
 * picture while the replacement downloads.
 */
/** Tag intent changed: drop the clicker picture cache so the next tag starts
 *  clean (keepsakes/vault are separate and untouched). */
function clearClickerPictureCache(): void {
  try {
    void imageCache.clearImageCache?.().catch(() => {})
  } catch {
    /* no cache bridge */
  }
}

function warmFoe(post: BooruPost | null): void {
  const url = post?.url
  if (!url) return
  try {
    // Best-effort: a strict cache-module mock may omit this export, and a
    // missing cache must never block the foe swap.
    void imageCache.resolveImageNow(url).catch(() => {})
  } catch {
    /* no cache bridge — swap still happens */
  }
}

/**
 * Cache the bytes of a whole fetched batch through the bounded background
 * lane, so every picture in the queue is already local when its turn comes.
 */
function warmBatch(posts: BooruPost[]): void {
  try {
    imageCache.prefetchImages?.(posts.map((p) => p.url).filter(Boolean))
  } catch {
    /* no cache bridge — on-demand resolve still serves the stage */
  }
}

/** Fill empty grid squares from the queue head (fresh HP per cell). Pure. */
function fillGrid(
  grid: GridCell[],
  queue: BooruPost[],
  tier: number,
  target = GRID_SIZE,
): { grid: GridCell[]; queue: BooruPost[] } {
  const g = [...grid]
  const q = [...queue]
  while (g.length < target && q.length > 0) {
    const post = q.shift() as BooruPost
    const maxHp = foeMaxHp(tier)
    g.push({ post, hp: maxHp, maxHp, clicks: 0 })
  }
  return { grid: g, queue: q }
}

/** True when the mode shows grid squares (3x3 layouts + legacy 'grid'). */
export function isGridMode(mode: ViewMode): boolean {
  return mode !== 'single' && mode !== '1x1'
}

/** Shared drain reward: gallery keep + market discovery + past + KO count + novelty drop. */
function gallerySpoils(s: GameState, post: BooruPost, clicksOnFoe: number, now: number) {
  const defeated = s.defeated + 1
  const rarityBase = rarityBaseForPost(post.id)
  const bonus = killBonusPoints(rarityBase)
  const img: GalleryImage = {
    id: `${post.id}:${now}`,
    url: post.url,
    tags: post.tags,
    rarityBase,
    clicks: clicksOnFoe,
    rarity: imageRarity(rarityBase, s.gallery.length, clicksOnFoe),
    boughtAt: now,
    kind: post.kind,
    preview: post.preview,
    // Local-first: bytes are captured asynchronously; the keep is only
    // 'persisted' after fetch+store+read-back+hash verify. The source url is
    // kept so a failed keep stays retryable; nothing points at a live URL.
    saveState: post.url ? 'downloading' : 'failed',
  }
  // Novelty drop (non-blocking): every actionable tag on the defeated foe, so
  // the player adopts or bans each one instead of an arbitrary single pair.
  const ownedNames = new Set(s.tags.map((t) => t.name.toLowerCase()))
  const excludedNames = new Set(s.userExcludes)
  const cleanFoeTags = post.tags
    .map((t) => normalizeCustomTag(String(t)))
    .filter((t) => t.length >= 2 && !isQueryBlocked(t) && !isNoise(t))
  // De-dupe, then keep only tags the player can still act on: not already owned
  // (adopting is a no-op) and not already excluded (banning is a no-op).
  const actionableTags = [...new Set(cleanFoeTags)].filter(
    (t) => !ownedNames.has(t) && !excludedNames.has(t),
  )
  const newDrop: KoDrop | null =
    actionableTags.length > 0
      ? {
          id: `drop:${post.id}:${now}`,
          foeTitle: cleanFoeTags[0] ?? 'foe',
          tags: actionableTags,
          timestamp: now,
        }
      : null
  const pendingDrops = newDrop
    ? [newDrop, ...s.pendingDrops.filter((d) => d.id !== newDrop.id)].slice(0, 8)
    : s.pendingDrops
  // A KO no longer auto-keeps: the vault fills only with pictures the player
  // explicitly Keep/Capture on the stage, so a grind session cannot load it
  // with random foes. `img` stays as the rarity/toast snapshot only — it is
  // NOT added to the gallery and its bytes are NOT persisted here.
  return {
    defeated,
    bonus,
    // Winning is faster than idling, but still slow: one shard per N drained foes.
    shardGain: koShards(defeated, s.defeated),
    img,
    gallery: s.gallery,
    // Auto-generated market: the drained foe's tags become buyable offers.
    tags: discoverTags(s.tags, post.tags),
    // The drained foe stays reachable via the back arrow (shown beaten, no HP).
    past: pushPast(s.past, { ...post, beaten: true }),
    pendingDrops,
  }
}

/** Persist a keep's bytes, then reconcile its local state in the gallery. */
function kickKeepsakePersist(img: GalleryImage) {
  if (!img.url) return
  // ensurePermanentMedia is the one persist+read-back contract: an IDB-only
  // write must stay retryable, never claim a "persisted" badge the vault
  // cannot back up.
  void ensurePermanentMedia(img.url, img.kind)
    .then((res) => {
      useGame.setState((s) => ({
        gallery: s.gallery.map((g) =>
          g.id === img.id
            ? {
                ...g,
                saveState: res.state === 'permanent' ? 'persisted' : 'failed',
                localRef: res.state === 'permanent' ? res.ref : g.localRef,
              }
            : g,
        ),
      }))
    })
    .catch(() => {
      useGame.setState((s) => ({
        gallery: s.gallery.map((g) =>
          g.id === img.id ? { ...g, saveState: 'failed' as const } : g,
        ),
      }))
    })
}

function koFoe(s: GameState, now: number, clicksOnFoe: number, tier: number) {
  const post = s.current as BooruPost
  const spoil = gallerySpoils(s, post, clicksOnFoe, now)
  const current = s.queue[0] ?? null
  const queue = s.queue.slice(1)
  // Harder with each tier: the replacement is already warming in the cache,
  // so the swap never waits on a download.
  warmFoe(current)
  const foe = current ? foeMaxHp(tier) : 0
  return {
    ...spoil,
    current,
    queue,
    foeHp: foe,
    foeMaxHp: foe,
    foeClicks: 0,
  }
}

/**
 * Return the drop list with `tag` removed from drop `id`. The drop itself is
 * removed once its last tag is claimed. Pure — used by both claim actions so
 * "acted on this tag" means the same thing for adopt and ban.
 */
function withoutDropTag(drops: KoDrop[], id: string, tag: string): KoDrop[] {
  return drops
    .map((d) => (d.id === id ? { ...d, tags: d.tags.filter((t) => t !== tag) } : d))
    .filter((d) => d.tags.length > 0)
}

/** Navigation owns the stage now: flush a held KO before it mutates the same
 *  current/queue/grid fields, so a late commit can never resurrect old foes. */
function flushPending(): void {
  if (useGame.getState().pendingNext) useGame.getState().commitNextFoe()
}

export const useGame = create<GameState>((set, get) => ({
  ...freshData(),

  setImageReady: (ready) => set({ imageReady: ready }),

  commitNextFoe: () => {
    const p = get().pendingNext
    if (!p) return
    set({
      current: p.current,
      queue: p.queue,
      foeHp: p.foeHp,
      foeMaxHp: p.foeMaxHp,
      foeClicks: p.foeClicks,
      grid: p.grid,
      pendingNext: null,
      imageReady: false,
    })
    warmFoe(p.current)
    // No replacement in single mode: the KO's refetch takes it from here.
    if (!p.current && !isGridMode(get().viewMode)) void get().fetchFeed()
  },

  clickImage: () => {
    flushPending()
    const s = get()
    const now = Date.now()
    // The game never runs blind: no current post or its picture is not
    // cached + decoded yet — click is dead (no pts, no counters).
    if (!s.current || !s.imageReady) return { gain: 0, crit: false, killed: false, heat: 1 }
    const clickNumber = s.clicks + 1
    const crit = isCrit(clickNumber)
    // Heat combo: rapid clicks stack up to x3; idling past the window resets.
    const streak = heatStreakAfter(s.heatStreak, s.lastClickAt, now)
    const heat = heatMultiplier(streak)
    // Damage equals the click's pts gain — store power-ups (caps, shards,
    // achievements) hit harder, crits deal x10, heat stacks on top.
    const gain = clickGain(econ(s), clickNumber, now, streak)
    const clickXp = crit ? 5 : 1
    // No live foe (re-featured gallery piece): clicks just pay pts.
    if (s.foeMaxHp <= 0) {
      const next: GameState = {
        ...s,
        points: s.points + gain,
        totalEarned: s.totalEarned + gain,
        clicks: clickNumber,
        crits: s.crits + (crit ? 1 : 0),
        xp: s.xp + clickXp,
      }
      set({
        points: next.points,
        totalEarned: next.totalEarned,
        clicks: next.clicks,
        crits: next.crits,
        xp: next.xp,
        heatStreak: streak,
        lastClickAt: now,
        maxHeatStreak: Math.max(s.maxHeatStreak, streak),
        ...progress(next, s.xp),
      })
      return { gain, crit, killed: false, heat }
    }
    const clicksOnFoe = s.foeClicks + 1
    const hpLeft = s.foeHp - gain
    if (hpLeft > 0) {
      const next: GameState = {
        ...s,
        points: s.points + gain,
        totalEarned: s.totalEarned + gain,
        clicks: clickNumber,
        crits: s.crits + (crit ? 1 : 0),
        xp: s.xp + clickXp,
        foeHp: hpLeft,
        foeClicks: clicksOnFoe,
      }
      set({
        points: next.points,
        totalEarned: next.totalEarned,
        clicks: next.clicks,
        crits: next.crits,
        xp: next.xp,
        foeHp: next.foeHp,
        foeClicks: next.foeClicks,
        heatStreak: streak,
        lastClickAt: now,
        maxHeatStreak: Math.max(s.maxHeatStreak, streak),
        ...progress(next, s.xp),
      })
      return { gain, crit, killed: false, heat }
    }
    // KO: the drained foe joins the gallery with a pts kill bonus. Tier comes
    // from the XP THIS click banks, so the replacement scales to the new tier.
    const koTier = tierForXp(s.xp + clickXp + KILL_XP)
    const ko = koFoe(s, now, clicksOnFoe, koTier)
    const next: GameState = {
      ...s,
      points: s.points + gain + ko.bonus,
      totalEarned: s.totalEarned + gain + ko.bonus,
      clicks: clickNumber,
      crits: s.crits + (crit ? 1 : 0),
      xp: s.xp + clickXp + KILL_XP,
      shards: s.shards + ko.shardGain,
      totalShardsEarned: s.totalShardsEarned + ko.shardGain,
      totalGallerySaved: s.totalGallerySaved,
      tags: ko.tags,
      past: ko.past,
      gallery: ko.gallery,
      defeated: ko.defeated,
      pendingDrops: ko.pendingDrops,
      current: ko.current,
      queue: ko.queue,
      foeHp: ko.foeHp,
      foeMaxHp: ko.foeMaxHp,
      foeClicks: ko.foeClicks,
    }
    next.toasts = pushToast(next, `Drained ${ko.img.rarity} foe (+${ko.bonus} pts)`)
    set({
      points: next.points,
      totalEarned: next.totalEarned,
      clicks: next.clicks,
      crits: next.crits,
      xp: next.xp,
      shards: next.shards,
      totalShardsEarned: next.totalShardsEarned,
      totalGallerySaved: next.totalGallerySaved,
      tags: next.tags,
      past: next.past,
      gallery: next.gallery,
      defeated: next.defeated,
      pendingDrops: next.pendingDrops,
      // Hold the drained picture until the replacement decodes: scoring,
      // gallery, shards and drops already landed above; only the visual swap
      // waits. With no replacement, apply it now (the refetch covers it).
      current: ko.current ? s.current : next.current,
      queue: ko.current ? s.queue : next.queue,
      foeHp: ko.current ? 0 : next.foeHp,
      foeMaxHp: ko.current ? s.foeMaxHp : next.foeMaxHp,
      foeClicks: ko.current ? s.foeClicks : next.foeClicks,
      imageReady: false,
      pendingNext: ko.current
        ? {
            current: ko.current,
            queue: ko.queue,
            foeHp: ko.foeHp,
            foeMaxHp: ko.foeMaxHp,
            foeClicks: ko.foeClicks,
            grid: s.grid,
          }
        : null,
      heatStreak: streak,
      lastClickAt: now,
      maxHeatStreak: Math.max(s.maxHeatStreak, streak),
      ...progress(next, s.xp),
    })
    sfx.playKo?.()
    if (!ko.current) void get().fetchFeed()
    return { gain, crit, killed: true, heat }
  },

  clickCell: (index) => {
    // A held square still shows the drained foe: it is not clickable until its
    // replacement commits. Check BEFORE flushing, or navigation would revive it.
    const held = get().grid[index]
    if (!held || held.hp <= 0) return { gain: 0, crit: false, killed: false, heat: 1 }
    flushPending()
    const s = get()
    const now = Date.now()
    const clickNumber = s.clicks + 1
    const crit = isCrit(clickNumber)
    const streak = heatStreakAfter(s.heatStreak, s.lastClickAt, now)
    const heat = heatMultiplier(streak)
    const gain = clickGain(econ(s), clickNumber, now, streak)
    const clickXp = crit ? 5 : 1
    const cell = s.grid[index]
    if (!cell || cell.hp <= 0) return { gain: 0, crit: false, killed: false, heat: 1 }
    // NOTE: deliberately NOT gated on `imageReady`, unlike clickImage.
    // That flag is a SINGLE-image signal — in grid mode the store never
    // populates `current` (see fetchFeed), so GoonPanel holds imageReady
    // false and a guard here would make every grid click permanently dead.
    // A per-cell load signal would be the real fix; until then the grid is
    // pre-warmed (see GoonPanel's prefetch sweep) and squares are small enough
    // that blind scoring is not the reported problem.
    const clicksOnCell = cell.clicks + 1
    const hpLeft = cell.hp - gain
    if (hpLeft > 0) {
      const grid = s.grid.map((c, i) => (i === index ? { ...c, hp: hpLeft, clicks: clicksOnCell } : c))
      const next: GameState = {
        ...s,
        points: s.points + gain,
        totalEarned: s.totalEarned + gain,
        clicks: clickNumber,
        crits: s.crits + (crit ? 1 : 0),
        xp: s.xp + clickXp,
        grid,
      }
      set({
        points: next.points,
        totalEarned: next.totalEarned,
        clicks: next.clicks,
        crits: next.crits,
        xp: next.xp,
        grid: next.grid,
        heatStreak: streak,
        lastClickAt: now,
        maxHeatStreak: Math.max(s.maxHeatStreak, streak),
        ...progress(next, s.xp),
      })
      return { gain, crit, killed: false, heat }
    }
    // KO: the drained square joins the gallery; a fresh foe slides in.
    const spoil = gallerySpoils(s, cell.post, clicksOnCell, now)
    const filled = fillGrid(
      s.grid.filter((_, i) => i !== index),
      s.queue,
      tierForXp(s.xp + clickXp + KILL_XP),
      gridSizeForMode(s.viewMode),
    )
    const next: GameState = {
      ...s,
      points: s.points + gain + spoil.bonus,
      totalEarned: s.totalEarned + gain + spoil.bonus,
      clicks: clickNumber,
      crits: s.crits + (crit ? 1 : 0),
      xp: s.xp + clickXp + KILL_XP,
      shards: s.shards + spoil.shardGain,
      totalShardsEarned: s.totalShardsEarned + spoil.shardGain,
      totalGallerySaved: s.totalGallerySaved,
      tags: spoil.tags,
      past: spoil.past,
      gallery: spoil.gallery,
      defeated: spoil.defeated,
      pendingDrops: spoil.pendingDrops,
      queue: filled.queue,
      grid: filled.grid,
    }
    next.toasts = pushToast(next, `Drained ${spoil.img.rarity} square (+${spoil.bonus} pts)`)
    set({
      points: next.points,
      totalEarned: next.totalEarned,
      clicks: next.clicks,
      crits: next.crits,
      xp: next.xp,
      shards: next.shards,
      totalShardsEarned: next.totalShardsEarned,
      totalGallerySaved: next.totalGallerySaved,
      tags: next.tags,
      past: next.past,
      gallery: next.gallery,
      defeated: next.defeated,
      // Same rule as 1×1: the drained square keeps its (cleared) picture until
      // its replacement decodes; points/gallery/shards already landed.
      queue: s.queue,
      grid: s.grid.map((c, i) => (i === index ? { ...c, hp: 0, clicks: clicksOnCell } : c)),
      imageReady: false,
      pendingNext: {
        current: s.current,
        queue: filled.queue,
        foeHp: s.foeHp,
        foeMaxHp: s.foeMaxHp,
        foeClicks: s.foeClicks,
        grid: filled.grid,
      },
      heatStreak: streak,
      lastClickAt: now,
      maxHeatStreak: Math.max(s.maxHeatStreak, streak),
      ...progress(next, s.xp),
    })
    sfx.playKo?.()
    if (filled.grid.length < gridSizeForMode(get().viewMode)) void get().fetchFeed()
    return { gain, crit, killed: true, heat }
  },

  dropCell: (index) => {
    flushPending()
    const s = get()
    const cell = s.grid[index]
    if (!cell) return
    // Broken image: no reward, no KO — drop its bytes, slide a fresh foe in.
    void imageCache.evictImage(cell.post.url)
    const target = gridSizeForMode(s.viewMode)
    const filled = fillGrid(
      s.grid.filter((_, i) => i !== index),
      s.queue,
      tierForXp(s.xp),
      target,
    )
    set({
      past: pushPast(s.past, cell.post),
      queue: filled.queue,
      grid: filled.grid,
    })
    if (filled.grid.length < target && !get().fetching) void get().fetchFeed()
  },

  setViewMode: (mode) => {
    flushPending()
    const s = get()
    if (!isGridMode(mode)) {
      if (s.viewMode === mode) return
      const promote = !s.current && s.queue.length > 0
      const foe = foeMaxHp(tierForXp(s.xp))
      set({
        viewMode: mode,
        ...(promote
          ? {
              current: s.queue[0],
              queue: s.queue.slice(1),
              foeHp: foe,
              foeMaxHp: foe,
              foeClicks: 0,
              feedOffline: false,
            }
          : {}),
      })
      if (promote) warmFoe(s.queue[1] ?? null)
      return
    }
    const target = gridSizeForMode(mode)
    // Trim oversized boards when shrinking layouts; preserve order.
    const grid = s.grid.slice(0, target)
    const filled = fillGrid(grid, s.queue, tierForXp(s.xp), target)
    set({ viewMode: mode, queue: filled.queue, grid: filled.grid })
    if (filled.grid.length < target && !get().fetching) void get().fetchFeed()
  },

  reorderGrid: (from, to) => {
    const s = get()
    if (from === to || from < 0 || to < 0 || from >= s.grid.length || to >= s.grid.length) return
    const grid = [...s.grid]
    const [cell] = grid.splice(from, 1)
    grid.splice(to, 0, cell)
    set({ grid })
  },

  claimDropTag: (id, tag) => {
    const s = get()
    const drop = s.pendingDrops.find((d) => d.id === id)
    if (!drop || !drop.tags.includes(tag)) return false
    // Remove just the acted-on tag; keep the rest so the player can keep
    // adopting/banning the other tags of the same foe. The drop disappears
    // once its last tag is claimed.
    const pendingDrops = withoutDropTag(s.pendingDrops, id, tag)
    if (s.tags.some((t) => t.name.toLowerCase() === tag)) {
      set({ pendingDrops })
      return true
    }
    const stats = deriveTagStats(tag, 1)
    const tags = [...s.tags, { name: tag, level: 1, selected: true, ...stats }]
    set({ tags, pendingDrops })
    get().save()
    return true
  },

  /**
   * Ban a tag FOR GOOD.
   *
   * The durable half is the user's blocklist.json: the main process merges the
   * term into the authoritative list and hands it back, so every later query
   * carries `-term` and the renderer post-filter drops the post. The runtime
   * exclude list (capped at 100) is a SECONDARY, best-effort half — it must
   * never be able to veto the ban, which is what the old code did: a
   * duplicate or a full list made `addUserExclude` refuse, the ban never
   * reached the blocklist, and the tag came back.
   */
  banTag: async (raw) => {
    const t = String(raw || '').toLowerCase().trim()
    if (!t) return false
    const res = await banTagsInBlocklist([t])
    if (!res.ok) {
      // Honest failure: the term is NOT banned, so say so instead of
      // pretending the ban landed.
      get().notify(`Could not ban "${t}" — ${res.error || 'the blocklist write failed'}`)
      return false
    }
    // Runtime exclude (best-effort; the durable ban already landed).
    const s = get()
    if (!s.userExcludes.includes(t) && s.userExcludes.length < MAX_USER_EXCLUDES) {
      setUserExcludes([...s.userExcludes, t])
      set({ userExcludes: getUserExcludes() })
    }
    // The foes already on screen must go too — the back arrow included.
    const purged = purgeFoesWithTag(get(), t)
    const gridFill = isGridMode(get().viewMode)
      ? fillGrid(purged.grid, purged.queue, tierForXp(get().xp), gridSizeForMode(get().viewMode))
      : null
    set({ ...purged, ...(gridFill ?? {}) })
    // Grid mode has no single current foe: advanceFeed would promote a stray
    // one out of the queue and break the board.
    if (!isGridMode(get().viewMode) && !get().current && get().queue.length > 0) get().advanceFeed()
    get().save()
    return true
  },

  claimDropAntiTag: async (id, tag) => {
    const s = get()
    const drop = s.pendingDrops.find((d) => d.id === id)
    if (!drop || !drop.tags.includes(tag)) return false
    // Only drop the tag from the drop if the DURABLE ban landed; a failed
    // write stays visible so the player can still dismiss it (and retry).
    const banned = await get().banTag(tag)
    if (!banned) return false
    set({ pendingDrops: withoutDropTag(get().pendingDrops, id, tag) })
    return true
  },

  dismissDrop: (id) => {
    set((s) => ({ pendingDrops: s.pendingDrops.filter((d) => d.id !== id) }))
  },

  buyTag: (name) => {
    const s = get()
    const idx = s.tags.findIndex((t) => t.name === name)
    if (idx === -1) return false
    const inflation = inflationMultiplier(s.purchases)
    const res = buyTagLevel(s.tags[idx], s.points, inflation)
    if (!res) return false
    const tags = [...s.tags]
    tags[idx] = res.tag
    const purchases = s.purchases + 1
    const next = { ...s, tags, points: res.points, purchases }
    set({ tags, points: res.points, purchases, ...progress(next, s.xp) })
    return true
  },

  toggleTag: (name) => {
    const s = get()
    const idx = s.tags.findIndex((t) => t.name === name)
    if (idx === -1) return false
    const next = toggleTagLevel(s.tags[idx])
    if (!next) return false
    const tags = [...s.tags]
    tags[idx] = next
    // Intent changed: old-tag memo slots and the picture cache must not serve again.
    void imageCache.clearFeedCache()
    clearClickerPictureCache()
    if (next.selected === false) {
      // Deselected: drop its unseen tagged posts now (untagged posts can't
      // be attributed; gallery/past kept).
      const drop = (p: BooruPost) => postMatchesIntent(p, name) && p.tags.length > 0
      set({
        tags,
        queue: s.queue.filter((p) => !drop(p)),
        grid: s.grid.filter((c) => !drop(c.post)),
        current: s.current && drop(s.current) ? null : s.current,
      })
    } else {
      set({ tags })
      // Tag turned on: pull a fresh list for it now, instead of waiting
      // for the queue to run dry. The round appends behind the current foe.
      void get().fetchFeed()
    }
    return true
  },

  soloTag: (name) => {
    const next = soloTagList(get().tags, name)
    if (!next) return false
    // Intent narrowed to one tag: drop the old-tag memo, flush unseen
    // posts from every other tag, then refill from the solo tag at once.
    void imageCache.clearFeedCache()
    clearClickerPictureCache()
    const s = get()
    const keep = (p: BooruPost) => postMatchesIntent(p, name)
    set({
      tags: next,
      priorityTag: name,
      queue: s.queue.filter(keep),
      grid: s.grid.filter((c) => keep(c.post)),
      current: s.current && keep(s.current) ? s.current : null,
    })
    void get().fetchFeed()
    return true
  },

  deleteTag: (name) => {
    const s = get()
    const next = removeTagList(s.tags, name)
    if (!next) return false
    // Removal of a tag means removal of its cache: drop the memo and its
    // unseen posts now (gallery/past history and bytes kept).
    void imageCache.clearFeedCache()
    clearClickerPictureCache()
    const drop = (p: BooruPost) => postMatchesIntent(p, name) && p.tags.length > 0
    set({
      tags: next,
      toasts: pushToast(s, `Tag ${name} removed.`),
      queue: s.queue.filter((p) => !drop(p)),
      grid: s.grid.filter((c) => !drop(c.post)),
      current: s.current && drop(s.current) ? null : s.current,
    })
    void get().fetchFeed()
    return true
  },

  mergeTags: (a, b) => {
    const s = get()
    const next = mergeTagList(s.tags, a, b)
    if (!next) return false
    // Consumed pills are gone as queries: drop the memo (queued posts stay,
    // they still match the merged pair's content).
    void imageCache.clearFeedCache()
    clearClickerPictureCache()
    const name = `${a} ${b}`
    set({ tags: next, priorityTag: name, toasts: pushToast(s, `Merged into ${name} — combined search, best level kept.`) })
    void get().fetchFeed()
    return true
  },

  addCustomTag: async (raw) => {
    const verdict = validateCustomTag(raw)
    if (!verdict.ok) {
      const why =
        verdict.reason === 'empty'
          ? 'Type a tag first.'
          : verdict.reason === 'too-short'
            ? 'Tag too short.'
            : verdict.reason === 'too-long'
              ? 'Tag too long (40 max).'
              : verdict.reason === 'noise'
                ? 'That tag carries no content — try another.'
                : 'That tag is blocked — try another.'
      return { added: false, message: why }
    }
    const s = get()
    if (s.tags.some((t) => t.name.toLowerCase() === verdict.name)) {
      return { added: false, message: `Already have ${verdict.name}.` }
    }
    // No waiting on a load: the tag joins NOW (cost decided from local
    // stats alone), steering the next round via priorityTag below. The
    // live probe runs in the background afterwards and only warns — a
    // slow/empty source round must never refuse or delay the add.
    // The first FREE_TAG_PICKS are free,
    // counted LIFETIME: deleting a tag must not refund a pick (or inflation
    // never rises). After that a new tag costs its level-1 price × inflation.
    const snap = get()
    const stats = deriveTagStats(verdict.name, 1)
    const ownedCount = snap.tags.filter((t) => t.level > 0).length
    const cost = newTagCost(stats, inflationMultiplier(snap.purchases))
    const free = Math.max(0, FREE_TAG_PICKS - snap.freePicksUsed)
    if (free === 0 && snap.points < cost) {
      return { added: false, message: `Needs ${cost} pts — after ${FREE_TAG_PICKS} free picks new tags cost points.` }
    }
    const owned: OwnedTag = { name: verdict.name, level: 1, selected: true, ...stats }
    const purchases = snap.purchases + (free === 0 ? 1 : 0)
    const freePicksUsed = snap.freePicksUsed + (free > 0 ? 1 : 0)
    const points = free === 0 ? snap.points - cost : snap.points
    const next = { ...snap, tags: [...snap.tags, owned], points, purchases, freePicksUsed }
    const prog = progress(next, snap.xp)
    set({
      tags: next.tags,
      points,
      purchases,
      freePicksUsed,
      priorityTag: verdict.name,
      achievements: prog.achievements,
      toasts: [...prog.toasts, { id: toastSeq++, msg: free > 0
        ? `Custom tag added: ${verdict.name} (free pick ${ownedCount + 1}/${FREE_TAG_PICKS})`
        : `Custom tag bought: ${verdict.name} (${cost} pts)` }],
    })
    // The panel is now the ONE place a feed starts. Adding the first tag
    // must pull a round immediately, or the clicker would sit on the offline
    // card until something else happened to fetch.
    void imageCache.clearFeedCache()
    clearClickerPictureCache()
    void get().fetchFeed()
    // Background probe (silent: it must not mark the pool seen): only warns.
    void fetchPosts({ tags: verdict.name, limit: 5, page: 0, probe: true, silent: true })
      .then((probe) => {
        if (!probe.ok || probe.posts.length === 0) {
          const cur = get()
          set({
            toasts: [...cur.toasts, { id: toastSeq++, msg: `No live results for ${verdict.name} yet — check the spelling.` }],
          })
        }
      })
      .catch(() => { /* offline probe: the tag stays, results may come later */ })
    return { added: true, message: `Added ${verdict.name} — steering the feed.` }
  },

  refreshTagMarket: async () => {
    const s = get()
    if (s.fetching) return
    set({ fetching: true })
    try {
      // Player-owned tags only — no hardcoded seeds. Nothing owned: the market
      // waits for custom tags added in the Tags tab or drained-foe discovery.
      const owned = feedQuery(s.tags)
      if (owned.length === 0) return
      const q = buildRoundQueries({ pills: owned, count: 1 })
      if (q.length === 0) return
      // Silent: market discovery must not mark the pool seen — those pictures
      // still belong to future feed rounds.
      const res = await fetchPosts({ tags: q[0], limit: 30, silent: true })
      // Merge against FRESH owned state: a level bought or selected while the
      // request was in flight must survive the refresh.
      const fresh = get().tags
      const prev = new Map(fresh.map((t) => [t.name, t]))
      let offers: OwnedTag[]
      if (res.ok && res.posts.length > 0) {
        offers = rankTags(res.posts.flatMap((p) => p.tags))
          .slice(0, 24)
          .map(({ name, frequency }) => {
            const old = prev.get(name)
            return {
              name,
              level: old?.level ?? 0,
              selected: old ? old.selected ?? old.level > 0 : false,
              ...deriveTagStats(name, frequency),
            }
          })
      } else {
        // Feed down: keep the current market as-is (owned tags always kept below).
        offers = fresh.filter((t) => t.level === 0)
      }
      const keptOwned = fresh.filter(
        (t) => t.level > 0 && !offers.some((o) => o.name === t.name),
      )
      set({ tags: [...offers, ...keptOwned] })
    } finally {
      releaseFetch()
    }
  },

  toggleFeedCategory: (cat: 'real' | 'hentai') => {
    const s = get()
    let nextReal = s.allowReal
    let nextHentai = s.allowHentai
    if (cat === 'real') {
      nextReal = !s.allowReal
    } else {
      nextHentai = !s.allowHentai
    }
    if (!nextReal && !nextHentai) {
      if (cat === 'real') nextReal = true
      else nextHentai = true
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('gmatch.feed.allowReal', nextReal ? '1' : '0')
        localStorage.setItem('gmatch.feed.allowHentai', nextHentai ? '1' : '0')
      }
    } catch { /* ignore */ }
    set({ allowReal: nextReal, allowHentai: nextHentai, queue: [] })
    void get().fetchFeed()
  },

  fetchFeed: async (opts?: { manual?: boolean }) => {
    const s = get()
    if (s.fetching) {
      // Latch it instead of dropping it. A request that arrives while a round
      // is in flight was almost always a KO/advance that ran the queue dry,
      // and silently discarding it left the feed stuck on a picture the player
      // had already used. One pending round is enough — the feed only ever
      // needs "give me something new once", and coalescing avoids a pile-up
      // when several KOs land together.
      feedRerunPending = true
      return
    }
    if (opts?.manual) {
      // Manual retry starts clean: cancel pending auto-timer, reset backoff,
      // lift mirror cooldowns. First click must work when sources are up.
      clearFeedRetry()
      clearMirrorCooldowns()
    }
    try {
      set({ fetching: true })
      let cursor = s.feedCursor
      let posts: BooruPost[] | null = null
      // Seen-exhausted (not broken): gentle path — no backoff escalation,
      // distinct UI copy; auto-poll still recovers.
      let emptyFreshRound = false
      // Player-owned sources first: custom URLs / local folders need no tags,
      // so they also feed fresh setups. Built-ins stay as the fallback.
      const customs = (s.customSources || []).filter((c) => c.enabled)
      if (customs.length > 0) {
        const customPosts = await sampleCustomSources(customs, 10)
        // The renderer's booru path gates these; custom URLs do not go through
        // it, so apply the SAME canonical blocklist/exclude rule here.
        const safe = customPosts.filter((p) => !anyTagBlocked(p.tags ?? []))
        if (safe.length > 0) posts = shufflePosts(safe)
      }
      if (!posts) {
        const owned = feedQuery(s.tags)
        // Round-robin: ONE player-owned tag per fetch, rotating. No owned tags
        // (setup not done / melted): stay offline — setup picks drive the feed.
        if (owned.length === 0) {
          flushPending()
          set({
            current: null,
            queue: [],
            grid: [],
            foeHp: 0,
            foeMaxHp: 0,
            foeClicks: 0,
            feedOffline: true,
            fetching: false,
          })
          return
        }
        // Smart rotation: a random single-pill subset every round (merged
        // pills stay intact — combos exist ONLY via merge). Recent round keys
        // are refused, so consecutive rounds never repeat queries. A fresh
        // pick/solo (priorityTag) force-steers its round, then decays back
        // into the mix once its batch lands.
        const force = s.priorityTag && owned.includes(s.priorityTag) ? s.priorityTag : null
        const picks = buildRoundQueries({
          pills: owned,
          count: Math.min(PILLS_PER_ROUND, owned.length),
          forceInclude: force,
          recentKeys: s.recentQueryKeys,
          recentTags: s.recentTags,
        })
        setFeedIntent(picks)
        set({
          recentQueryKeys: [...s.recentQueryKeys, roundQueryKey(picks)].slice(-RECENT_QUERY_DEPTH),
          recentTags: [...s.recentTags, ...picks].slice(-RECENT_TAG_WINDOW),
        })
        const priority = force
        // Dev fallback pays per post: fetch a small round and let the main
        // process' parsed-post memo serve repeats instead of re-parsing them.
        const batchLimit = isGridMode(get().viewMode) ? 18 : 10
        const res = await fetchPostsMulti({ tags: picks, limit: batchLimit, priority, allowReal: s.allowReal, allowHentai: s.allowHentai, fresh: true })
        // Dev-only round trace: which query won which source (wrong-tag
        // reports become a one-line answer). Stripped from prod builds and
        // silent under vitest.
        if (res && import.meta.env.DEV && import.meta.env.MODE !== 'test') {
          console.debug(`[feed] picks=${picks.join('+')} source=${res.source} posts=${res.posts.length} ok=${res.ok}`)
        }
        cursor = s.feedCursor + 1
        // Seen-exhausted (not broken): gentle path — no backoff escalation,
        // distinct UI copy; auto-poll still recovers.
        if (res && !res.ok && (res as { emptyFresh?: boolean }).emptyFresh === true) {
          emptyFreshRound = true
        }
        if (res?.ok && res.posts?.length > 0) {
          // Random order every round — never push API sequence straight to the feed.
          // One canonical safety gate for both custom and booru posts.
          posts = shufflePosts(res.posts.filter((p) => !anyTagBlocked(p.tags ?? [])))
          if (priority) set({ priorityTag: null })
        }
      }
      // A KO may have committed while the awaits were in flight. Flush its held
      // swap BEFORE applying this round, or commitNextFoe would overwrite the
      // freshly fetched queue with the pre-fetch snapshot.
      flushPending()
      if (posts && posts.length > 0) {
        // Success: clear the offline flag + reset the retry backoff.
        clearFeedRetry()
        const foe = foeMaxHp(tierForXp(get().xp))
        // Filter any post already known (queue/grid/past/gallery/current): never repeat
        const existingUrls = new Set([
          ...get().past.map((p) => p.url),
          ...get().gallery.map((g) => g.url),
          ...get().grid.map((c) => c.post.url),
          ...get().queue.map((p) => p.url),
          ...(get().current ? [get().current!.url] : []),
        ])
        const freshPosts = posts.filter((p) => !existingUrls.has(p.url))
        // # ponytail: skip seen posts completely; never repeat into usablePosts
        const usablePosts = freshPosts
        if (usablePosts.length > 0) {
          if (isGridMode(get().viewMode)) {
            // Grid consumes the whole batch: append to the queue, top up squares.
            const target = gridSizeForMode(get().viewMode)
            const q = [...get().queue, ...usablePosts]
            const filled = fillGrid(get().grid, q, tierForXp(get().xp), target)
            set({
              queue: filled.queue,
              grid: filled.grid,
              feedCursor: cursor,
              feedOffline: false,
              feedEmptyFresh: false,
              fetching: false,
            })
            warmFoe(filled.grid[0]?.post ?? null)
            warmBatch(usablePosts)
            return
          }
          // Append, never replace: a background round (tag change, top-up)
          // must not throw away the queue the player is about to walk. Only
          // when there is no current foe does the head of the queue step up
          // (with fresh HP), falling back to the round's head if empty.
          const existing = get().current
          const queueBefore = get().queue
          const promoted = !existing && queueBefore.length > 0
          const current = existing ?? queueBefore[0] ?? usablePosts[0]
          const queue = [
            ...(promoted ? queueBefore.slice(1) : queueBefore),
            ...(existing || promoted ? usablePosts : usablePosts.slice(1)),
          ]
          set({
            current,
            queue,
            foeHp: existing ? get().foeHp : foe,
            foeMaxHp: existing ? get().foeMaxHp : foe,
            foeClicks: existing ? get().foeClicks : 0,
            feedCursor: cursor,
            feedOffline: false,
            feedEmptyFresh: false,
            fetching: false,
          })
          warmFoe(queue[0] ?? null)
          warmBatch(usablePosts)
        } else {
          scheduleFeedRetry()
          set({ fetching: false })
        }
      } else {
        // Sources unreachable or pool exhausted: keep the game playable.
        // Seen-exhausted polls gently (fixed 5s, no escalation, no cursor
        // advance) since recovery just needs new tags, not backoff.
        if (emptyFreshRound) scheduleFeedRetry(true)
        else scheduleFeedRetry()
        if (isGridMode(get().viewMode)) {
          // Only use live, unseen queue posts — never recycle past.
          const target = gridSizeForMode(get().viewMode)
          const filled = fillGrid(get().grid, get().queue, tierForXp(get().xp), target)
          set({
            fetching: false,
            feedOffline: filled.grid.length === 0,
            feedEmptyFresh: emptyFreshRound,
            grid: filled.grid,
            queue: filled.queue,
          })
        } else {
          const keep = get().current
          set({
            current: keep,
            queue: get().queue, // NEVER pull from past
            foeHp: keep ? get().foeHp : 0,
            foeMaxHp: keep ? get().foeMaxHp : 0,
            foeClicks: keep ? get().foeClicks : 0,
            feedOffline: !keep && get().queue.length === 0,
            feedEmptyFresh: emptyFreshRound,
            fetching: false,
          })
        }
      }
    } finally {
      // Every exit from a round lands here, including the early return when
      // there are no owned tags. One release owns both the lock and the latch.
      releaseFetch()
    }
  },

  /** Manual retry from any Retry button: clean slate, then fetch. */
  retryFeedManual: () => {
    clearFeedRetry()
    clearMirrorCooldowns()
    void get().fetchFeed({ manual: true })
  },

  advanceFeed: () => {
    flushPending()
    const s = get()
    // NO eviction here. Moving on is not rejecting: the picture the player
    // just saw stays in the encrypted disk cache, so the BACK arrow brings it
    // back instantly and the cache viewer can still save it. The old code
    // deleted the bytes right after caching them, which made the cache
    // permanently empty and turned BACK into a re-download.
    if (s.queue.length > 0) {
      // Skipping is free but pays nothing — the beaten-or-not choice is the player's.
      // The skipped foe stays reachable via the back arrow at full HP.
      // RANDOM pick (not the queue head): a small pool + sequential walk is what
      // made the same pictures repeat in order. A random unseen index keeps it fresh.
      const foe = foeMaxHp(tierForXp(s.xp))
      const idx = Math.floor(Math.random() * s.queue.length)
      const next = s.queue[idx]
      const queue = [...s.queue.slice(0, idx), ...s.queue.slice(idx + 1)]
      set({
        current: next,
        queue,
        past: pushPast(s.past, s.current),
        foeHp: foe,
        foeMaxHp: foe,
        foeClicks: 0,
        feedOffline: false,
      })
      warmFoe(next)
      // Top up in the background while the queue runs low, so the stage
      // never stalls on an empty queue between foes.
      if (queue.length >= 1 && queue.length <= 4 && !get().fetching) void get().fetchFeed()
    } else {
      if (s.current) set({ past: pushPast(s.past, s.current) })
      void s.fetchFeed()
    }
  },

  goBack: () => {
    flushPending()
    const s = get()
    if (s.past.length === 0) return false
    const prev = s.past[s.past.length - 1]
    // Forward stays intact: the current image waits at the queue front.
    const queue = s.current ? [s.current, ...s.queue] : s.queue
    // Beaten foes come back with no battle, like re-features: drained on a KO
    // (marked in history) or explicitly kept since. Either way the back
    // arrow is for Keep/Capture, never a second bonus.
    const beaten = prev.beaten === true || s.gallery.some((g) => g.url === prev.url)
    const foe = beaten ? 0 : foeMaxHp(tierForXp(s.xp))
    set({
      past: s.past.slice(0, -1),
      current: prev,
      queue,
      foeHp: foe,
      foeMaxHp: foe,
      foeClicks: 0,
      feedOffline: false,
    })
    return true
  },

  /**
   * Save a picture the device already holds (the cache viewer) to the
   * gallery.
   *
   * The bytes are captured durably, exactly like a drained foe: the keep is
   * only 'persisted' once the bytes are fetched, hashed and read back. The
   * cache already holds them, so `persistKeepsake` reads them from the
   * encrypted disk cache instead of the network.
   */
  addGalleryImage: (url, tags) => {
    const s = get()
    const src = String(url || '').trim()
    if (!src) return false
    if (s.gallery.some((g) => g.url === src)) return false
    const now = Date.now()
    // The clicker history knows the tags of a picture the player saw; use
    // them when the caller has none (the cache index carries urls only).
    const known = s.past.find((p) => p.url === src)
    const tagList = (tags && tags.length ? tags : known?.tags ?? []).slice(0, 24)
    const rarityBase = rarityBaseForPost(src)
    const img: GalleryImage = {
      id: `cache:${now}:${s.gallery.length}`,
      url: src,
      tags: tagList,
      rarityBase,
      clicks: 0,
      rarity: imageRarity(rarityBase, s.gallery.length, 0),
      boughtAt: now,
      saveState: 'downloading',
    }
    kickKeepsakePersist(img)
    set({ gallery: [...s.gallery, img], totalGallerySaved: s.totalGallerySaved + 1 })
    get().save()
    return true
  },

  skipGrid: () => {
    flushPending()
    const s = get()
    if (!isGridMode(s.viewMode) || s.grid.length === 0) return
    // The skipped board stays reachable through the undo stack, so its bytes
    // stay in the cache (the 500MB LRU is what bounds the cache).
    const gridPast = [...s.gridPast, s.grid].slice(-GRID_HISTORY_CAP)
    // Fresh board: every square refills from the queue head (fetch tops up).
    const target = gridSizeForMode(s.viewMode)
    const filled = fillGrid([], s.queue, tierForXp(s.xp), target)
    set({ grid: filled.grid, queue: filled.queue, gridPast, feedOffline: false })
    // ponytail: refill when board has gaps OR queue falls below 2 boards ahead (18)
    if ((filled.grid.length < target || filled.queue.length < target * 2) && !s.fetching) void s.fetchFeed()
  },

  purgePost: (post) => {
    flushPending()
    const s = get()
    void imageCache.evictImage(post.url)
    // "Never show this again" applies everywhere, not just to the visible
    // tile: a purged foe used to survive in the queue and the back-arrow
    // history (with its bytes already evicted), so it came straight back.
    // The foe promoted off the queue also needs its OWN full HP bar — the
    // old code left the drained foe's remaining HP on the replacement.
    const purgingCurrent = !!s.current && s.current.id === post.id
    const queue = s.queue.filter((p) => p.id !== post.id)
    const nextCurrent = purgingCurrent ? queue[0] ?? null : s.current
    const freshHp = foeMaxHp(tierForXp(s.xp))
    set({
      current: nextCurrent,
      queue: purgingCurrent ? queue.slice(1) : queue,
      past: s.past.filter((p) => p.id !== post.id),
      grid: isGridMode(s.viewMode) ? s.grid.filter((c) => c.post.id !== post.id) : s.grid,
      gridPast: s.gridPast.map((cells) => cells.filter((c) => c.post.id !== post.id)),
      ...(purgingCurrent
        ? { foeHp: nextCurrent ? freshHp : 0, foeMaxHp: nextCurrent ? freshHp : 0, foeClicks: 0 }
        : {}),
    })
    warmFoe(nextCurrent)
    // Learn: the 3 rarest content tags become anti-tags, but never a tag the
    // player is actively feeding on (intent beats the algorithm).
    const feed = new Set(feedQuery(s.tags))
    const content = rankTags(post.tags)
      .map((t) => t.name)
      .filter((t) => !isNoise(t) && !feed.has(t))
    const learn = content.filter((t) => !s.userExcludes.includes(t)).slice(0, 3)
    for (const t of learn) get().addUserExclude(t)
    // Pairs are learned from ALL content tags (not just the newly excluded
    // ones): the co-occurrence gate fires at count>=2 even if intent later
    // frees a tag from exclusion.
    const coRules = learnPurge(content.slice(0, 6), get().coRules)
    setCoRules(coRules)
    const cur = get()
    set({ coRules, toasts: pushToast(cur, learn.length ? `Purged — excluded: ${learn.join(', ')}` : 'Purged — will not return.') })
    cur.save()
  },

  undoGrid: () => {
    flushPending()
    const s = get()
    if (s.gridPast.length === 0) return false
    const prev = s.gridPast[s.gridPast.length - 1]
    set({ grid: prev, gridPast: s.gridPast.slice(0, -1), feedOffline: false })
    return true
  },

  featureImage: (id) => {
    flushPending()
    const s = get()
    const img = s.gallery.find((g) => g.id === id)
    if (!img) return
    // Already beaten: re-featuring shows it with no HP bar and no battle.
    set({
      current: { id: img.id, url: img.url, tags: img.tags, kind: img.kind, preview: img.preview },
      foeHp: 0,
      foeMaxHp: 0,
      foeClicks: 0,
      feedOffline: false,
    })
  },

  setBackground: (url) => {
    set({ backgroundUrl: url })
  },

  /** Permanently delete a keepsake from the gallery (never blocks play). */
  removeGalleryImage: (id) => {
    const s = get()
    const img = s.gallery.find((g) => g.id === id)
    if (!img) return false
    const gallery = s.gallery.filter((g) => g.id !== id)
    set({
      gallery,
      backgroundUrl: s.backgroundUrl === img.url ? null : s.backgroundUrl,
    })
    // Vault (opt-in): unpin + delete the bytes — gone means gone.
    if (img.url) {
      vaultUnpin(img.url)
      vaultRemove(img.url)
    }
    get().save()
    return true
  },

  popCap: (capId) => {
    // Retired ids stay in CAPS so an old save still resolves, but nothing may
    // BUY one: at cost 0 they were free no-ops in the machine.
    if (!ALL_CAP_IDS.includes(capId)) return false
    const s = get()
    if (!Number.isFinite(s.points)) return false
    const now = Date.now()
    const live = activeCaps(s.caps, now)
    const owned = capStacks(live, capId, now).count
    const cost = capPrice(capId, owned) // disclosed next price — same helper the UI reads
    if (s.points < cost) return false
    const def = CAPS[capId]
    const next: GameState = {
      ...s,
      points: s.points - cost,
      caps: popCapList(live, capId, now),
      capsUsed: s.capsUsed.includes(capId) ? s.capsUsed : [...s.capsUsed, capId],
    }
    next.toasts = pushToast(
      next,
      `${def.name} popped — x${capStackMultiplier(capId, owned + 1)} click, permanent`,
    )
    set({
      points: next.points,
      caps: next.caps,
      capsUsed: next.capsUsed,
      ...progress(next, s.xp),
    })
    return true
  },

  spendShards: (amount) => {
    // Caller passes the node's shardsSpent verbatim; a replay reports 0, which
    // is a successful no-op rather than a second deduction.
    if (amount === 0) return true
    const s = get()
    if (!Number.isSafeInteger(amount) || amount < 0 || s.shards < amount) return false
    set({ shards: s.shards - amount })
    get().save()
    return true
  },

  redeemCollection: (cards) => {
    const list = cards as readonly CollectionCard[]
    const setId = collectionSetId(list)
    const s = get()
    if (s.claimedCollections.includes(setId)) return null
    // Only a real set can be claimed: the caller passes one group's cards, so
    // re-group them here rather than trusting an arbitrary id list.
    if (!groupIntoCollections(list).some((set) => set.setId === setId)) return null
    const bonus = collectionBonus(list)
    const next = {
      ...s,
      points: s.points + bonus.pts,
      shards: s.shards + bonus.shards,
      totalShardsEarned: s.totalShardsEarned + bonus.shards,
      claimedCollections: [...s.claimedCollections, setId],
    }
    set({
      points: next.points,
      shards: next.shards,
      totalShardsEarned: next.totalShardsEarned,
      claimedCollections: next.claimedCollections,
      ...progress(next, s.xp),
    })
    get().save()
    return bonus
  },

  brainmelt: () => {
    flushPending()
    const s = get()
    if (!canBrainmelt(tierForXp(s.xp))) return false
    const out = applyBrainmelt({
      points: s.points,
      totalEarned: s.totalEarned,
      xp: s.xp,
      tags: s.tags,
      caps: s.caps,
      gallery: s.gallery,
      shards: s.shards,
      achievements: s.achievements,
      prestigeCount: s.prestigeCount,
    })
    const next: GameState = {
      ...s,
      points: 0,
      totalEarned: 0,
      xp: 0,
      tags: [],
      caps: [],
      // A new run cannot inherit the old run's battle: those foes and drops
      // would keep paying and stay claimable after the reset.
      current: null,
      queue: [],
      past: [],
      grid: [],
      gridPast: [],
      foeHp: 0,
      foeMaxHp: 0,
      foeClicks: 0,
      pendingDrops: [],
      pendingNext: null,
      // A new run starts with a cold combo: carrying the old streak across a
      // prestige would pay an unearned heat multiplier on the first click.
      heatStreak: 0,
      lastClickAt: 0,
      shards: out.shards,
      totalShardsEarned: s.totalShardsEarned + out.shardsGained,
      prestigeCount: out.prestigeCount,
    }
    next.toasts = pushToast(next, `BRAINMELT — +${out.shardsGained} corruption shards`)
    set({
      points: 0,
      totalEarned: 0,
      xp: 0,
      tags: [],
      caps: [],
      current: null,
      queue: [],
      past: [],
      grid: [],
      gridPast: [],
      foeHp: 0,
      foeMaxHp: 0,
      foeClicks: 0,
      pendingDrops: [],
      pendingNext: null,
      heatStreak: 0,
      lastClickAt: 0,
      shards: out.shards,
      totalShardsEarned: next.totalShardsEarned,
      prestigeCount: out.prestigeCount,
      ...progress(next, s.xp),
    })
    return true
  },

  /**
   * Cap housekeeping + the passive shard trickle. Points still move on clicks
   * alone; the clock only banks WHOLE idle shards (carry lives outside the
   * store) and expires legacy timed caps. A tick with neither returns without
   * touching the store — no once-a-second re-render.
   */
  tick: (dtMs = 1000) => {
    const s = get()
    // A frozen/long-hidden window must not bank an 8-hour backlog in one
    // tick: the clock pays at most one interval's worth per call.
    const dt = Math.min(Math.max(0, dtMs ?? 1000), IDLE_SHARD_INTERVAL_MS)
    const accrual = idleShardAccrual(dt, idleCarryMs, s.idleShardsEarned)
    idleCarryMs = accrual.carryMs
    const live = activeCaps(s.caps, Date.now())
    const capChanged = live.length !== s.caps.length
    if (accrual.shards === 0) {
      if (capChanged) set({ caps: live })
      return
    }
    set({
      ...(capChanged ? { caps: live } : {}),
      shards: s.shards + accrual.shards,
      totalShardsEarned: s.totalShardsEarned + accrual.shards,
      idleShardsEarned: s.idleShardsEarned + accrual.shards,
    })
  },
  save: () => {
    const s = get()
    const now = Date.now()
    const data: SaveData = {
      ...defaultSave(now),
      version: SAVE_VERSION,
      points: s.points,
      totalEarned: s.totalEarned,
      xp: s.xp,
      clickCount: s.clicks,
      critCount: s.crits,
      shards: s.shards,
      totalShardsEarned: s.totalShardsEarned,
      idleShardsEarned: s.idleShardsEarned,
      idleCarryMs,
      freePicksUsed: s.freePicksUsed,
      purchases: s.purchases,
      prestigeCount: s.prestigeCount,
      tags: s.tags,
      gallery: s.gallery,
      totalGallerySaved: s.totalGallerySaved,
      caps: activeCaps(s.caps, now),
      capsUsed: s.capsUsed,
      achievements: s.achievements,
      collectedOfflineEarnings: s.collectedOfflineEarnings,
      ageAccepted: s.ageVerified,
      defeated: s.defeated,
      maxHeatStreak: Math.max(s.maxHeatStreak, s.heatStreak),
      backgroundUrl: s.backgroundUrl,
      viewMode: s.viewMode,
      userExcludes: s.userExcludes,
      coRules: s.coRules,
      customSources: s.customSources,
      collections: { claimedIds: s.claimedCollections },
      allowReal: s.allowReal,
      allowHentai: s.allowHentai,
      lastSeenAt: now,
    }
    writeStorage(serialize(data))
    set({ lastSaved: now, lastSeenAt: now })
  },

  load: () => {
    const s = get()
    if (s.loaded) return
    activeSlot = saveKey() // pin: this run now owns exactly this slot
    const d = deserialize(readStorage()) ?? defaultSave()
    const now = Date.now()
    idleCarryMs = d.idleCarryMs
    // No fallback offers: the player's own picks (or nothing) drive the feed.
    const tags = d.tags
    const userExcludes = d.userExcludes
    setUserExcludes(userExcludes)
    setCoRules(d.coRules)
    // JSON turns Infinity into null — restore permanent pops; legacy timed
    // entries keep their expiry and prune via activeCaps as before.
    const caps = activeCaps(
      d.caps.map((c) => ({
        ...c,
        expiresAt: Number.isFinite(c.expiresAt) ? c.expiresAt : Number.POSITIVE_INFINITY,
      })),
      now,
    )

    set({
      // Foes, HP, drops and heat are session-only: not in the save, so an
      // identity switch hands the new wallet a cold run.
      ...freshSession(),
      loaded: true,
      points: d.points,
      totalEarned: d.totalEarned,
      xp: d.xp,
      clicks: d.clickCount,
      crits: d.critCount,
      shards: d.shards,
      totalShardsEarned: d.totalShardsEarned,
      idleShardsEarned: d.idleShardsEarned,
      purchases: d.purchases,
      freePicksUsed: d.freePicksUsed,
      prestigeCount: d.prestigeCount,
      tags,
      userExcludes,
      coRules: d.coRules,
      customSources: d.customSources,
      claimedCollections: d.collections?.claimedIds ?? [],
      allowReal: d.allowReal !== false,
      allowHentai: d.allowHentai !== false,
      gallery: d.gallery,
      totalGallerySaved: d.totalGallerySaved,
      caps,
      capsUsed: d.capsUsed,
      achievements: d.achievements,
      collectedOfflineEarnings: d.collectedOfflineEarnings,
      ageVerified: d.ageAccepted,
      defeated: d.defeated,
      maxHeatStreak: d.maxHeatStreak,
      backgroundUrl: d.backgroundUrl,
      viewMode: d.viewMode,
      lastSeenAt: now,
    })
    // A keep interrupted mid-download (or failed) stays retryable across
    // launches: re-kick the persist lane for its bytes.
    for (const img of d.gallery) {
      if (img.url && (img.saveState === 'downloading' || img.saveState === 'failed')) kickKeepsakePersist(img)
    }
  },

  reload: () => {
    set({ loaded: false })
    get().load()
  },

  verifyAge: () => {
    set({ ageVerified: true })
    get().save()
  },

  addUserExclude: (raw) => {
    const t = String(raw).toLowerCase().trim()
    if (!t || t.length > 40) return false
    const s = get()
    if (s.userExcludes.includes(t) || s.userExcludes.length >= MAX_USER_EXCLUDES) return false
    const next = [...s.userExcludes, t]
    setUserExcludes(next)
    set({ userExcludes: getUserExcludes() })
    get().save()
    return true
  },

  removeUserExclude: (term) => {
    const t = String(term).toLowerCase().trim()
    const s = get()
    if (!s.userExcludes.includes(t)) return false
    const next = s.userExcludes.filter((x) => x !== t)
    setUserExcludes(next)
    set({ userExcludes: getUserExcludes() })
    get().save()
    return true
  },

  /** Cap: 20 sources, 500 URLs each (enforced again at load). */
  addUrlSource: (label, rawUrls) => {
    const clean = [...new Set(rawUrls.map((u) => String(u).trim()).filter((u) => u && isCustomMediaUrl(u)))].slice(0, 500)
    if (clean.length === 0) return { added: false, message: 'No usable image/video links — paste direct http(s) media URLs.' }
    const s = get()
    if (s.customSources.length >= 20) return { added: false, message: 'Source limit reached (20) — remove one first.' }
    const source: CustomSource = {
      id: `u${Date.now().toString(36)}`,
      label: label.trim().slice(0, 60) || 'Custom links',
      kind: 'urls',
      enabled: true,
      urls: clean,
      folderId: null,
      folderPath: null,
      addedAt: Date.now(),
    }
    set({ customSources: [...s.customSources, source] })
    get().save()
    return { added: true, message: `Added “${source.label}” (${clean.length} links).` }
  },

  addFolderSource: (folderId, folderPath, label) => {
    const s = get()
    if (s.customSources.some((c) => c.kind === 'folder' && c.folderId === folderId)) {
      return { added: false, message: 'That folder is already a source.' }
    }
    if (s.customSources.length >= 20) return { added: false, message: 'Source limit reached (20) — remove one first.' }
    const base = String(folderPath).split(/[/\\]/).filter(Boolean).pop() || 'Local folder'
    const source: CustomSource = {
      id: `f${Date.now().toString(36)}`,
      label: (label || '').trim().slice(0, 60) || base.slice(0, 60),
      kind: 'folder',
      enabled: true,
      urls: [],
      folderId,
      folderPath: String(folderPath),
      addedAt: Date.now(),
    }
    set({ customSources: [...s.customSources, source] })
    get().save()
    return { added: true, message: `Added folder “${source.label}”.` }
  },

  removeCustomSource: (id) => {
    const s = get()
    const doomed = s.customSources.find((c) => c.id === id)
    set({ customSources: s.customSources.filter((c) => c.id !== id) })
    if (doomed?.kind === 'folder' && doomed.folderId && typeof window !== 'undefined') {
      void window.gmatch?.customRemoveFolder?.(doomed.folderId).catch(() => {})
    }
    get().save()
  },

  toggleCustomSource: (id) => {
    const s = get()
    set({ customSources: s.customSources.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c)) })
    get().save()
  },

  notify: (msg) => {
    const s = get()
    set({ toasts: pushToast(s, msg) })
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  clearToasts: () => set({ toasts: [] }),

  resetGame: () => {
    idleCarryMs = 0
    setUserExcludes([])
    clearSeenMemory()
    set({ ...freshData() })
  },
}))

/**
 * Point the idle save at the slot the active identity owns (plan A1). Called
 * when the identity changes (login, account restore, logout):
 *  1. persist the in-memory run into the slot it was loaded from,
 *  2. migrate a pre-login plain save into a fresh identity slot (never the
 *     other way round, and never over an account's existing save),
 *  3. reload from the new slot.
 */
export function syncIdleSaveSlotToIdentity(): void {
  if (activeSlot === null) return // nothing loaded yet — load() pins the right slot
  const next = saveKey()
  if (next === activeSlot) return
  const previous = activeSlot
  // Nothing may be lost when the slot swaps (the run keeps its own slot).
  try { useGame.getState().save() } catch { /* in-memory only */ }
  try {
    if (
      typeof localStorage !== 'undefined' &&
      next !== SAVE_KEY &&
      previous === SAVE_KEY &&
      !localStorage.getItem(next)
    ) {
      const legacy = localStorage.getItem(SAVE_KEY)
      if (legacy) localStorage.setItem(next, legacy)
    }
  } catch { /* storage unavailable */ }
  useGame.getState().reload()
}

/** --- test seam --- */
export function __resetSaveSlotForTests(): void {
  activeSlot = null
}
