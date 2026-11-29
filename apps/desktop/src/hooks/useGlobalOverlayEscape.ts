import { useEffect, useRef } from 'react'

/**
 * ONE Escape owner for the few app-level overlays that do NOT use the kit's
 * `useOverlayLayer` (notification sidebar, admin dialog, lobby lightbox).
 *
 * Kit overlays keep their own owner: it listens in the CAPTURE phase on window
 * and stops propagation. This listener lives in the BUBBLE phase on document,
 * so when a kit layer is up its handler ends the event before this one ever
 * runs — one Escape closes exactly one (the top) layer, never two. When no kit
 * layer is up the event reaches document and this stack's top layer closes.
 */
interface AdhocOverlay {
  id: number
  close: () => void
}

const stack: AdhocOverlay[] = []
let seq = 0
let installed = false

function onEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  const top = stack[stack.length - 1]
  if (!top) return
  e.preventDefault()
  e.stopPropagation()
  // Closing flips `open` to false; the hook's effect then restores focus to
  // the element that opened this layer.
  top.close()
}

function ensureListener() {
  if (installed || typeof document === 'undefined') return
  document.addEventListener('keydown', onEscape)
  installed = true
}

function releaseListener() {
  if (!installed || stack.length || typeof document === 'undefined') return
  document.removeEventListener('keydown', onEscape)
  installed = false
}

/**
 * Register an ad-hoc overlay for the lifetime of `open`. Escape closes only
 * this stack's top layer; closing for ANY reason (Escape, X, backdrop, state)
 * returns focus to the element that opened it.
 */
export function useGlobalOverlayEscape(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const triggerRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false
        const trigger = triggerRef.current
        triggerRef.current = null
        if (trigger?.isConnected) requestAnimationFrame(() => trigger.focus())
      }
      return
    }

    wasOpenRef.current = true
    triggerRef.current = document.activeElement as HTMLElement | null

    const id = ++seq
    stack.push({ id, close: () => closeRef.current() })
    ensureListener()
    return () => {
      const i = stack.findIndex((o) => o.id === id)
      if (i >= 0) stack.splice(i, 1)
      if (!stack.length) seq = 0
      releaseListener()
    }
  }, [open])
}
