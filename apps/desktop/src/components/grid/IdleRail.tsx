/**
 * The clicker's one right slide-out rail. Only non-duplicated settings live
 * here: layout, the keepsake route, shard redemption and the full stat sheet.
 * Tags, caps and navigation belong to the pinned sidebar, so they never appear
 * twice when this rail is open. The kit's SideSheet owns Escape, the backdrop
 * click and the close button.
 */
import { useState } from 'react'
import { SideSheet } from '../../ui/kit'
import { isGridMode, useGame } from '../../game/store'
import type { ViewMode } from '../../game/types'
import { MONO } from '../../ui/styles'
import { formatNum } from '../../ui/format'
import { redeemShards } from '../../services/shardRedeem'
import { getCurrentIdentity } from '../../hooks/useIdentity'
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
  const shards = useGame((s) => s.shards)
  const addGalleryImage = useGame((s) => s.addGalleryImage)
  const alreadySaved = !!current && gallery.some((g) => g.url === current.url)

  // Shard redemption is an economy action, so it lives in the Actions rail
  // (moved out of the primary status row). Same logic, one owner: spend only
  // what the node says it took, report the real g$ grant.
  const [redeeming, setRedeeming] = useState(false)
  const redeem = async () => {
    const identity = getCurrentIdentity()
    if (!identity) {
      useGame.getState().notify('Redemption needs a signed-in wallet — nothing was spent.')
      return
    }
    setRedeeming(true)
    try {
      const result = await redeemShards(identity, 1000)
      if (result.ok) {
        useGame.getState().spendShards(result.shardsSpent)
        useGame.getState().notify(
          `Redeemed ${result.shardsSpent} shards — +${formatNum(result.grantedG)} g$ credited.`,
        )
      } else {
        const wait = result.retryAfterMs ? ` Retry in ${Math.ceil(result.retryAfterMs / 1000)}s.` : ''
        useGame.getState().notify(`Redemption failed — ${result.error ?? 'node refused'}.${wait}`)
      }
    } finally {
      setRedeeming(false)
    }
  }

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

        {/* The one authorized crossing out of the idle economy (SPEC §2):
            1000 shards → g$, capped server-side. A 44px target, never a
            primary-status CTA. */}
        <button
          type="button"
          data-testid="redeem-shards"
          aria-label="Redeem 1000 shards"
          title="One-way: redeem 1000 shards for g$ on the node, at its rate"
          disabled={shards < 1000 || redeeming}
          onClick={() => void redeem()}
          className={`${MONO} flex min-h-11 w-full cursor-pointer items-center justify-center rounded-lg border border-retro-accent/50 bg-retro-accent/15 px-3 text-xs font-bold text-retro-fg transition-colors hover:bg-retro-accent/25 disabled:cursor-not-allowed disabled:opacity-40`}
        >
          {redeeming ? 'Redeeming…' : 'Redeem 1000 shards'}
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
