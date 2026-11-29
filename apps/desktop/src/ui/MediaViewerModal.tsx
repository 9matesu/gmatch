import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'

interface Props {
  onClose: () => void
  children: ReactNode
  label?: string
  /** The whole collection this panel browses. One panel owns the traversal;
   *  opening another tile never mounts a second, differently-filled panel. */
  items?: Array<{ id: string }>
  selectedId?: string | null
  onSelect?: (id: string) => void
}

/**
 * One DOM marker for "a nested viewer is up". Parent browse modals check it in
 * their Escape handler, so one Escape closes the viewer and leaves the parent
 * open instead of closing both layers at once.
 */
export const NESTED_VIEWER_SELECTOR = '[data-gmatch-nested-viewer]'

/** Compact controls keep their small visual, but expose a 44px invisible tap
 *  layer (AGENTS.md). The pseudo-element inherits the button's click target. */
const HIT_44 = 'after:absolute after:-inset-2 after:content-[""]'

/**
 * Independent viewer: portaled to <body> (never clipped by a tab panel's
 * overflow) and movable by dragging the frame itself. When `items` is given it
 * is a SINGLE panel over that collection — arrows change `selectedId` in place
 * instead of opening a new panel per tile. Escape and focus restore belong to
 * this panel, the same way they belong to any other real modal.
 */
export default function MediaViewerModal({ onClose, children, label, items, selectedId, onSelect }: Props) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const dragRef = useRef<{ dx: number; dy: number } | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button,video')) return
    const rect = e.currentTarget.getBoundingClientRect()
    dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top }
    setPos({ x: rect.left, y: rect.top })
    const move = (ev: PointerEvent) =>
      setPos({ x: ev.clientX - dragRef.current!.dx, y: ev.clientY - dragRef.current!.dy })
    const up = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }

  // One modal instance owns Escape and gives focus back to the tile that
  // opened it. The listener runs for the lifetime of the panel, not for the
  // lifetime of an inline `onClose` closure.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null
    panelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (trigger?.isConnected) trigger.focus()
    }
  }, [])

  const idx = items && selectedId ? items.findIndex((i) => i.id === selectedId) : -1
  const step = (dir: 1 | -1) => {
    if (!items || idx < 0 || !onSelect) return
    onSelect(items[(idx + dir + items.length) % items.length].id)
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[var(--z-modal)] bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-gmatch-nested-viewer=""
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="absolute flex max-h-[86vh] max-w-[92vw] cursor-grab flex-col items-center outline-none active:cursor-grabbing"
        style={pos ? { left: pos.x, top: pos.y } : { left: '50%', top: '50%', transform: 'translate(-50%,-50%)' }}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={startDrag}
      >
        {children}
        {idx >= 0 && items && items.length > 1 && onSelect && (
          <>
            <button
              type="button"
              aria-label="Previous keepsake"
              title="Previous"
              data-hit="44"
              className={`absolute left-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0 bg-black/70 p-0 text-retro-fg/90 backdrop-blur-sm transition-colors hover:bg-black/90 hover:text-retro-fg ${HIT_44}`}
              onClick={(e) => { e.stopPropagation(); step(-1) }}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              aria-label="Next keepsake"
              title="Next"
              data-hit="44"
              className={`absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0 bg-black/70 p-0 text-retro-fg/90 backdrop-blur-sm transition-colors hover:bg-black/90 hover:text-retro-fg ${HIT_44}`}
              onClick={(e) => { e.stopPropagation(); step(1) }}
            >
              <ChevronRight size={18} />
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="Close viewer"
          title="Close viewer"
          data-hit="44"
          className={`absolute right-1.5 top-1.5 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-black/60 p-0 text-retro-fg/90 hover:bg-black/85 ${HIT_44}`}
          onClick={onClose}
        >
          <X />
        </button>
      </div>
    </div>,
    document.body,
  )
}
