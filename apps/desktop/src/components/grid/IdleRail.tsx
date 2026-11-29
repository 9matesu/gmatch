/**
 * The clicker's one right slide-out rail. Only non-duplicated settings live
 * here: layout, the keepsake route and the full stat sheet. Shard redemption
 * is owned by the STATS shards button, not duplicated here.
 * Tags, caps and navigation belong to the pinned sidebar, so they never appear
 * twice when this rail is open. The kit's SideSheet owns Escape, the backdrop
 * click and the close button.
 */
import { SideSheet } from '../../ui/kit'
import { isGridMode, useGame } from '../../game/store'
import type { ViewMode } from '../../game/types'
import { MONO } from '../../ui/styles'
import StatsPanel from '../../ui/StatsPanel'
import { playPress } from '../../utils/sounds'

const MODES: ViewMode[] = ['1x1', '1x2', '2x2', '3x3']

const MODE_LABEL: Record<ViewMode, string> = {
  '1x1': '1×1',
  '1x2': '1×2',
  '2x2': '2×2',
  '3x3': '3×3',
  single: '1×1',
  grid: '3×3',
}

export default function IdleRail({ open, onClose }: { open: boolean; onClose: () => void }) {
  const viewMode = useGame((s) => s.viewMode)
  const setViewMode = useGame((s) => s.setViewMode)
  const current = useGame((s) => s.current)
  const gallery = useGame((s) => s.gallery)
  const addGalleryImage = useGame((s) => s.addGalleryImage)
  const alreadySaved = !!current && gallery.some((g) => g.url === current.url)

  return (
    <SideSheet open={open} onClose={onClose} title="Game actions" width="w-80 sm:w-96">
      <div className="space-y-3">
        {/* One layer: layout. The 3x3 board stays available, just not default. */}
        <section className="space-y-1.5">
          <h3 className={`${MONO} text-2xs font-bold uppercase text-retro-muted`}>Layout</h3>
          <div className="flex gap-1 rounded-lg border border-edge bg-black/40 p-1" role="group" aria-label="Feed layout">
            {MODES.map((mode) => {
              const active = viewMode === mode || (mode === '1x1' && !isGridMode(viewMode)) || (mode === '3x3' && viewMode === 'grid')
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  title={mode === '1x1' ? 'One large foe card' : mode === '3x3' ? 'Nine foes on a board' : `${MODE_LABEL[mode]} foes`}
                  onClick={() => { playPress(760); setViewMode(mode) }}
                  className={`${MONO} flex-1 cursor-pointer rounded-md border px-2 py-1.5 text-xs font-bold transition-colors ${active
                    ? 'border-retro-accent/60 bg-retro-accent/20 text-retro-fg'
                    : 'border-edge bg-glass-w5 text-retro-muted hover:text-retro-fg'
                    }`}
                >
                  {MODE_LABEL[mode]}
                </button>
              )
            })}
          </div>
        </section>

        {/* The existing durable keepsake route — no new buy economy. */}
        <button
          type="button"
          data-testid="rail-save-image"
          disabled={!current || alreadySaved}
          aria-label="Save current image to keepsakes"
          onClick={() => { if (current) addGalleryImage(current.url, current.tags) }}
          className={`${MONO} w-full cursor-pointer rounded-lg border border-retro-accent/50 bg-retro-accent/15 px-3 py-2 text-xs font-bold text-retro-fg transition-colors hover:bg-retro-accent/25 disabled:cursor-not-allowed disabled:opacity-40`}
        >
          {alreadySaved ? 'Image saved' : 'Save this image'}
        </button>

        {/* Tags, caps and navigation are owned by the pinned sidebar — never
            duplicated in this rail. Only the full stat sheet is extra here. */}
        <details data-testid="rail-full-stats" className="rounded-lg border border-edge bg-glass-w5">
          <summary className={`${MONO} cursor-pointer px-3 py-2 text-2xs font-bold uppercase text-retro-muted`}>
            Full stats
          </summary>
          <StatsPanel />
        </details>
      </div>
    </SideSheet>
  )
}
