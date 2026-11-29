import { useCallback, useEffect, useState } from 'react'
import { ArrowClockwise, Download, HardDrive, Trash } from '@phosphor-icons/react'
import {
  clearImageCache,
  isCacheAvailable,
  listCachedPictures,
  onCacheUpdated,
} from '../../services/imageCache'
import { useGame } from '../../game/store'
import { anyTagBlocked } from '../../game/tagFilter'
import { thumbUrl } from '../../utils/thumb'
import type { CachedPicture } from '../../types/gmatch-bridge'

function fmtBytes(n: number): string {
  if (!n || n < 0) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/** How many cached pictures the viewer mounts at once. */
const CACHE_WINDOW = 60

/** 32px visual control with the invisible 44px tap layer (AGENTS.md). SOLID
 *  surface only: no glass fill, no transparency, no black void. */
const TOOL_BTN =
  'relative inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-edge bg-surface-raised text-retro-body hover:border-edge-strong hover:text-retro-fg cursor-pointer after:absolute after:-inset-[6px] after:content-[""]'

/**
 * The clicker's picture cache, newest first.
 *
 * The cache is the encrypted disk LRU the main process fills while you play
 * (gmcache://). Every row on screen comes from `listCachedPictures()` — the
 * main process's persisted index — never from a made-up placeholder. When no
 * bridge exists (browser dev) the viewer says so instead of pretending the
 * device has an empty cache.
 *
 * Read-only apart from Clear and the save: a tile renders from local bytes,
 * and clicking it captures those bytes durably (the route a drained foe takes).
 */
export function ClickerCacheView({
  toast,
}: {
  toast?: (m: string, t?: 'success' | 'error' | 'info') => void
}) {
  const [items, setItems] = useState<CachedPicture[]>([])
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState<Record<string, boolean>>({})
  // The cache can hold hundreds of pictures. Rendering them ALL mounts
  // hundreds of <img> elements at once — the "load everything in a heap"
  // behaviour. The viewer shows a bounded window and grows it on demand.
  const [windowSize, setWindowSize] = useState(CACHE_WINDOW)
  const addGalleryImage = useGame((s) => s.addGalleryImage)
  // A cached row has bytes + a url, not tags. The tags live on the posts the
  // game already holds; resolve them here and apply the SAME canonical gate as
  // the feed so a banned/excluded picture is never shown again.
  const past = useGame((s) => s.past)
  const gallery = useGame((s) => s.gallery)
  const queue = useGame((s) => s.queue)
  const grid = useGame((s) => s.grid)
  const current = useGame((s) => s.current)
  const available = isCacheAvailable()

  const load = useCallback(async () => {
    // Re-LIST in place. The first load owns the loading state; a refresh (or a
    // cache:updated event) swaps the rows without collapsing the grid to a text
    // line and back, so the balloon's size never jumps under the pointer.
    // The main process dedupes by content hash (and by local file for legacy
    // rows) before crossing IPC; a second pass here would only hide real rows.
    setItems(await listCachedPictures())
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // A picture written while the viewer is open must appear without a manual
  // Refresh. The bytes are already on disk: re-LIST only, never re-download.
  useEffect(() => onCacheUpdated(() => { void load() }), [load])

  const clear = async () => {
    // clearImageCache() -> window.gmatch.clearCache() -> ipcRenderer.invoke
    // ('cache:clear') -> main's imageCache.clearCache(). The main process does
    // NOT emit cache:updated on a clear, so the reload here is the only way
    // the viewer learns the cache is now empty.
    await clearImageCache()
    await load()
  }

  const tagsByUrl = new Map<string, string[]>()
  const remember = (url: string | undefined, tags: readonly string[] | undefined) => {
    if (url && tags && !tagsByUrl.has(url)) tagsByUrl.set(url, [...tags])
  }
  remember(current?.url, current?.tags)
  for (const p of [...past, ...queue]) remember(p.url, p.tags)
  for (const c of grid) remember(c.post.url, c.post.tags)
  for (const g of gallery) remember(g.url, g.tags)
  // A cached row carries its own tags across restarts; fall back to a foe the
  // session still holds. A row with NO known tags is hidden: after a ban (or a
  // restart) the viewer must never re-serve a picture whose tags it cannot
  // prove are safe.
  const visible = items.filter((p) => {
    const tags = tagsByUrl.get(p.url) ?? p.tags
    return !!tags && tags.length > 0 && !anyTagBlocked(tags)
  })
  const total = visible.reduce((n, p) => n + (p.bytes || 0), 0)

  const save = (p: CachedPicture) => {
    if (addGalleryImage(p.url)) {
      setSaved((prev) => ({ ...prev, [p.url]: true }))
      toast?.('Saved to your gallery', 'success')
    } else {
      toast?.('Already in your gallery', 'info')
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-retro-fg">
          <HardDrive className="h-4 w-4" />
          Temporary picture cache ({visible.length})
          {total > 0 && <span className="font-normal text-retro-muted">· {fmtBytes(total)}</span>}
        </div>
        {available && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void load()}
              aria-label="Refresh cache list"
              className={TOOL_BTN}
            >
              <ArrowClockwise size={13} weight="bold" />
            </button>
            <button
              type="button"
              onClick={() => void clear()}
              aria-label="Clear picture cache"
              className={TOOL_BTN}
            >
              <Trash size={13} weight="bold" />
            </button>
          </div>
        )}
      </div>

      {!available ? (
        <p className="text-xs text-retro-muted">Cache unavailable in browser dev</p>
      ) : loading ? (
        <p className="text-xs text-retro-muted">Reading cache…</p>
      ) : visible.length === 0 ? (
        <p className="text-xs text-retro-muted">No cached pictures on this device</p>
      ) : (
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {visible.slice(0, windowSize).map((p) => (
            <button
              key={p.url}
              type="button"
              onClick={() => save(p)}
              title={saved[p.url] ? 'Already saved to your gallery' : 'Save to gallery'}
              aria-label={`Save to gallery: ${p.url}`}
              className="group relative aspect-square overflow-hidden rounded-md border border-edge bg-retro-bg transition hover:border-retro-accent/60 cursor-pointer"
            >
              {p.mime.startsWith('video/') ? (
                <video
                  src={p.local}
                  muted
                  playsInline
                  preload="metadata"
                  className="h-full w-full object-cover"
                />
              ) : (
                <img
                  // Thumbnail, not the original: the cache viewer can hold
                  // hundreds of full-size pictures, and decoding them all
                  // cost ~1 GB of bitmaps. The main process generates the
                  // small copy on demand.
                  src={thumbUrl(p.local) ?? p.local}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              )}
              <span className="absolute inset-0 hidden items-center justify-center bg-black/50 group-hover:flex">
                {saved[p.url] ? (
                  <span className="text-2xs font-bold text-white">Saved</span>
                ) : (
                  <Download className="h-4 w-4 text-white" />
                )}
              </span>
              {saved[p.url] && (
                <span className="absolute bottom-0 right-0 rounded-tl bg-black/70 px-1 text-2xs font-bold text-white">
                  Saved
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {available && visible.length > windowSize && (
        <button
          type="button"
          data-testid="cache-show-more"
          onClick={() => setWindowSize((n) => n + CACHE_WINDOW)}
          className="min-h-11 w-full cursor-pointer rounded-md border border-edge bg-surface-raised py-1.5 text-2xs font-semibold text-retro-fg transition hover:border-edge-strong"
        >
          Show more ({visible.length - windowSize} left)
        </button>
      )}
    </div>
  )
}

export default ClickerCacheView
