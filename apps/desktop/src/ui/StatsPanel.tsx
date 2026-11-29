import { useCallback, useEffect, useState } from 'react'
import { useGame } from '../game/store'
import { CRIT_MULT, clickPower } from '../game/economy'
import { clearImageCache, imageCacheStats, onCacheUpdated, type ImageCacheStats } from '../services/imageCache'
import { formatNum } from './format'
import { MONO, PLATE } from './styles'
import { Skeleton } from '../components/Skeleton'
import {
  Coins,
  Lightning,
  CursorClick,
  Sparkle,
  Images,
  Trash,
} from '@phosphor-icons/react'
import { playPress } from '../utils/sounds'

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
