import type { ActiveCap, CapId, CustomSource, GalleryImage, OwnedTag, ViewMode } from './types'

export const SAVE_KEY = 'gmatch.save.v1'
export const SAVE_VERSION = 3
/**
 * Version-keyed one-time full-run reset (SPEC §11). The flag lives INSIDE the
 * save, not in a bare localStorage key, so it always travels with the state it
 * reset — a separate key could be set before the zeroed save reached disk and
 * old progress would come straight back after a close before autosave.
 */
export const CLICKER_RESET_FLAG = 'gmatch.clicker.reset.v1'
/**
 * Saves written by v1/v2 of the clicker are still real player runs — they just
 * predate the points rename and a few optional fields. They must be migrated,
 * not read as corrupt (which used to wipe the entire run on upgrade).
 */
const LEGACY_SAVE_VERSIONS = new Set([1, 2])

export interface SaveData {
  version: number
  /** Idle-game points (local only; legacy saves call this gp/gc). */
  points: number
  totalEarned: number
  xp: number
  clickCount: number
  critCount: number
  shards: number
  /**
   * Lifetime shards ever EARNED (KO + idle + Brainmelt). `shards` is a current
   * balance a redemption spends, so "never relocks" reads this instead.
   */
  totalShardsEarned: number
  /** Lifetime idle shards banked — bounds the passive trickle across relaunches. */
  idleShardsEarned: number
  /** Sub-shard clock residue, persisted so a relaunch does not restart it. */
  idleCarryMs: number
  /** Lifetime free custom-tag picks — deleting a tag never refunds a pick. */
  freePicksUsed: number
  /** Global tag purchases — each one nudges every future tag price up. */
  purchases: number
  prestigeCount: number
  tags: OwnedTag[]
  gallery: GalleryImage[]
  /** Lifetime keepsakes ever added to the gallery (never drops on delete). */
  totalGallerySaved: number
  caps: ActiveCap[]
  capsUsed: CapId[]
  /** Capsules opened this run — drives the escalating capsule price. Resets on Brainmelt like caps. */
  capsulesOpened?: number
  achievements: string[]
  collectedOfflineEarnings: boolean
  ageAccepted: boolean
  defeated: number
  /** Best heat-combo streak ever (achievement stat; 0 on legacy saves). */
  maxHeatStreak: number
  backgroundUrl: string | null
  viewMode: ViewMode
  /** Player's extra excludes (Config tab). */
  userExcludes: string[]
  /** Co-occurrence pairs learned from purges (T4). */
  coRules: { a: string; b: string; count: number }[]
  /** Player-owned idle feed sources (custom URLs / local folders). */
  customSources: CustomSource[]
  /** One-shot LOCAL collection bonus claims (set ids). No g$, no version bump. */
  collections?: { claimedIds: string[] }
  /** Set once the one-time full-run reset has been applied (SPEC §11). */
  [CLICKER_RESET_FLAG]?: boolean
  allowReal?: boolean
  allowHentai?: boolean
  lastSeenAt: number
}

export function defaultSave(now = Date.now()): SaveData {
  return {
    version: SAVE_VERSION,
    points: 0,
    totalEarned: 0,
    xp: 0,
    clickCount: 0,
    critCount: 0,
    shards: 0,
    totalShardsEarned: 0,
    idleShardsEarned: 0,
    idleCarryMs: 0,
    freePicksUsed: 0,
    purchases: 0,
    prestigeCount: 0,
    tags: [],
    gallery: [],
    totalGallerySaved: 0,
    caps: [],
    capsUsed: [],
    capsulesOpened: 0,
    achievements: [],
    collectedOfflineEarnings: false,
    ageAccepted: false,
    defeated: 0,
    maxHeatStreak: 0,
    backgroundUrl: null,
    viewMode: 'single',
    userExcludes: [],
    coRules: [],
    customSources: [],
    collections: { claimedIds: [] },
    // A fresh install is already at zero — never reset its first real run.
    [CLICKER_RESET_FLAG]: true,
    allowReal: true,
    allowHentai: true,
    lastSeenAt: now,
  }
}

export function serialize(data: SaveData): string {
  // The store rebuilds SaveData from live state on every save, so a flag set
  // only by deserialize would be dropped here. Stamp it on every write.
  return JSON.stringify({ ...data, version: SAVE_VERSION, [CLICKER_RESET_FLAG]: true })
}

/** Returns null for missing/corrupt/wrong-version saves — caller falls back to defaults. */
export function deserialize(raw: string | null | undefined): SaveData | null {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const d = parsed as Partial<SaveData> & { gp?: unknown; totalEarnedGP?: unknown; gc?: unknown; totalEarnedGc?: unknown }
  // v1/v2 carry the same shape (gp/gc era); the field defaults below migrate
  // them forward. Unknown NEWER versions are still rejected: their shape is
  // not known, so guessing would corrupt a run rather than preserve it.
  if (
    typeof d.version !== 'number' ||
    (d.version !== SAVE_VERSION && !LEGACY_SAVE_VERSIONS.has(d.version))
  ) return null
  const num = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
  // Lifetime counters are new; a save that predates them carries no value, so
  // floor at the best evidence it has (the current balance/size) to keep an
  // earned badge from relocking on upgrade. A save that ALREADY carries them is
  // authoritative — the store keeps them >= the balance/size, and trusting a
  // present value keeps a round trip exact.
  const shards = num(d.shards, 0)
  const idleShardsEarned = num(d.idleShardsEarned, 0)
  const gallery = arr<GalleryImage>(d.gallery).map(migrateGalleryImage)
  const totalShardsEarned =
    typeof d.totalShardsEarned === 'number' && Number.isFinite(d.totalShardsEarned)
      ? d.totalShardsEarned
      : Math.max(shards, idleShardsEarned)
  const totalGallerySaved =
    typeof d.totalGallerySaved === 'number' && Number.isFinite(d.totalGallerySaved)
      ? d.totalGallerySaved
      : gallery.length
  const migrated: SaveData = {
    version: SAVE_VERSION,
    [CLICKER_RESET_FLAG]: true,
    // Legacy saves carry gp/gc/totalEarnedGP/totalEarnedGc — same value, renamed.
    points: num(d.points, num(d.gc, num(d.gp, 0))),
    totalEarned: num(d.totalEarned, num(d.totalEarnedGc, num(d.totalEarnedGP, 0))),
    xp: num(d.xp, 0),
    clickCount: num(d.clickCount, 0),
    critCount: num(d.critCount, 0),
    shards,
    totalShardsEarned,
    idleShardsEarned,
    idleCarryMs: num(d.idleCarryMs, 0),
    freePicksUsed: num(d.freePicksUsed, 0),
    purchases: num(d.purchases, 0),
    prestigeCount: num(d.prestigeCount, 0),
    tags: arr<OwnedTag>(d.tags),
    gallery,
    totalGallerySaved,
    caps: arr<ActiveCap>(d.caps),
    capsUsed: arr<CapId>(d.capsUsed),
    capsulesOpened: Math.max(0, Math.floor(num(d.capsulesOpened, 0))),
    achievements: arr<string>(d.achievements),
    collectedOfflineEarnings: d.collectedOfflineEarnings === true,
    ageAccepted: d.ageAccepted === true,
    defeated: num(d.defeated, 0),
    maxHeatStreak: num(d.maxHeatStreak, 0),
    backgroundUrl: typeof d.backgroundUrl === 'string' ? d.backgroundUrl : null,
    viewMode: (['single', 'grid', '1x1', '1x2', '2x2', '3x3'].includes(d.viewMode as string)
      ? d.viewMode
      : 'single') as ViewMode,
    userExcludes: arr<string>(d.userExcludes),
    coRules: (Array.isArray(d.coRules) ? d.coRules : []).filter((r: any) => typeof r?.a === 'string' && typeof r?.b === 'string').slice(0, 200),
    customSources: sanitizeCustomSources((d as Partial<SaveData>).customSources),
    collections: sanitizeCollections(d.collections),
    allowReal: d.allowReal !== false,
    allowHentai: d.allowHentai !== false,
    lastSeenAt: num(d.lastSeenAt, 0),
  }
  // A save with no flag is a run from an earlier build: zero it once. The flag
  // is stamped above and persisted by serialize, so later loads keep progress.
  return d[CLICKER_RESET_FLAG] === true ? migrated : zeroRunState(migrated)
}

/**
 * One-time full-run reset (player decision, SPEC §2/§11). Zero everything a
 * run earns; keep the keepsakes, the 18+ gate, preferences and lifetime
 * keepsake count. `heatStreak`/`lastClickAt` are session-only (freshSession),
 * so they are already 0 on every load and need no handling here.
 */
function zeroRunState(d: SaveData): SaveData {
  return {
    ...d,
    points: 0,
    totalEarned: 0,
    xp: 0,
    clickCount: 0,
    critCount: 0,
    shards: 0,
    totalShardsEarned: 0,
    idleShardsEarned: 0,
    idleCarryMs: 0,
    freePicksUsed: 0,
    purchases: 0,
    prestigeCount: 0,
    tags: [],
    caps: [],
    capsUsed: [],
    capsulesOpened: 0,
    achievements: [],
    defeated: 0,
    maxHeatStreak: 0,
  }
}

/**
 * One-time migration: old saves carried `localStatus`/`localHash` (three
 * fields for one idea). Unify on `localRef` (= sha256 of the bytes) +
 * `saveState`. `localStatus:'local'` means verified bytes => 'persisted' with
 * localRef = the content hash. Bytes already on disk under the hash-derived
 * name are readable by the vault (legacy plaintext rows keep working).
 */
function migrateGalleryImage(g: Partial<GalleryImage>): GalleryImage {
  const out = { ...g } as GalleryImage
  const st = out.saveState ?? (out as any).localStatus
  const hash = out.localRef ?? (out as any).localHash
  if (st === 'local') out.saveState = 'persisted'
  else if (st === 'pending') out.saveState = 'downloading'
  else if (st === 'failed') out.saveState = 'failed'
  if (hash && typeof hash === 'string') out.localRef = hash
  delete (out as any).localStatus
  delete (out as any).localHash
  return out as GalleryImage
}

/** Only string set ids survive a round-trip; deduped and bounded. */
function sanitizeCollections(v: unknown): { claimedIds: string[] } {
  const raw = (v as { claimedIds?: unknown } | null)?.claimedIds
  if (!Array.isArray(raw)) return { claimedIds: [] }
  const seen = new Set<string>()
  for (const id of raw) {
    if (typeof id === 'string' && id) seen.add(id)
    if (seen.size >= 500) break
  }
  return { claimedIds: [...seen] }
}

function sanitizeCustomSources(v: unknown): CustomSource[] {
  if (!Array.isArray(v)) return []
  const out: CustomSource[] = []
  for (const s of v) {
    if (typeof s !== 'object' || s === null) continue
    const c = s as Partial<CustomSource>
    if (typeof c.id !== 'string' || !c.id) continue
    if (c.kind !== 'urls' && c.kind !== 'folder') continue
    out.push({
      id: c.id,
      label: typeof c.label === 'string' && c.label.trim() ? c.label.slice(0, 60) : 'Custom source',
      kind: c.kind,
      enabled: c.enabled !== false,
      urls: Array.isArray(c.urls) ? c.urls.filter((u): u is string => typeof u === 'string').slice(0, 500) : [],
      folderId: typeof c.folderId === 'string' ? c.folderId : null,
      folderPath: typeof c.folderPath === 'string' ? c.folderPath : null,
      addedAt: typeof c.addedAt === 'number' && Number.isFinite(c.addedAt) ? c.addedAt : 0,
    })
    if (out.length >= 20) break
  }
  return out
}
