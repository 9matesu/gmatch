import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useGame } from '../game/store'
import { CRIT_MULT, HEAT_WINDOW_MS, clickPower, heatMultiplier } from '../game/economy'
import { clearImageCache, imageCacheStats, onCacheUpdated, type ImageCacheStats } from '../services/imageCache'
import { formatNum } from './format'
import { COLOR, MONO, PLATE, TRACKING, TYPE, WEIGHT, classes } from './styles'
import { useReducedMotion } from './useReducedMotion'
import { Skeleton } from '../components/Skeleton'
import { useNow } from '../hooks/useNow'
import {
  Cards,
  Coin,
  Coins,
  CursorClick,
  Diamond,
  Gauge,
  Images,
  Lightning,
  Sparkle,
  Trash,
} from '@phosphor-icons/react'
import { playPress } from '../utils/sounds'
import ShardRedeemDialog from '../components/shards/ShardRedeemDialog'

/** Existing globals.css colour tokens, one per STATS readout. Applied ONLY to
 *  that cell's icon and value — no other surface takes an accent. */
const STAT_ACCENT = {
  gold: 'text-rarity-gold',
  violet: 'text-chrome-lav',
  orange: 'text-rarity-copper',
  cyan: 'text-info-fg',
  pink: 'text-chrome-pink',
} as const

function formatCacheMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.ceil(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function StatsPanel() {
  const s = useGame()
  const now = Date.now()
  const input = {
    shards: s.shards,
    achievementsEarned: s.achievements.length,
    tags: s.tags,
    gallery: s.gallery,
    caps: s.caps,
  }
  const cp = clickPower(input, now)

  const [cache, setCache] = useState<ImageCacheStats | null>(null)
  const [clearing, setClearing] = useState(false)

  const refreshCache = useCallback(() => {
    imageCacheStats()
      .then(setCache)
      .catch(() => setCache(null))
  }, [])

  useEffect(() => {
    refreshCache()
  }, [refreshCache])

  // New pictures land in the disk cache as the player clicks; the stats line
  // must follow without a clear or a manual reload.
  useEffect(() => onCacheUpdated(() => { refreshCache() }), [refreshCache])

  const handleClearCache = async () => {
    playPress(600)
    setClearing(true)
    try {
      await clearImageCache()
      refreshCache()
    } finally {
      setClearing(false)
    }
  }

  return (
    <aside className={`${PLATE} p-3.5 space-y-3`}>
      {/* Modern 2x2 Telemetry Grid */}
      <div className="grid grid-cols-2 gap-1.5">
        {/* What a crit is worth: the only number the click game has. */}
        <div className="rounded-xl border border-edge bg-glass-w5 p-2 flex flex-col justify-between">
          <div className="flex items-center gap-1 text-2xs font-medium text-retro-muted truncate">
            <Coins className="w-3.5 h-3.5 text-warning-fg shrink-0" weight="fill" />
            <span>Per crit</span>
          </div>
          <div className={`${MONO} text-xs font-bold text-retro-fg mt-1`}>
            +{formatNum(cp * CRIT_MULT)}
          </div>
        </div>
        {/* Click Power */}
        <div className="rounded-xl border border-edge bg-glass-w5 p-2 flex flex-col justify-between">
          <div className="flex items-center gap-1 text-2xs font-medium text-retro-muted truncate">
            <Lightning className="w-3.5 h-3.5 text-info-fg shrink-0" weight="fill" />
            <span>Click Power</span>
          </div>
          <div className={`${MONO} text-xs font-bold text-retro-fg mt-1`}>
            +{formatNum(cp)}
          </div>
        </div>

        {/* Clicks & Crits */}
        <div className="rounded-xl border border-edge bg-glass-w5 p-2 flex flex-col justify-between">
          <div className="flex items-center gap-1 text-2xs font-medium text-retro-muted truncate">
            <CursorClick className="w-3.5 h-3.5 text-success-fg shrink-0" weight="fill" />
            <span>Clicks / Crits</span>
          </div>
          <div className={`${MONO} text-xs font-bold text-retro-fg mt-1 truncate`}>
            {formatNum(s.clicks)} <span className="text-2xs text-warning-fg font-normal">({formatNum(s.crits)})</span>
          </div>
        </div>

        {/* Corruption Shards */}
        <div className="rounded-xl border border-edge bg-glass-w5 p-2 flex flex-col justify-between">
          <div className="flex items-center gap-1 text-2xs font-medium text-retro-muted truncate">
            <Sparkle className="w-3.5 h-3.5 text-chrome-lav shrink-0" weight="fill" />
            <span>Shards</span>
          </div>
          <div className={`${MONO} text-xs font-bold text-chrome-lav mt-1`}>
            {s.shards} <span className="text-2xs text-retro-muted font-normal">(+{s.shards * 10}%)</span>
          </div>
        </div>
      </div>

      {/* Cache Telemetry Bar */}
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-edge text-xs text-retro-muted">
        <div className="flex items-center gap-1.5 truncate">
          <Images className="w-3.5 h-3.5 text-retro-muted shrink-0" />
          <span className="font-mono text-2xs">
            {cache ? `${cache.files} images · ${formatCacheMb(cache.bytes)}` : <Skeleton className="h-3 w-20 inline-block" />}
          </span>
        </div>
        {cache && cache.files > 0 && (
          <button
            type="button"
            onClick={handleClearCache}
            disabled={clearing}
            className="flex items-center gap-1 px-2 py-0.5 rounded-lg border border-edge bg-glass-w5 hover:bg-glass-w10 hover:text-danger-fg text-2xs font-medium text-retro-muted transition-colors cursor-pointer disabled:opacity-40"
            title="Clean local cached picture files"
          >
            <Trash className="w-3 h-3" />
            <span>{clearing ? 'Clearing…' : 'Clean'}</span>
          </button>
        )}
      </div>
    </aside>
  )
}

/* ── Clicker sidebar STATS — the ONE owner of the stage's former readout chips ── */

/** Full count with comma groups, independent of the machine locale. `formatNum`
 *  compacts (8.3k); the sidebar shows the real number (8,338). */
function fullNumber(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0'
  return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** A ~300ms ease-out tween toward the target. A new target starts from the
 *  value currently on screen, so a burst of clicks never snaps or overshoots. */
function useTweened(target: number, reduce: boolean): number {
  const [shown, setShown] = useState(target)
  const current = useRef(target)
  useEffect(() => {
    if (reduce || typeof requestAnimationFrame !== 'function') {
      current.current = target
      setShown(target)
      return
    }
    const from = current.current
    if (from === target) return
    const started = performance.now()
    let frame = 0
    const step = (now: number) => {
      const p = Math.min(1, (now - started) / 300)
      const eased = 1 - (1 - p) ** 3
      const next = p >= 1 ? target : from + (target - from) * eased
      current.current = next
      setShown(next)
      if (p < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, reduce])
  return shown
}

/** The accent pop alternates between two identical keyframes so each change
 *  restarts it IN PLACE — no remount, and the tween keeps its own text node. */
function TweenValue({ value, format, testId, accent, active }: {
  value: number
  format: (n: number) => string
  testId: string
  accent?: string
  active?: boolean
}) {
  const reduce = useReducedMotion()
  const shown = useTweened(value, reduce)
  const first = useRef(true)
  const [pulse, setPulse] = useState(0)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    setPulse((p) => p + 1)
  }, [value])
  return (
    <span
      data-testid={testId}
      className={classes(
        MONO, TYPE.base, WEIGHT.bold, accent ?? (active ? 'text-warning-fg' : COLOR.fg),
        !reduce && pulse > 0 && (pulse % 2 ? 'stat-pop-a' : 'stat-pop-b'),
      )}
    >
      {format(shown)}
    </span>
  )
}

function StatCell({ testId, icon, label, value, format, title, accent, active, wide, onClick }: {
  testId: string
  icon: ReactNode
  label: string
  value: number
  format: (n: number) => string
  title: string
  accent?: string
  active?: boolean
  wide?: boolean
  /** Turns the read-only cell into a real button (the shards cash-out entry). */
  onClick?: () => void
}) {
  const cellClass = classes(
    'flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5',
    COLOR.edgeStrong, COLOR.canvasSurface, wide && 'col-span-2',
    onClick && 'w-full cursor-pointer text-left focus-visible:ring-2 focus-visible:ring-retro-accent',
  )
  const iconClass = classes(
    'flex size-7 shrink-0 items-center justify-center rounded-md',
    COLOR.surfaceRaised, accent ?? (active ? 'text-warning-fg' : COLOR.accent),
  )
  const body = (
    <>
      <span aria-hidden="true" className={iconClass}>{icon}</span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <TweenValue value={value} format={format} testId={testId} accent={accent} active={active} />
        <span className={classes(MONO, TYPE.caption, COLOR.muted, TRACKING.wide, 'uppercase')}>{label}</span>
      </span>
    </>
  )
  if (!onClick) return <div title={title} aria-label={title} className={cellClass}>{body}</div>
  return (
    <button
      type="button"
      title={title}
      aria-label={`${title} — open redemption dialog`}
      onClick={onClick}
      className={cellClass}
    >
      {body}
    </button>
  )
}

/** Sidebar STATS: full numbers, big Phosphor icons, one owner per readout.
 *  `tickets` is the shell's session mint queue — a fact, not an invented stat. */
export function ClickerStats({ tickets }: { tickets: number }) {
  const points = useGame((s) => s.points)
  const shards = useGame((s) => s.shards)
  const heatStreak = useGame((s) => s.heatStreak)
  const lastClickAt = useGame((s) => s.lastClickAt)
  const achievements = useGame((s) => s.achievements)
  const tags = useGame((s) => s.tags)
  const gallery = useGame((s) => s.gallery)
  const caps = useGame((s) => s.caps)
  // A ticking clock (not Date.now() at render) so the hot highlight expires
  // with the 2s window even when no tween is re-rendering the cell.
  const now = useNow(500)
  const [redeemOpen, setRedeemOpen] = useState(false)
  const heat = heatMultiplier(heatStreak)
  const global = clickPower(
    { shards, achievementsEarned: achievements.length, tags, gallery, caps },
    now,
  )

  return (
    <section data-testid="sidebar-stats" aria-label="Clicker stats" className="flex flex-col gap-2 border-b border-edge pb-2">
      <h3 className={classes(MONO, TYPE.caption, WEIGHT.semibold, COLOR.muted, TRACKING.wide, 'uppercase')}>STATS</h3>
      <div data-testid="sidebar-footer" className="grid grid-cols-2 gap-2">
        <StatCell testId="hud-pts" icon={<Coin size={18} weight="bold" />} label="Points" value={points} format={fullNumber} accent={STAT_ACCENT.gold} title="Idle points — earned by clicking" />
        <StatCell testId="hud-shards" icon={<Diamond size={18} weight="bold" />} label="Shards" value={shards} format={fullNumber} accent={STAT_ACCENT.violet} onClick={() => setRedeemOpen(true)} title="Corruption shards — each adds 10% click power" />
        <StatCell testId="hud-combo" icon={<Lightning size={18} weight="bold" />} label="Combo" value={heat} format={(n) => `x${n.toFixed(2)}`} accent={STAT_ACCENT.orange} active={heat > 1 && now - lastClickAt <= HEAT_WINDOW_MS} title={`Heat combo: ${heatStreak} rapid clicks`} />
        <StatCell testId="hud-mult" icon={<Gauge size={18} weight="bold" />} label="Multiplier" value={global} format={(n) => `x${n.toFixed(2)}`} accent={STAT_ACCENT.cyan} title="Global click multiplier — shards, caps and trophies" />
        <StatCell testId="hud-tickets" icon={<Cards size={18} weight="bold" />} label="Cards" value={tickets} format={fullNumber} accent={STAT_ACCENT.pink} title={`${tickets} card ticket${tickets === 1 ? '' : 's'} waiting`} wide />
      </div>
      {redeemOpen && <ShardRedeemDialog onClose={() => setRedeemOpen(false)} />}
    </section>
  )
}
