"use client";

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OrbitIdentity } from '@orbit/crypto'
import { X } from '@phosphor-icons/react'
import type { FeedingChallengeApi } from '../../../hooks/useFeedingChallenge'
import { useOverlayLayer } from '../../../ui/kit'
import { CHROME, COLOR, GAP, ICON, RECIPE, TYPE, WEIGHT, classes } from '../../../ui/styles'
import '../../../ui/grid-animations.css'
import { FeedingChallengeGuest } from './FeedingChallengeGuest'
import { FeedingChallengeHost } from './FeedingChallengeHost'
import { FeedingChallengeScoreboard } from './FeedingChallengeScoreboard'

export interface FeedingChallengeOverlayProps {
  open: boolean
  onClose: () => void
  api: FeedingChallengeApi
  identity: OrbitIdentity | null
  /** Peer whose thread opened the challenge; without one the newest match is used. */
  peerId?: string | null
}

const CLOSE_HIT = classes(
  CHROME.iconButton,
  'relative min-h-11 min-w-11',
  'after:absolute after:-inset-[6px] after:content-[""]',
)

/** ONE fixed-size balloon: header and score stay put, only the body scrolls.
 *  It stacks from --z-modal (below --z-picker) in the kit's single overlay
 *  stack, so Escape belongs to the topmost layer and one press closes one layer. */
export function FeedingChallengeOverlay({
  open, onClose, api, identity, peerId,
}: FeedingChallengeOverlayProps) {
  const [nested, setNested] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const { zIndex } = useOverlayLayer(open && !nested, onClose, 'var(--z-modal)')

  useEffect(() => {
    if (!open) return
    const trigger = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    return () => {
      if (trigger?.isConnected) requestAnimationFrame(() => trigger.focus())
    }
  }, [open])

  const active = useMemo(() => {
    const pool = peerId ? api.matches.filter((m) => m.peerId === peerId) : api.matches
    return pool.find((m) => m.phase !== 'finished') ?? pool[0] ?? null
  }, [api.matches, peerId])

  if (!open || typeof document === 'undefined') return null

  const isGuest = active?.role === 'guest'
  return createPortal(
    <div
      className={classes(RECIPE.modalOverlay, 'items-center justify-center')}
      style={{ zIndex }}
      role="dialog"
      aria-label="Feeding challenge"
      data-testid="feeding-overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div
        className={classes(CHROME.overlayPanel, COLOR.fg, 'flex h-[min(38rem,calc(100dvh-var(--island-clearance)-3rem))] w-[min(38rem,calc(100vw-2rem))] flex-col overflow-hidden')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={classes(CHROME.barHeader, 'shrink-0')}>
          <div className={classes('flex min-w-0 items-center', GAP[2])}>
            <h2 className={classes(TYPE.sub, WEIGHT.bold, COLOR.fg)}>Feeding challenge</h2>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close feeding challenge" className={CLOSE_HIT}>
            <X className={ICON.md} aria-hidden="true" />
          </button>
        </div>
        <div className={classes('flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain styled-scrollbar p-3')}>
          <FeedingChallengeScoreboard matches={api.matches} tally={api.tally} peerId={peerId} />
          {isGuest && active ? (
            <FeedingChallengeGuest api={api} match={active} identity={identity} />
          ) : (
            <FeedingChallengeHost
              api={api}
              match={active?.role === 'host' ? active : null}
              peerId={peerId || active?.peerId || ''}
              identity={identity}
              onCropOpenChange={setNested}
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
