import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RARITY_TIERS, type CardRarity } from '@orbit/shared'
import { useReducedMotion } from '../../ui/useReducedMotion'
import type { MintTicket } from '../../game/mint'
import { CARD_DROP_RATE, type CardFrame } from '../../game/cardDrop'
import { NESTED_VIEWER_SELECTOR } from '../../ui/MediaViewerModal'
import { GameCard } from '../cards/GameCard'
import { cachedImageFor } from '../../services/imageCache'
import {
  buttonClass,
  CHROME,
  classes,
  COLOR,
  MONO,
  MOTION,
  RECIPE,
  TYPE,
  WEIGHT,
} from '../../ui/tokens'

/** One five-second window per ticket. */
const QTE_DEFAULT_MS = 5000
/** Poll cadence. The deadline is read from the injected clock, not wall time. */
const QTE_TICK_MS = 100

/** The printed odds — never a hidden roll (docs/CLICKER-REPLAN.md rev 3). */
const DROP_RATE_LABEL = `Drop ${Math.round(CARD_DROP_RATE * 100)}%`

export interface CardQteProps {
  /** The queue. Only `tickets[0]` is on screen; the rest are a MONO `+N`. */
  tickets: MintTicket[]
  onAccept: (t: MintTicket) => void
  onEdit: (t: MintTicket) => void
  /** Free removal — no service call, no cost, no error toast. */
  onDecline: (t: MintTicket) => void
  pendingIds?: ReadonlySet<string> | string[]
  /** Called AFTER the free decline on timeout; the caller owns the honest toast. */
  onExpire?: (t: MintTicket) => void
  /** Injectable clock for tests. Defaults to `Date.now`. */
  now?: () => number
  /** Overridable in tests; the product value is always 5000ms. */
  durationMs?: number
}

/**
 * One ticket, one deadline. The timer is checked against an injectable clock on
 * a short interval, so every effect has a cleanup and a test can drive it either
 * with fake timers or by advancing `now()`. A ticket id change restarts the
 * window and resets the one-shot expiry guard.
 *
 * A ticket whose forge/Edit is in flight is PAUSED, not expired: every tick
 * pushes the deadline forward by the elapsed time, so the remaining window is
 * frozen and resumes from where it stopped when the in-flight flag clears.
 * Nothing can decline a ticket while its Accept or Edit is active.
 */
function useTicketDeadline(
  ticketId: string | undefined,
  durationMs: number,
  now: () => number,
  onExpire: () => void,
  paused: boolean,
): number {
  const [leftMs, setLeftMs] = useState(durationMs)
  const expiredRef = useRef<string | null>(null)
  const nowRef = useRef(now)
  const expireRef = useRef(onExpire)
  const pausedRef = useRef(paused)
  nowRef.current = now
  expireRef.current = onExpire
  pausedRef.current = paused

  useEffect(() => {
    if (!ticketId) return
    expiredRef.current = null
    let last = nowRef.current()
    let deadline = last + durationMs
    const tick = () => {
      const t = nowRef.current()
      if (pausedRef.current) {
        // Freeze the REMAINING window; a resumed ticket does not get a fresh 5s.
        deadline += t - last
        last = t
        return
      }
      last = t
      if (expiredRef.current === ticketId) return
      const left = Math.max(0, deadline - t)
      setLeftMs(left)
      if (left <= 0) {
        // One decline per ticket, even if a late interval or a re-render lands.
        expiredRef.current = ticketId
        expireRef.current()
      }
    }
    tick()
    const id = setInterval(tick, QTE_TICK_MS)
    return () => clearInterval(id)
  }, [ticketId, durationMs])

  return Math.ceil(leftMs / 1000)
}

/**
 * The one-shot card reveal is a REAL centered modal for its 5s window: one
 * scrim, the same `GameCard` the Cards tab uses, and the three actions. Escape
 * and a scrim click both decline; focus returns to whatever opened it. A modal
 * above this one (the Create Card forge) owns the first Escape.
 */
export default function CardQte({
  tickets,
  onAccept,
  onEdit,
  onDecline,
  pendingIds,
  onExpire,
  now = Date.now,
  durationMs = QTE_DEFAULT_MS,
}: CardQteProps) {
  const ticket = tickets[0]
  const pending = new Set<string>(pendingIds ?? [])
  const isPending = !!ticket && pending.has(ticket.id)
  const secondsLeft = useTicketDeadline(ticket?.id, durationMs, now, () => {
    if (!ticket) return
    // Timeout is a DISCARD, not a failure: remove it for free, then let the
    // caller say plainly that nothing was created.
    onDecline(ticket)
    onExpire?.(ticket)
  }, isPending)
  const reduceMotion = useReducedMotion()

  const panelRef = useRef<HTMLElement>(null)
  const ticketRef = useRef(ticket)
  const declineRef = useRef(onDecline)
  ticketRef.current = ticket
  declineRef.current = onDecline

  useEffect(() => {
    const current = ticketRef.current
    if (!current) return
    const trigger = document.activeElement as HTMLElement | null
    panelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // One Escape closes ONE layer: a real dialog above ours (the forge) or
        // the nested keepsake viewer stands down first.
        if (
          document.querySelector('[role="dialog"]:not([data-card-qte-modal])') ||
          document.querySelector(NESTED_VIEWER_SELECTOR)
        ) {
          return
        }
        e.preventDefault()
        if (ticketRef.current) declineRef.current(ticketRef.current)
        return
      }
      if (e.key !== 'Tab') return
      const focusables = Array.from(
        panelRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [],
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (trigger?.isConnected) requestAnimationFrame(() => trigger.focus())
    }
  }, [ticket?.id])

  if (!ticket) return null

  const drop = (ticket as MintTicket & { drop?: { rarity?: string; frame?: string; name?: string } }).drop
  const rarityKey = String(drop?.rarity ?? ticket.rarity).toLowerCase() as CardRarity
  const tier = RARITY_TIERS[rarityKey] ?? RARITY_TIERS.common
  const frame = (drop?.frame ?? 'chrome') as CardFrame
  const src = ticket.source ? cachedImageFor(ticket.source) ?? ticket.source : undefined
  const rarity = tier.label

  return createPortal(
    <div
      data-testid="card-qte"
      data-card-qte-modal=""
      role="dialog"
      aria-modal="true"
      aria-label="Card found"
      className={classes(RECIPE.modalOverlay, 'items-center justify-center')}
      onClick={(e) => {
        if (e.target === e.currentTarget) declineRef.current(ticket)
      }}
    >
      <section
        ref={panelRef}
        tabIndex={-1}
        data-testid="card-qte-panel"
        className={classes(
          CHROME.overlayPanel,
          'flex max-h-[calc(100dvh-2rem)] w-[min(22rem,calc(100vw-2rem))] flex-col items-center gap-3 overflow-y-auto overscroll-contain styled-scrollbar p-4 outline-none',
          !reduceMotion && MOTION.keyframe.pop,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex w-full items-center justify-between gap-2">
          <h2 className={classes(TYPE.sub, WEIGHT.bold, COLOR.fg)}>Card found</h2>
          <span data-testid="qte-countdown" className={classes(MONO, TYPE.caption, COLOR.muted)}>
            {secondsLeft}s
          </span>
        </header>

        {/* The SAME premium card as the Cards tab: frame finish, rarity accent
            and 3D tilt come from GameCard, never a second card skin here. */}
        <GameCard
          objectId={null}
          src={src}
          width={180}
          height={240}
          name={drop?.name ?? `${tier.label} find`}
          rarity={tier}
          frame={frame}
          clicker
          interactive={!reduceMotion}
          className="max-w-full"
        />

        <div className="flex w-full items-center justify-between gap-2">
          <span data-testid="qte-drop-rate" className={classes(MONO, TYPE.caption, COLOR.muted)}>
            {DROP_RATE_LABEL}
          </span>
          {tickets.length > 1 && (
            <span data-testid="qte-queue" className={classes(MONO, TYPE.caption, COLOR.muted)}>
              +{tickets.length - 1}
            </span>
          )}
        </div>

        <div className="grid w-full grid-cols-3 gap-1.5">
          <button
            type="button"
            data-testid="qte-accept"
            aria-label={`Accept minted card: ${rarity}`}
            title="Forge this card now"
            disabled={isPending}
            onClick={() => onAccept(ticket)}
            className={buttonClass('primary', 'sm', 'w-full min-h-11')}
          >
            Accept
          </button>
          <button
            type="button"
            data-testid="qte-edit"
            aria-label={`Edit minted card: ${rarity}`}
            title="Open the card creator"
            disabled={isPending}
            onClick={() => onEdit(ticket)}
            className={buttonClass('secondary', 'sm', 'w-full min-h-11')}
          >
            Edit
          </button>
          <button
            type="button"
            data-testid="qte-decline"
            aria-label={`Decline minted card: ${rarity}`}
            title="Discard this card for free"
            disabled={isPending}
            onClick={() => onDecline(ticket)}
            className={buttonClass('ghost', 'sm', 'w-full min-h-11')}
          >
            Decline
          </button>
        </div>
      </section>
    </div>,
    document.body,
  )
}
