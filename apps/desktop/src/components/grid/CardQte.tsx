import { useEffect, useRef, useState } from 'react'
import { Check, Pencil, X } from '@phosphor-icons/react'
import type { MintTicket } from '../../game/mint'
import { CARD_DROP_RATE } from '../../game/cardDrop'
import { NESTED_VIEWER_SELECTOR } from '../../ui/MediaViewerModal'
import {
  COLOR,
  ICON,
  MONO,
  MOTION,
  RARITY,
  SHADOW,
  TYPE,
  WEIGHT,
  classes,
} from '../../ui/tokens'

/** One five-second window per ticket. Not a modal: it never blocks the stage. */
const QTE_DEFAULT_MS = 5000
/** Poll cadence. The deadline is read from the injected clock, not wall time. */
const QTE_TICK_MS = 100

/** The printed odds — never a hidden roll (docs/CLICKER-REPLAN.md rev 3). */
const DROP_RATE_LABEL = `Drop ${Math.round(CARD_DROP_RATE * 100)}%`

/** Visual 32px control; ::after is an invisible 44px hit box (AGENTS.md). */
const QTE_CONTROL = classes(
  'relative inline-flex size-8 shrink-0 items-center justify-center rounded-md border',
  COLOR.edge,
  COLOR.canvasSurface,
  COLOR.fg,
  COLOR.hoverFg,
  COLOR.hoverEdgeStrong,
  MOTION.transition.micro,
  COLOR.focusRing,
  'focus-visible:outline-none focus-visible:ring-2 cursor-pointer',
  'disabled:cursor-not-allowed disabled:opacity-40',
  'after:absolute after:-inset-[6px] after:content-[""]',
)

export interface CardQteProps {
  /** The queue. Only `tickets[0]` is ever on screen; the rest are a MONO `+N`. */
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
 * The one-shot card popup. A fixed, `pointer-events-none` layer sits over the
 * viewport; only the small solid panel re-enables pointer events, so pressing
 * the picture still scores. Escape declines the current ticket like Decline —
 * this is deliberately NOT a modal and never traps focus.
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

  useEffect(() => {
    if (!ticket) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // A real modal above this popup owns the first Escape. Use the same
      // marker the three clicker browse shells and the nested viewer use.
      if (document.querySelector('[role="dialog"]') || document.querySelector(NESTED_VIEWER_SELECTOR)) return
      e.preventDefault()
      onDecline(ticket)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ticket, onDecline])

  if (!ticket) return null

  const drop = (ticket as MintTicket & { drop?: { rarity?: string } }).drop
  const rarity = String(drop?.rarity ?? ticket.rarity)
  const tier = RARITY[rarity.toLowerCase() as keyof typeof RARITY] ?? COLOR.fg

  return (
    <div
      data-testid="card-qte"
      className="pointer-events-none fixed bottom-[calc(var(--dock-h)+0.5rem)] right-3 z-[var(--z-picker)]"
    >
      <section
        data-testid="card-qte-panel"
        role="group"
        aria-label="Minted card"
        className={classes(
          // Opaque canvas fill, never `solid-panel` (that resolves to
          // --color-glass / --panel-alpha) and never a glass/blur tier.
          'pointer-events-auto flex w-40 flex-col gap-1 rounded-lg border bg-surface-canvas p-2',
          COLOR.edge,
          SHADOW.panel,
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={classes(MONO, TYPE.caption, WEIGHT.bold, 'uppercase truncate', tier)}>
            {rarity}
          </span>
          <span data-testid="qte-countdown" className={classes(MONO, TYPE.caption, COLOR.muted)}>
            {secondsLeft}s
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span data-testid="qte-drop-rate" className={classes(MONO, TYPE.caption, COLOR.muted)}>
            {DROP_RATE_LABEL}
          </span>
          {tickets.length > 1 && (
            <span data-testid="qte-queue" className={classes(MONO, TYPE.caption, COLOR.muted)}>
              +{tickets.length - 1}
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            data-testid="qte-accept"
            aria-label={`Accept minted card: ${rarity}`}
            title="Accept"
            disabled={isPending}
            onClick={() => onAccept(ticket)}
            className={QTE_CONTROL}
          >
            <Check className={ICON.sm} aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="qte-edit"
            aria-label={`Edit minted card: ${rarity}`}
            title="Edit"
            disabled={isPending}
            onClick={() => onEdit(ticket)}
            className={QTE_CONTROL}
          >
            <Pencil className={ICON.sm} aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="qte-decline"
            aria-label={`Decline minted card: ${rarity}`}
            title="Decline"
            disabled={isPending}
            onClick={() => onDecline(ticket)}
            className={QTE_CONTROL}
          >
            <X className={ICON.sm} aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  )
}
