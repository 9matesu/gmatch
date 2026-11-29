import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { useGame } from '../game/store'
import { gridSizeForMode, isGridMode, rarityBaseForPost } from '../game/store'
import { type MintTicket } from '../game/mint'
import { rollCardDrop } from '../game/cardDrop'
import { imageRarity } from '../game/rarity'
import { ALL_CAP_IDS, CAPS, capPrice, capStackMultiplier, capStacks } from '../game/caps'
import type { CapId, Rarity } from '../game/types'
import { playHit, playPress } from '../utils/sounds'
import { cachedImageFor, firstValidImage, prefetchImages, prefetchWindow, probeImage, resolveImage } from '../services/imageCache'
import { isVideoUrl } from '../services/postFilter'
import { redgifsPlayable } from '../services/redgifs'
import { formatNum } from './format'
import { COLOR, FLOAT_GC, FLOAT_GC_CRIT, MONO, TYPE, WEIGHT, classes } from './styles'
import { RARITY, RARITY_FILL } from './tokens'
import { DamageTint } from './DamageTint'
import CachedImg from './CachedImg'
import { Skeleton } from '../components/Skeleton'
import { CaretLeft, CaretRight, Lightning } from '@phosphor-icons/react'
import { useReducedMotion } from './useReducedMotion'

/** Image-column contract: one full-height media row. HP is a 2px hairline
 *  painted INSIDE the media, never a separate row. Rarity is a chip on the
 *  picture; the stage HUD holds only the one-tap cap buys. Readouts and every
 *  other control belong to the sidebar. */
export interface GoonPanelProps {
  onMint?: (t: MintTicket) => void
  onKo?: (minted: boolean) => void
  dryKos?: number
  motionMuted?: boolean
  blurMedia?: boolean
}

interface Float {
  id: number
  x: number
  y: number
  text: string
  crit: boolean
  cell: number | null
}

/** One KO's gacha payoff. Deltas are measured across the drain, not lifetime totals. */
interface KoFx {
  key: number
  cell: number | null
  url?: string
  preview?: string
  rarity: Rarity
  gained: number
  drops: number
  shards: number
}

/** Rarity colour is one named token per tier, never a per-call colour. */
function rarityClass(rarity: Rarity): string {
  return RARITY[rarity.toLowerCase() as keyof typeof RARITY]
}

/** One small chip over the picture's top-left corner, behind a faint scrim so
 *  the label stays readable on a bright frame. Never crops or expands the art. */
function rarityChip(rarity: Rarity, testId?: string) {
  return (
    <span data-testid={testId} className={classes('pointer-events-none absolute left-2 top-2 z-30 rounded-md p-0.5', COLOR.scrimFaint)}>
      <span className={classes(MONO, TYPE.caption, WEIGHT.heading, COLOR.onAccent, 'block rounded px-2 py-0.5 uppercase tracking-wider', RARITY_FILL[rarity.toLowerCase() as keyof typeof RARITY_FILL])}>
        {rarity}
      </span>
    </span>
  )
}

/** The foe's own first tag is its name — real feed data, not an invented title.
 *  Kept for the accessible grid-square label (no visible chip on the art). */
function foeName(tags: string[]): string {
  const tag = tags.find(Boolean)
  return tag ? tag.replace(/_/g, ' ') : 'FOE'
}

const CAP_ORDER: readonly CapId[] = ALL_CAP_IDS

/**
 * The picture is the ONLY hero: `object-contain` in the fixed stage box, so the
 * whole frame is visible and nothing is cropped or resized by its metadata.
 */
const STAGE_MEDIA = 'block h-full w-full object-contain'

/**
 * Decode the next foes OFF stage. Resolving bytes to gmcache is not enough:
 * Chromium still has to decode them, and that decode used to happen in the
 * frame after the swap — a visible "Loading…" gap. Warm at most three so a
 * prefetch sweep never competes with the picture the player is waiting on.
 */
function preloadNextFoes(posts: Array<{ url?: string; tags?: readonly string[] }>): void {
  if (typeof Image === 'undefined') return
  for (const post of posts.slice(0, 3)) {
    const url = post.url
    if (!url) continue
    void (async () => {
      try {
        const src = cachedImageFor(url) ?? await resolveImage(url, post.tags)
        const img = new Image()
        img.src = src
        if (typeof img.decode === 'function') await img.decode()
      } catch {
        /* best effort: the stage still falls back to the honest offline card */
      }
    })()
  }
}

/** HP as a COLORED 2px hairline on the picture — theme tokens, no raw hex:
 *  emerald success while healthy, amber warning when low. The composited scaleX
 *  lives in the inline style; the origin/transition live in clicker.css. */
const HP_HAIRLINE_FILL = 'block h-full w-full hp-hairline-fill bg-success'
const HP_HAIRLINE_FILL_LOW = 'block h-full w-full hp-hairline-fill bg-warning'

export default function GoonPanel({
  onMint,
  onKo,
  dryKos = 0,
  motionMuted = true,
  blurMedia = false,
}: GoonPanelProps) {
  const current = useGame((s) => s.current)
  const feedOffline = useGame((s) => s.feedOffline)
  const feedEmptyFresh = useGame((s) => s.feedEmptyFresh)
  const fetching = useGame((s) => s.fetching)
  const foeHp = useGame((s) => s.foeHp)
  const foeMaxHp = useGame((s) => s.foeMaxHp)
  const foeClicks = useGame((s) => s.foeClicks)
  const viewMode = useGame((s) => s.viewMode)
  const grid = useGame((s) => s.grid)
  const clickImage = useGame((s) => s.clickImage)
  const clickCell = useGame((s) => s.clickCell)
  const dropCell = useGame((s) => s.dropCell)
  const setViewMode = useGame((s) => s.setViewMode)
  const reorderGrid = useGame((s) => s.reorderGrid)
  const purgePost = useGame((s) => s.purgePost)
  const retryFeedManual = useGame((s) => s.retryFeedManual)
  const advanceFeed = useGame((s) => s.advanceFeed)
  const goBack = useGame((s) => s.goBack)
  const canGoBack = useGame((s) => s.past.length > 0)
  const skipGrid = useGame((s) => s.skipGrid)
  const undoGrid = useGame((s) => s.undoGrid)
  const canGridBack = useGame((s) => s.gridPast.length > 0)
  const queue = useGame((s) => s.queue)
  const past = useGame((s) => s.past)
  const setImageReady = useGame((s) => s.setImageReady)
  const pendingNext = useGame((s) => s.pendingNext)
  const commitNextFoe = useGame((s) => s.commitNextFoe)
  const gallery = useGame((s) => s.gallery)
  const popCap = useGame((s) => s.popCap)
  // The sidebar STATS section owns every readout; the stage only buys caps.
  const points = useGame((s) => s.points)
  const caps = useGame((s) => s.caps)

  // blur and motionMute are CONTROLLED props. The shell owns the toggles;
  // this column only reflects them. The picture is always shown whole —
  // never cropped or expanded.

  const [floats, setFloats] = useState<Float[]>([])
  const [critFlash, setCritFlash] = useState(false)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [shownUrl, setShownUrl] = useState<string | null>(null)
  // A failed picture is failed for THIS foe, not for the session. Back-arrow,
  // Retry or an exhausted pool can legitimately re-show the same URL.
  useEffect(() => {
    setFailedUrl(null)
  }, [current?.url])
  const [shakeKey, setShakeKey] = useState(0)
  const [shakeCell, setShakeCell] = useState<number | null>(null)
  const [critCell, setCritCell] = useState<number | null>(null)
  const [flashPeak, setFlashPeak] = useState(0.5)
  const [koFx, setKoFx] = useState<KoFx | null>(null)
  // A damaging hit throbs the hairline once (160ms, composited only). It is
  // keyed to the HP change itself — gain > 0 — never a timer or a loop.
  const [hpPulse, setHpPulse] = useState<{ seq: number; cell: number | null }>({ seq: 0, cell: null })
  const koTimer = useRef<number | null>(null)
  const floatId = useRef(0)
  const stageRef = useRef<HTMLElement | null>(null)
  const reduceMotion = useReducedMotion()

  // Alternating a/b classes restarts the pulse IN PLACE on each hit, the same
  // way the hit flash works, so the scaled fill is never remounted.
  const bumpHpPulse = (cell: number | null) => {
    if (reduceMotion) return
    setHpPulse((p) => ({ seq: p.seq + 1, cell }))
  }
  const hpPulseCls = (cell: number | null) =>
    !reduceMotion && hpPulse.seq > 0 && hpPulse.cell === cell
      ? hpPulse.seq % 2 ? 'hp-pulse-b' : 'hp-pulse-a'
      : ''

  // Keyboard-first: on mount, focus the stage press target so Space/Enter score
  // immediately — but never steal focus from an open modal, and never when the
  // player has already focused another control inside the clicker. Arrows stay
  // undo/skip; Tab order handles the shelf.
  useEffect(() => {
    const root = stageRef.current
    if (!root) return
    const active = document.activeElement
    if (active instanceof HTMLElement) {
      if (root.contains(active)) return
      if (active.closest('[role="dialog"]')) return
    }
    root.querySelector<HTMLButtonElement>('button[aria-label="Attack the current foe"]')?.focus()
  }, [])

  const onImageError = useCallback(() => {
    if (current?.preview && shownUrl !== current.preview) {
      setShownUrl(current.preview)
      return
    }
    setFailedUrl(current?.url ?? null)
    advanceFeed()
  }, [advanceFeed, current, shownUrl])

  // Warm the cache so the player never waits: the active grid + ~10 foes
  // ahead and ~5 back, deduped and bounded (services/imageCache).
  //
  // Debounced, and the CURRENT picture goes first. This effect keys on
  // [queue, past, grid], so it re-fired on every queue mutation — up to 27
  // resolveImage IPC round-trips each time, at a concurrency of 2 and up to
  // 15s per byte fetch. Those requests queue BEHIND the fetch the player is
  // actually waiting for, so the prefetch was making the wait it exists to
  // prevent.
  useEffect(() => {
    // Keyed on current.url, not shownUrl: shownUrl also changes when the
    // cache resolves to a gmcache:// URL, which would restart this debounce
    // for a picture the player is already looking at.
    // One pure window builder owns the selection: current + grid + ~10 ahead
    // + ~5 back, deduped and capped. The background lane itself is bounded in
    // services/imageCache, so this can never flood the network or RAM.
    const ordered = prefetchWindow({ current, grid, queue, past })
    // Coalesce the burst of renders a queue update produces into one sweep.
    const timer = window.setTimeout(() => prefetchImages(ordered), 250)
    return () => window.clearTimeout(timer)
  }, [queue, past, grid, current?.url])

  // Grid top-up: after load (persisted grid mode) or whenever squares run dry.
  // Stops once the feed flags offline — the Retry button takes it from there.
  useEffect(() => {
    const target = gridSizeForMode(viewMode)
    if (isGridMode(viewMode) && grid.length < target && !fetching && !feedOffline) {
      setViewMode(viewMode)
    }
  }, [viewMode, grid.length, fetching, feedOffline, setViewMode])

  // One-hand keyboard: Space clicks the foe, 1-4 pop caps, arrows navigate.
  // Skipped inside inputs/textareas/selects so typing stays safe.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target
      if (
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement ||
        (t instanceof HTMLElement && t.isContentEditable)
      ) {
        return
      }
      const st = useGame.getState()
      if (e.code === 'Space') {
        // Never hijack Space from a focused control: a button/link (or an
        // already-handled event) owns its own activation path. Attacking here
        // would both score a foe AND fire the focused button (mute/blur/ban/
        // fullscreen/sources/actions), which is exactly the "Space hijacks
        // buttons" bug.
        const el = e.target
        if (
          e.defaultPrevented ||
          (el instanceof HTMLElement && el.closest('button, a, [role="button"]') !== null)
        ) {
          return
        }
        e.preventDefault()
        if (isGridMode(st.viewMode)) {
          if (st.grid.length > 0) {
            const res = st.clickCell(0)
            playHit(res.crit)
          }
        } else {
          const res = st.clickImage()
          playHit(res.crit)
        }
        return
      }
      const capIndex = Number(e.key) - 1
      if (/^[1-9]$/.test(e.key) && capIndex < CAP_ORDER.length) {
        e.preventDefault()
        st.popCap(CAP_ORDER[capIndex])
        return
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (isGridMode(st.viewMode)) void st.undoGrid()
        else void st.goBack()
        return
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (isGridMode(st.viewMode)) st.skipGrid()
        else st.advanceFeed()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Float budget: rapid clicking (or heat spam) used to append unbounded
  // DOM spans + orphan timers on unmount. Cap live floats at 20 and clear
  // every timer on unmount — the stage can't be the thing that leaks.
  const floatTimers = useRef<number[]>([])
  useEffect(() => () => {
    for (const t of floatTimers.current) window.clearTimeout(t)
    floatTimers.current = []
    if (koTimer.current !== null) window.clearTimeout(koTimer.current)
  }, [])
  const spawnFloat = (x: number, y: number, gain: number, crit: boolean, cell: number | null, heatMult = 1) => {
    const id = ++floatId.current
    const heatTag = heatMult > 1 ? ` x${heatMult}` : ''
    setFloats((f) => [...f.slice(-19), { id, x, y, text: `+${formatNum(gain)}${heatTag}`, crit, cell }])
    floatTimers.current.push(window.setTimeout(() => setFloats((f) => f.filter((fl) => fl.id !== id)), 900))
    if (crit) {
      setCritFlash(true)
      floatTimers.current.push(window.setTimeout(() => setCritFlash(false), 350))
    }
  }

  /**
   * Retrigger the hit feedback. Shake and white flash alternate between two
   * identically-named keyframe pairs (a/b), because changing `animation-name`
   * restarts a CSS animation IN PLACE. The media element keeps its DOM node —
   * a remount would blank an image or restart a video on every click.
   */
  const triggerHit = (cell: number | null, crit: boolean, gain: number, maxHp: number) => {
    setCritCell(crit ? cell : null)
    if (reduceMotion) return
    // Hit-proportional: a 1 HP tap barely flashes, a crit on a fresh boss
    // nearly whites out. Always composited opacity, capped short.
    const ratio = maxHp > 0 ? gain / maxHp : 0
    setFlashPeak(Math.min(0.85, 0.18 + ratio * 1.1 + (crit ? 0.12 : 0)))
    setShakeCell(cell)
    setShakeKey((k) => k + 1)
  }

  /** Read the KO's real reward from the store across the drain, never fabricate. */
  const spawnKo = (
    cell: number | null,
    url: string | undefined,
    preview: string | undefined,
    gained: number,
    rarity: Rarity,
    before: ReturnType<typeof useGame.getState>,
  ) => {
    if (reduceMotion) return
    const after = useGame.getState()
    // A drop is fresh only if the head actually changed — otherwise it is a
    // stale drop from an earlier KO and must not be counted twice.
    const freshDrop = after.pendingDrops[0] !== before.pendingDrops[0] ? after.pendingDrops[0] : null
    setKoFx({
      key: ++floatId.current,
      cell,
      // Dissolve from the cached copy when we have one — never re-download
      // the very picture the player just drained.
      url: url ? cachedImageFor(url) ?? url : undefined,
      preview,
      // The defeated foe's OWN tier, computed from the pre-KO snapshot — the
      // reward toast never borrows a tier from a random card roll.
      rarity,
      gained,
      drops: freshDrop?.tags.length ?? 0,
      shards: after.shards - before.shards,
    })
    if (koTimer.current !== null) window.clearTimeout(koTimer.current)
    koTimer.current = window.setTimeout(() => setKoFx(null), 950)
  }

  const handleClick = (e: MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const before = useGame.getState()
    const { gain, crit, heat, killed } = clickImage()
    playHit(crit)
    if (gain > 0) bumpHpPulse(null)
    spawnFloat(e.clientX - rect.left, e.clientY - rect.top, gain, crit, null, heat)
    triggerHit(null, crit, gain, before.foeMaxHp)
    if (killed) {
      const post = before.current
      // The foe's OWN ladder tier at the KO click, from the pre-KO snapshot.
      // This is the reward toast's rarity — NOT the random card drop's rarity.
      const rarity = post
        ? imageRarity(rarityBaseForPost(post.id), before.gallery.length, before.foeClicks + 1)
        : 'Common'
      // Points delta includes the real KO bonus; shard/drop deltas come from
      // comparing the store across this drain.
      spawnKo(null, before.current?.url, before.current?.preview, useGame.getState().points - before.points, rarity, before)
      if (post) {
        // Random drops are independent of the foe's tier: any KO may mint at
        // the disclosed 20% rate. One roll, one ticket, no hidden odds or pity.
        const drop = rollCardDrop()
        if (drop) {
          onMint?.({
            id: `${post.id}:${before.clicks + 1}`,
            rarity: drop.rarity,
            source: post.url,
            drop,
          })
        }
        // A minted card resets the shell's dry streak; a miss extends it.
        // The shell owns the counter and decides via nextDryKos(d, minted).
        onKo?.(Boolean(drop))
      }
    }
  }

  const handleCellClick = (index: number, e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const before = useGame.getState()
    const cellBefore = before.grid[index]
    const { gain, crit, heat, killed } = clickCell(index)
    playHit(crit)
    if (gain > 0) bumpHpPulse(index)
    if (gain > 0) spawnFloat(e.clientX - rect.left, e.clientY - rect.top, gain, crit, index, heat)
    triggerHit(index, crit, gain, cellBefore?.maxHp ?? 0)
    if (killed) {
      const post = cellBefore?.post
      // Pre-KO foe tier for the reward toast, independent of the card roll.
      const rarity = post
        ? imageRarity(rarityBaseForPost(post.id), before.gallery.length, (cellBefore?.clicks ?? 0) + 1)
        : 'Common'
      spawnKo(index, cellBefore?.post.url, cellBefore?.post.preview, useGame.getState().points - before.points, rarity, before)
      if (post) {
        const drop = rollCardDrop()
        if (drop) {
          // Unique per KO, not per square: `${post.id}:${index}` collided after
          // Undo + KO of the same square (same id twice). The monotonic click
          // counter gives a fresh ticket id on every KO, on both paths.
          onMint?.({
            id: `${post.id}:${before.clicks + 1}`,
            rarity: drop.rarity,
            source: post.url,
            drop,
          })
        }
        onKo?.(Boolean(drop))
      }
    }
  }

  /** Middle-click anywhere on the stage advances to the next foe — no reward. */
  const handleAuxClick = (e: React.MouseEvent) => {
    if (e.button !== 1) return
    e.preventDefault()
    if (isGridMode(useGame.getState().viewMode)) useGame.getState().skipGrid()
    else useGame.getState().advanceFeed()
  }

  const showOffline = feedOffline || !current || failedUrl === current.url
  // A KO reveal owns the stage for its short stamp: the drained foe's image
  // stays mounted behind it and the offline diagnostic strip is suppressed.
  const revealActive = koFx !== null
  // Motion posts (redgifs mp4/webm) play inline; gifs stay on <img>.
  const isMotion =
    !showOffline &&
    !!current &&
    (current.kind === 'video' || isVideoUrl(current.url)) &&
    !/\.gif(?:[?#]|$)/i.test(current.url)
  const inBattle = !showOffline && foeMaxHp > 0

  const [stageLoaded, setStageLoaded] = useState(false)
  const stageImgRef = useRef<HTMLImageElement | null>(null)

  // Verified stage swap: race the main-process byte lookup against a direct
  // remote load and paint whichever VALID picture arrives first. A host that
  // rejects a bare hotlink cannot drop a foe — the remote lane only wins when
  // the browser actually decoded it. Only a total miss reaches onImageError
  // (which advances); scoring stays locked until something paints.
  const onImageErrorRef = useRef(onImageError)
  onImageErrorRef.current = onImageError
  useEffect(() => {
    if (showOffline || !current) {
      setImageReady(false)
      return
    }
    if (isMotion) {
      setShownUrl(null)
      setImageReady(true)
      return
    }
    let live = true
    const url = current.url
    const warm = cachedImageFor(url)
    setShownUrl(warm ?? null)
    setImageReady(false)
    setStageLoaded(false)
    const localBytes = async (): Promise<string | null> => {
      try {
        const resolved = await resolveImage(url, current.tags)
        return resolved && resolved !== url ? resolved : null
      } catch {
        return null
      }
    }
    void firstValidImage([localBytes, () => probeImage(url)], { capMs: 8_000 })
      .then((winner) => {
        if (!live) return
        if (winner) {
          setShownUrl(winner)
          return
        }
        // Both lanes failed: advance honestly instead of leaving a dead foe.
        onImageErrorRef.current?.()
      })
    // Bytes for the next ~10 foes are already being fetched; decode the next
    // three here so the stage never swaps to an unpainted picture.
    preloadNextFoes(queue.slice(0, 3).filter(Boolean))
    return () => { live = false }
  }, [current, queue, showOffline, isMotion, setImageReady])

  // Hold-and-commit: a KO leaves the drained picture mounted with cleared HP
  // while the store parks the replacement. Decode it OFF stage, then swap in
  // one commit so the player never sees a half-painted foe. The 8s ceiling is
  // the same bound the stage uses for its own byte lookup — a decode that never
  // lands still advances (the stage's error ladder takes over from there).
  useEffect(() => {
    const p = pendingNext
    if (!p) return
    let live = true
    const st = useGame.getState()
    const inGrid = st.viewMode !== 'single' && st.viewMode !== '1x1'
    const visible = new Set(st.grid.map((c) => c.post.id))
    const foes = (inGrid
      ? p.grid.filter((c) => !visible.has(c.post.id)).map((c) => c.post)
      : p.current ? [p.current] : []
    ).filter((post) => Boolean(post?.url))
    // Nothing new to wait for (an empty grid slot): commit now, the feed
    // top-up effect fills the hole.
    if (foes.length === 0 || typeof Image === 'undefined') {
      st.commitNextFoe()
      return
    }
    const ceiling = window.setTimeout(() => { if (live) st.commitNextFoe() }, 8000)
    void (async () => {
      try {
        await Promise.all(foes.slice(0, 3).map(async (post) => {
          const src = cachedImageFor(post.url) ?? await resolveImage(post.url, post.tags)
          if (!src) throw new Error('no bytes')
          const img = new Image()
          img.src = src
          if (typeof img.decode === 'function') await img.decode()
        }))
      } catch {
        /* decode failed — commit anyway; the stage's byte/error ladder advances */
      } finally {
        if (live) st.commitNextFoe()
        window.clearTimeout(ceiling)
      }
    })()
    return () => { live = false; window.clearTimeout(ceiling) }
  }, [pendingNext, commitNextFoe, cachedImageFor, resolveImage])

  // A picture counts as ready once the browser says it decoded.
  const onStageLoad = useCallback(() => {
    setFailedUrl(null)
    setStageLoaded(true)
    setImageReady(true)
  }, [setImageReady])

  /** Retry starts clean: a URL that failed once gets another chance. */
  const handleManualRetry = useCallback(() => {
    setFailedUrl(null)
    retryFeedManual()
  }, [retryFeedManual])

  /**
   * Stage ref callback: also treats an ALREADY-COMPLETE element as loaded.
   * `onLoad` is not reliable for a cached picture — the browser can finish
   * decoding between mount and handler attachment, in which case no load
   * event ever fires. `complete` closes that gap.
   */
  const onStageRef = useCallback((el: HTMLImageElement | null) => {
    stageImgRef.current = el
    if (el?.complete && el.naturalWidth > 0) {
      setStageLoaded(true)
      setImageReady(true)
    }
  }, [setImageReady])

  const hpPct = inBattle ? Math.max(0, (foeHp / foeMaxHp) * 100) : 0
  const currentRarity = current && !showOffline
    ? imageRarity(rarityBaseForPost(current.id), gallery.length, foeClicks + 1)
    : null
  const isGrid = isGridMode(viewMode)
  const gridTarget = gridSizeForMode(viewMode)
  const gridCols =
    viewMode === '2x2' || viewMode === '1x2' ? 'grid-cols-2' : 'grid-cols-3'

  /** One slim HUD on the picture holds ONLY the two one-tap cap buys. The
   *  readouts moved to the sidebar's STATS section; the rarity chip is ON the
   *  art. Only the cap buttons take input, so a press anywhere else scores. */
  const hudEl = (
    <div data-testid="clicker-hud" className="pointer-events-none absolute inset-x-2 top-2 z-30 flex items-start justify-end gap-1">
      <div data-testid="cap-row" role="group" aria-label="Buy caps" className="pointer-events-auto flex gap-1">
        {ALL_CAP_IDS.map((id, idx) => {
          const def = CAPS[id]
          const owned = capStacks(caps, id, Date.now()).count
          const cost = capPrice(id, owned)
          const next = capStackMultiplier(id, owned + 1)
          const afford = points >= cost
          const label = `Buy ${def.name} — x${next} click after this pop. Costs ${formatNum(cost)} pts. Shortcut ${idx + 1}`
          return (
            <button
              key={id}
              type="button"
              data-testid={`cap-${id}`}
              aria-label={label}
              title={label}
              disabled={!afford}
              onClick={() => { playPress(800); popCap(id) }}
              className={classes(
                MONO, TYPE.body, WEIGHT.bold, COLOR.edgeStrong,
                'pointer-events-auto relative rounded-md border px-2 py-1 transition-colors',
                afford ? COLOR.interactive : COLOR.canvasSurface,
                afford ? COLOR.fg : COLOR.muted,
                'cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
                'after:absolute after:-inset-[10px] after:content-[""]',
              )}
            >
              x{next}
            </button>
          )
        })}
      </div>
    </div>
  )

  const critFlashEl = critFlash && (
    <span className={classes('pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-danger/20', !reduceMotion && 'animate-[gg-crit_0.2s_ease-out_forwards]')}>
      <span className="inline-flex items-center gap-2 bg-surface-canvas px-4 py-2 font-mono text-sm font-black text-danger-fg">
        <Lightning className="h-5 w-5 text-danger-fg" weight="fill" />
        CRITICAL HIT!
      </span>
    </span>
  )

  // One hit sequence, three composited layers: the MEDIA shakes (its own
  // animation-name alternates), a white flash peaks with the damage dealt, and
  // on a KO the drained foe dissolves while a short reward card reveals.
  const shakeCls = (cell: number | null) =>
    !reduceMotion && shakeKey > 0 && shakeCell === cell
      ? shakeKey % 2
        ? 'animate-[gg-shake-b_0.18s_ease-out]'
        : 'animate-[gg-shake-a_0.18s_ease-out]'
      : ''

  const flashEl = (cell: number | null) =>
    !reduceMotion && shakeKey > 0 && shakeCell === cell ? (
      <span
        data-testid="goon-white-flash"
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-10 bg-current ${COLOR.onMedia} ${shakeKey % 2 ? 'animate-[gg-white-flash-b_0.16s_ease-out_forwards]' : 'animate-[gg-white-flash-a_0.16s_ease-out_forwards]'}`}
        style={{ '--gg-flash-peak': flashPeak } as React.CSSProperties}
      />
    ) : null

  const gachaEl = (cell: number | null) =>
    koFx && koFx.cell === cell ? (
      <span
        key={koFx.key}
        className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
      >
        {!reduceMotion && (koFx.url || koFx.preview) && (
          // The defeated foe stays at FULL, STABLE opacity behind the reveal
          // for the whole stamp — a fade-out left the stage an empty dark box.
          <img
            data-testid="gacha-dissolve"
            src={koFx.url ?? koFx.preview}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className={`${STAGE_MEDIA} absolute inset-0`}
          />
        )}
        <span
          data-testid="gacha-reveal"
          className={`inline-flex min-w-44 items-center justify-center gap-2 bg-surface-canvas px-3 py-1.5 ${reduceMotion ? '' : 'animate-[gg-gacha-reveal_0.18s_ease-out_both]'}`}
        >
          <span className={`${MONO} text-2xs font-black uppercase tracking-wider ${rarityClass(koFx.rarity)}`}>
            {koFx.rarity} FOE
          </span>
          <span className={`${MONO} text-xs font-bold ${COLOR.fg}`}>+{formatNum(koFx.gained)} pts</span>
          {koFx.drops > 0 && (
            <span className={`${MONO} text-2xs ${COLOR.muted}`}>
              {koFx.drops} tag{koFx.drops === 1 ? '' : 's'}
            </span>
          )}
          {koFx.shards > 0 && (
            <span className={`${MONO} text-2xs ${COLOR.muted}`}>
              {koFx.shards} shard{koFx.shards === 1 ? '' : 's'}
            </span>
          )}
        </span>
      </span>
    ) : null

  // Preview label: MONO, solid fill, no border, no radius. One line only.
  const statusLabel = fetching
    ? 'Loading feed…'
    : feedOffline
      ? 'Sources offline. Check your connection.'
      : feedEmptyFresh
        ? 'Seen it all. Add a tag for fresh posts.'
        : 'No image'

  // No Tailwind flex on the stage: clicker.css owns the single-row grid so the
  // media gets EVERY pixel of the stage. A `flex`/`flex-col` utility used to
  // beat that grid on CSS order and starve the picture of height.
  return (
    <section
      ref={stageRef as React.RefObject<HTMLElement>}
      data-dry-kos={dryKos}
      className={`stage overflow-hidden${isGrid ? ' is-grid' : ''}`}
    >
      {/* The stage holds ONLY the media — one full-height row. HP is painted
          inside it, over the picture: no frame, padding, border, radius or
          duplicated counters. */}
      <div className="stage-media relative w-full overflow-hidden">
        {isGrid ? (
          <div
            data-testid="goon-grid"
            className={`relative grid h-full w-full max-w-screen-2xl auto-rows-fr ${gridCols}`}
            aria-label={`${viewMode} goon grid`}
          >
            {hudEl}
            {critFlashEl}
            {grid.map((cell, i) => {
              const motion =
                (cell.post.kind === 'video' || isVideoUrl(cell.post.url)) &&
                !/\.gif(?:[?#]|$)/i.test(cell.post.url)
              const pct = Math.max(0, (cell.hp / cell.maxHp) * 100)
              const name = foeName(cell.post.tags)
              const rarity = imageRarity(rarityBaseForPost(cell.post.id), gallery.length, cell.clicks + 1)
              return (
                <button
                  // Stable across clicks: only the foe's identity and the cell
                  // index belong here. A per-click key remounted the media.
                  key={`${cell.post.id}:${i}`}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', String(i))
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const raw = e.dataTransfer.getData('text/plain')
                    const from = Number(raw)
                    if (!Number.isNaN(from)) reorderGrid(from, i)
                  }}
                  className={`relative min-h-0 cursor-grab overflow-hidden bg-surface-canvas p-0 text-left font-[inherit] text-[color:inherit] active:cursor-grabbing ${
                    reduceMotion ? '' : 'animate-[gg-gacha-slide-in_0.18s_ease-out_both]'
                  }`}
                  // A real drag suppresses click, so scoring the grid on click
                  // cannot damage a foe the player only grabbed to reorder.
                  // Keyboard activation arrives as click with detail 0.
                  onClick={(e) => handleCellClick(i, e)}
                  onAuxClick={handleAuxClick}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    // Motion mute is owned by the shell now; a right-click on a
                    // motion square never purges it.
                    if (motion) return
                    purgePost(cell.post)
                  }}
                  aria-label={`Foe ${i + 1}: ${name}, ${rarity}, ${Math.ceil(cell.hp)} of ${cell.maxHp} HP. Activate to attack, drag to reorder${motion ? '' : ', right-click to purge'}`}
                >
                  {motion ? (
                    <video
                      className={`${STAGE_MEDIA} ${shakeCls(i)}`}
                      src={redgifsPlayable(cell.post.url)}
                      poster={cell.post.preview ? redgifsPlayable(cell.post.preview) : undefined}
                      autoPlay
                      loop
                      muted={motionMuted}
                      playsInline
                      preload="auto"
                      controls={reduceMotion}
                      onError={() => dropCell(i)}
                    />
                  ) : (
                    <CachedImg
                      className={`${STAGE_MEDIA} ${shakeCls(i)}`}
                      src={cell.post.url}
                      fallbackSrc={cell.post.preview}
                      alt="goon grid square"
                      referrerPolicy="no-referrer"
                      onError={() => dropCell(i)}
                      draggable={false}
                    />
                  )}
                  {rarityChip(rarity)}
                  {flashEl(i)}
                  <DamageTint
                    dmg={1 - pct / 100}
                    crit={critCell === i}
                  />
                  {gachaEl(i)}
                  {/* Every square's own HP: a 2px hairline, no plate. */}
                  <span data-testid="foe-hp-hairline" className="pointer-events-none absolute inset-x-0 bottom-0 block h-0.5 w-full overflow-hidden bg-surface-canvas">
                    <span className={`block h-full w-full ${hpPulseCls(i)}`}>
                      <span
                        data-testid="foe-hp-fill"
                        className={pct <= 30 ? HP_HAIRLINE_FILL_LOW : HP_HAIRLINE_FILL}
                        style={{ transform: `scaleX(${pct / 100})` }}
                      />
                    </span>
                  </span>
                  {floats
                    .filter((f) => f.cell === i && !(koFx && koFx.cell === i))
                    .map((f) => (
                      <span
                        key={f.id}
                        data-testid="goon-float"
                        className={`${FLOAT_GC} ${MONO} ${f.crit ? FLOAT_GC_CRIT : ''}`}
                        style={{ left: f.x, top: f.y }}
                      >
                        {f.text}
                      </span>
                    ))}
                </button>
              )
            })}
            {Array.from({ length: Math.max(0, gridTarget - grid.length) }, (_, k) => (
              <span
                key={`empty-${k}`}
                className="relative flex min-h-0 cursor-default items-center justify-center overflow-hidden bg-surface-canvas"
              >
                {fetching ? (
                  <Skeleton className="h-full w-full" />
                ) : (
                  <span className={`${MONO} text-xl ${COLOR.faint}`}>empty</span>
                )}
              </span>
            ))}
            {grid.length === 0 && !revealActive && (
              <span
                role="status"
                className="pointer-events-auto absolute inset-0 flex items-center justify-center gap-2 bg-surface-canvas"
                onClick={(e) => e.stopPropagation()}
              >
                <span className={`${MONO} ${COLOR.body}`}>{statusLabel}</span>
                <button type="button" className={`${MONO} cursor-pointer underline`} onClick={handleManualRetry}>
                  Retry
                </button>
              </span>
            )}
          </div>
        ) : (
          <>
            {/* The click target is a real button LAYERED OVER the media, not the
                stage element itself. It is pointer-events-auto at z-20 — above
                the art and every z-10 decorative overlay — so a press ANYWHERE
                on the picture scores. The only surface that keeps its own input
                is a reduced-motion <video controls>. */}
            {!showOffline && (
              <button
                type="button"
                onPointerDown={(e) => {
                  // Score on PRESS, not release: a clicker that waits for
                  // mouse-up feels a frame late. The click that follows is
                  // ignored (detail > 0); keyboard activation (detail 0)
                  // still scores through onClick.
                  if (e.button === 0) handleClick(e)
                }}
                onClick={(e) => { if (e.detail === 0) handleClick(e) }}
                onAuxClick={handleAuxClick}
                onContextMenu={isMotion ? (e) => e.preventDefault() : undefined}
                aria-label="Attack the current foe"
                className={`absolute inset-0 cursor-pointer pointer-events-auto ${isMotion && reduceMotion ? 'z-0' : 'z-20'}`}
              />
            )}
            {hudEl}
            {critFlashEl}
            {flashEl(null)}
            {inBattle && (
              <DamageTint
                dmg={1 - hpPct / 100}
                crit={critFlash}
              />
            )}
            {gachaEl(null)}
            {/* Fixed box, whole picture: no crop, no expand-on-load, no frame. */}
            {isMotion && current && !revealActive ? (
              <video
                className={`${STAGE_MEDIA} relative ${shakeCls(null)} ${blurMedia ? 'blur-sm hover:blur-0' : ''} ${reduceMotion ? '' : 'pointer-events-none'}`}
                src={redgifsPlayable(current.url)}
                poster={current.preview ? redgifsPlayable(current.preview) : undefined}
                autoPlay
                loop
                muted={motionMuted}
                playsInline
                preload="auto"
                controls={reduceMotion}
                onContextMenu={(e) => e.preventDefault()}
                onError={onImageError}
              />
            ) : !showOffline && !revealActive ? (
              // The element is mounted with NO src while the byte lookup runs:
              // no hotlink request, no broken image, and scoring stays locked.
              <img
                ref={onStageRef}
                className={`${STAGE_MEDIA} pointer-events-none relative ${shakeCls(null)} ${blurMedia ? 'blur-sm hover:blur-0' : ''}`}
                src={shownUrl ?? undefined}
                alt="goon feed"
                referrerPolicy="no-referrer"
                onLoad={onStageLoad}
                onError={onImageError}
                draggable={false}
              />
            ) : null}
            {currentRarity && rarityChip(currentRarity, 'feed-rarity')}
            {!stageLoaded && !showOffline && !isMotion && !revealActive && (
              <span role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center bg-surface-canvas">
                <span className={`${MONO} ${COLOR.muted}`}>Loading…</span>
              </span>
            )}
            {showOffline && !revealActive && (
              <span
                role="status"
                className="pointer-events-auto absolute inset-0 flex items-center justify-center gap-2 bg-surface-canvas"
                onClick={(e) => e.stopPropagation()}
              >
                <span className={`${MONO} ${COLOR.body}`}>{statusLabel}</span>
                <button type="button" className={`${MONO} cursor-pointer underline`} onClick={handleManualRetry}>
                  Retry
                </button>
              </span>
            )}
            {/* During a KO reveal the stamp owns the stage: cell-null floats
                are suppressed so a stray `+1` never floats above the chip. */}
            {floats
              .filter((f) => f.cell === null && !revealActive)
              .map((f) => (
                <span
                  key={f.id}
                  data-testid="goon-float"
                  className={`${FLOAT_GC} ${MONO} ${f.crit ? FLOAT_GC_CRIT : ''}`}
                  style={{ left: f.x, top: f.y }}
                >
                  {f.text}
                </span>
              ))}
          </>
        )}

        {/* HP lives ON the picture: a 2px colored hairline at the bottom edge
            plus a MONO readout on a SOLID on-media chip beside it. The whole
            overlay is pointer-events-none, so it never intercepts a scoring
            press or the edge nav. No separate row: the media keeps full height. */}
        {!isGrid && inBattle && (
          <span data-testid="hp-overlay" className="pointer-events-none absolute inset-x-0 bottom-0">
            <span data-testid="hp-hairline" className="block h-0.5 w-full overflow-hidden bg-surface-canvas">
              <span className={`block h-full w-full ${hpPulseCls(null)}`}>
                <span
                  data-testid="hp-hairline-fill"
                  className={hpPct <= 30 ? HP_HAIRLINE_FILL_LOW : HP_HAIRLINE_FILL}
                  style={{ transform: `scaleX(${hpPct / 100})` }}
                />
              </span>
            </span>
            <span data-testid="hp-readout" className={`absolute bottom-1 left-2 px-1.5 py-0.5 bg-surface-canvas ${COLOR.fg} ${MONO}`}>
              {Math.ceil(hpPct)}%
            </span>
          </span>
        )}

        {/* Prev/next live ON the media edges, 32px, visible on hover/focus only
            (the `.stage-nav` rule owns visibility). They are the only controls
            in the stage; there is no bottom row. */}
        <button
          type="button"
          aria-label="Previous image"
          title={isGrid ? 'Back one board' : 'Back to the previous foe'}
          disabled={isGrid ? !canGridBack : !canGoBack}
          onClick={() => { if (isGrid) void undoGrid(); else goBack() }}
          className="stage-nav prev size-8"
        >
          <CaretLeft size={20} weight="bold" />
        </button>
        <button
          type="button"
          aria-label="Next image"
          title="Skip this foe. No reward"
          onClick={() => { if (isGrid) skipGrid(); else advanceFeed() }}
          className="stage-nav next size-8"
        >
          <CaretRight size={20} weight="bold" />
        </button>
      </div>
    </section>
  )
}
