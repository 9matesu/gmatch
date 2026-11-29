import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowsIn,
  ArrowsOut,
  Coin,
  Diamond,
  Eye,
  EyeSlash,
  FolderOpen,
  HardDrive,
  Images,
  Lightning,
  MagnifyingGlass,
  Prohibit,
  SidebarSimple,
  Sparkle,
  SpeakerHigh,
  SpeakerSlash,
  Sword,
  X,
} from '@phosphor-icons/react'
import GoonPanel from '../../ui/GoonPanel'
import { NESTED_VIEWER_SELECTOR } from '../../ui/MediaViewerModal'
import CardQte from './CardQte'
import { useToast } from '../Toast'
import { useGame, rarityBaseForPost } from '../../game/store'
import { imageRarity } from '../../game/rarity'
import { ALL_CAP_IDS, CAPS, capPrice, capStackMultiplier, capStacks } from '../../game/caps'
import { HEAT_WINDOW_MS, heatMultiplier } from '../../game/economy'
import { nextDryKos, type MintTicket } from '../../game/mint'
import { formatNum } from '../../ui/format'
import { CLICKER_CARD_TAG, createCardFromMedia } from '../../utils/cardCollection'
import { mediaUrlToCachedFile } from '../../utils/cacheMedia'
import { getCurrentIdentity } from '../../hooks/useIdentity'
import { useGlobalOverlayEscape } from '../../hooks/useGlobalOverlayEscape'
import IdleGalleryView from './IdleGalleryView'
import TagBrowser from './TagBrowser'
import { ClickerCacheView } from './ClickerCacheView'
import IdleRail from './IdleRail'
import { TagsMini, TagsTab } from '../../ui/ShopPanel'
import { playPress } from '../../utils/sounds'
import {
  CHROME,
  COLOR,
  MONO,
  MOTION,
  PADDING,
  RARITY,
  RECIPE,
  TYPE,
  WEIGHT,
  classes,
} from '../../ui/tokens'
import { BROWSE_BALLOON, CLICKER_STAGE_FRAME } from '../../ui/styles'
import '../../ui/grid-animations.css'
import '../../ui/clicker.css'

/**
 * Escape closes the clicker's modals and returns focus to whatever opened them.
 *
 * These are hand-rolled shells (a wide custom header the kit's `Modal` does not
 * have), so they need their own key handler — one hook, all four modals. The
 * nested keepsake viewer checks the same DOM marker and owns its own Escape, so
 * one Escape closes one layer. `useGlobalOverlayEscape` cannot own these: its
 * document-level listener would fire BEFORE the viewer's window listener and
 * close the parent first.
 */
function useEscapeClose(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const triggerRef = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (!open) {
      if (wasOpen.current) {
        wasOpen.current = false
        const trigger = triggerRef.current
        triggerRef.current = null
        if (trigger?.isConnected) requestAnimationFrame(() => trigger.focus())
      }
      return
    }
    wasOpen.current = true
    triggerRef.current = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // One Escape closes ONE layer: while a keepsake viewer is up this parent
      // stands down, and the viewer returns focus to the tile that opened it.
      if (document.querySelector(NESTED_VIEWER_SELECTOR)) return
      e.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
}

/** One opaque close affordance shared by the three browse modals. */
const MODAL_CLOSE = classes(
  'relative flex h-7 w-7 items-center justify-center rounded-lg border',
  COLOR.edge,
  COLOR.surfaceRaised,
  COLOR.muted,
  COLOR.hoverFg,
  COLOR.hoverEdgeStrong,
  MOTION.transition.micro,
  'cursor-pointer',
  'after:absolute after:-inset-[6px] after:content-[""]',
)

/** Compact visual controls keep a 44px invisible hit box (AGENTS.md). */
const HIT = 'min-h-11 min-w-11'

/** Invisible 44px tap layer over a 32px visual toolbar control. */
const TOOL_HIT = 'after:absolute after:-inset-[6px] after:content-[""]'

/** A 32px toolbar target — one row of six, no dividers inside the grid. */
const TOOL_BTN = classes(
  'relative inline-flex size-8 shrink-0 items-center justify-center rounded-md border',
  COLOR.edge,
  COLOR.surfaceRaised,
  COLOR.body,
  COLOR.hoverFg,
  COLOR.hoverEdgeStrong,
  MOTION.transition.micro,
  COLOR.focusRing,
  'focus-visible:outline-none focus-visible:ring-2 cursor-pointer',
  'disabled:cursor-not-allowed disabled:opacity-40',
  TOOL_HIT,
)

/** One icon-first readout in the single compact stat row. MONO value, one
 *  label in the tooltip only — no repeated caption under the number. */
function Stat({ icon, value, active, title, testId }: { icon: ReactNode; value: string; active?: boolean; title?: string; testId?: string }) {
  return (
    <div
      data-testid={testId}
      title={title}
      aria-label={title}
      className={classes('flex min-w-0 items-center justify-center gap-1 rounded-md border px-1 py-0.5', COLOR.edge, COLOR.canvasSurface)}
    >
      <span aria-hidden="true" className={`shrink-0 ${COLOR.muted}`}>{icon}</span>
      <span className={classes(MONO, TYPE.caption, WEIGHT.bold, active ? 'text-warning-fg' : COLOR.fg, 'truncate')}>
        {value}
      </span>
    </div>
  )
}

/** The ONE fixed-size balloon shell behind the gallery / browser / cache
 *  browse modals. Header is pinned; the body is the only scroll container.
 *  `RECIPE.modalOverlay` keeps it above the island and below --z-picker. */
function BrowseBalloon({
  label,
  title,
  icon,
  closeLabel,
  onClose,
  children,
  testId,
}: {
  label: string
  title: string
  icon: ReactNode
  closeLabel: string
  onClose: () => void
  children: ReactNode
  testId: string
}) {
  return (
    <div
      className={classes(RECIPE.modalOverlay, 'items-center justify-center')}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-testid={testId}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className={classes(BROWSE_BALLOON, COLOR.fg)} onClick={(e) => e.stopPropagation()}>
        <div className={classes(CHROME.barHeader, 'shrink-0')}>
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-retro-accent/30 bg-retro-accent/15 text-retro-accent">
              {icon}
            </div>
            <h3 className={classes(TYPE.sub, WEIGHT.bold, COLOR.fg)}>{title}</h3>
          </div>
          <button type="button" onClick={onClose} className={MODAL_CLOSE} aria-label={closeLabel}>
            <X size={14} weight="bold" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain styled-scrollbar pt-3">
          {children}
        </div>
      </div>
    </div>
  )
}

/** Nav button: icon above label, four equal columns, one label per intent. */
function NavButton({
  icon,
  label,
  title,
  onClick,
}: {
  icon: ReactNode
  label: string
  title: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={label}
      className={classes(
        HIT,
        'flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border',
        COLOR.edge,
        COLOR.surfaceRaised,
        COLOR.fg,
        COLOR.hoverFg,
        COLOR.hoverEdgeStrong,
        MOTION.transition.micro,
        'cursor-pointer',
      )}
    >
      {icon}
      <span className={classes(TYPE.caption, WEIGHT.medium, 'truncate')}>{label}</span>
    </button>
  )
}

/**
 * "Babecock · Idle" workspace: one flat grid — the picture alone on the left,
 * six fixed sections on the right. Only `.feed` scrolls; there is no floating
 * card, no nested panel, no duplicated counter or control anywhere.
 */
export default function GridWorkspace({
  idleFullscreen = false,
  onToggleFullscreen,
  onOpenSources,
  onRepostImage,
  onAddToStory,
  onCreateCard,
  onSetWallpaper,
  onCloseForge,
}: {
  idleFullscreen?: boolean
  onToggleFullscreen?: () => void
  onOpenSources?: () => void
  onRepostImage?: (media: { url: string; tags: string[]; name?: string; kind?: 'video' | 'image'; mimeType?: string }) => void
  onAddToStory?: (media: { url: string; tags: string[]; name?: string; kind?: 'video' | 'image'; mimeType?: string }) => void
  onCreateCard?: (media: { url: string; tags: string[]; name: string; clicker?: boolean; ticketId?: string }) => void
  onSetWallpaper?: (url: string) => void
  /** App registers a callback for the CreateCardModal close path. The returned
   *  function unregisters it. A close WITHOUT creation releases the edit ticket
   *  (Accept/Decline become usable again); a created card is consumed by the
   *  identified `orbit-cards-refresh` instead. */
  onCloseForge?: (onClosed: () => void) => () => void
}) {
  const ageVerified = useGame((s) => s.ageVerified)
  const toasts = useGame((s) => s.toasts)
  const gallery = useGame((s) => s.gallery)
  const { toast } = useToast()
  const [railOpen, setRailOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [browserOpen, setBrowserOpen] = useState(false)
  const [cacheOpen, setCacheOpen] = useState(false)
  // The compact sidebar line opens the FULL tag panel (market + custom) here.
  const [tagsModalOpen, setTagsModalOpen] = useState(false)
  // UI-only: the sidebar column collapses to zero and the media expands. The
  // CSS owns the geometry; this boolean is the whole state of the toggle.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  // The picture's two display toggles are session state owned here so both
  // surfaces (the stage and the toolbar) read the SAME value. Fit/Fill is gone
  // (F1): the picture is never cropped or expanded on load.
  const [motionMuted, setMotionMuted] = useState(true)
  const [blurMedia, setBlurMedia] = useState(false)
  useEscapeClose(galleryOpen, () => setGalleryOpen(false))
  useEscapeClose(browserOpen, () => setBrowserOpen(false))
  useEscapeClose(cacheOpen, () => setCacheOpen(false))
  useEscapeClose(tagsModalOpen, () => setTagsModalOpen(false))

  // The one stats cluster's inputs. Read-only projections of the store — no
  // state is written here; every action keeps its original handler.
  const points = useGame((s) => s.points)
  const shards = useGame((s) => s.shards)
  const heatStreak = useGame((s) => s.heatStreak)
  const lastClickAt = useGame((s) => s.lastClickAt)
  const defeated = useGame((s) => s.defeated)
  const foeClicks = useGame((s) => s.foeClicks)
  const caps = useGame((s) => s.caps)
  const popCap = useGame((s) => s.popCap)
  const current = useGame((s) => s.current)
  const userExcludes = useGame((s) => s.userExcludes)
  const banTag = useGame((s) => s.banTag)
  const advanceFeed = useGame((s) => s.advanceFeed)
  const purgePost = useGame((s) => s.purgePost)

  // The ban picker is the SAME rule GoonPanel used: durable `banTag` (the
  // store writes blocklist.json), a multi-select of THIS image's tags, and a
  // separate explicit Purge. No new ban logic lives in the shell.
  const [banPickerOpen, setBanPickerOpen] = useState(false)
  const [banPick, setBanPick] = useState<string[]>([])
  // Frozen at open time: a successful ban may swap the foe, but the picker the
  // player is looking at keeps its tags (and a failed selection stays visible).
  const [banTags, setBanTags] = useState<string[]>([])
  // The picker is portaled to document.body so it sits ABOVE the gallery and
  // browser modals. Anchor it to the toolbar button at open time.
  const banButtonRef = useRef<HTMLButtonElement>(null)
  const banPickerRef = useRef<HTMLDivElement>(null)
  // A ban round is in flight: a store-driven feed change must not close the
  // picker out from under a failed write the player still has to retry.
  const banApplyingRef = useRef(false)
  const [banAnchor, setBanAnchor] = useState({ top: 0, left: 0 })
  const closeBanPicker = useCallback(() => {
    setBanPickerOpen(false)
    setBanPick([])
  }, [])
  const toggleBanPicker = () => {
    if (!banPickerOpen) {
      setBanTags(current?.tags ?? [])
      const r = banButtonRef.current?.getBoundingClientRect()
      setBanAnchor({
        top: (r?.bottom ?? 0) + 4,
        left: Math.max(8, (r?.right ?? 264) - 256),
      })
    }
    setBanPickerOpen((v) => !v)
    setBanPick([])
  }
  const toggleBanPick = (tag: string) =>
    setBanPick((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  const applyBanCurrent = async () => {
    const before = current?.id
    banApplyingRef.current = true
    const failed: string[] = []
    try {
      for (const t of banPick) {
        const ok = await banTag(t)
        if (!ok) failed.push(t)
      }
    } finally {
      banApplyingRef.current = false
    }
    // A failed durable write is NOT dismissed: keep the picker and the failed
    // tags selected so the player can retry. Advance only on a clean round.
    if (failed.length > 0) {
      setBanPick(failed)
      return
    }
    setBanPick([])
    setBanPickerOpen(false)
    if (useGame.getState().current?.id === before) advanceFeed()
  }
  // ONE Escape owner shared with the app's other ad-hoc overlays: top-only,
  // restores focus to the toolbar trigger. A pointerdown outside the picker
  // (excluding its trigger) dismisses it the same way.
  useGlobalOverlayEscape(banPickerOpen, closeBanPicker)
  useEffect(() => {
    if (!banPickerOpen) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (banPickerRef.current?.contains(target) || banButtonRef.current?.contains(target)) return
      closeBanPicker()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [banPickerOpen, closeBanPicker])
  useEffect(() => {
    if (banApplyingRef.current) return
    setBanPick([])
    setBanPickerOpen(false)
  }, [current?.id])

  const heat = heatMultiplier(heatStreak)
  const heatLive = heat > 1 && Date.now() - lastClickAt <= HEAT_WINDOW_MS

  // Darkroom mint state (docs/CLICKER-REPLAN.md §3): the tray of minted
  // tickets and the honest dry-KO streak. Session-scoped; nothing is silently
  // deleted — a ticket leaves only on a real Accept.
  const [tickets, setTickets] = useState<MintTicket[]>([])
  const [dryKos, setDryKos] = useState(0)
  // Tickets whose Accept forge is running right now. A ref guards synchronously
  // (two clicks in one tick both read stale state otherwise); the state copy
  // only drives the disabled row in the tray.
  const forgingRef = useRef<Set<string>>(new Set())
  const [forgingIds, setForgingIds] = useState<string[]>([])
  // The ticket handed to Edit, plus the close hook App registered for the
  // CreateCardModal. A cancel releases the busy flag without removing the
  // ticket; only an identified creation consumes the ticket.
  const editedTicketRef = useRef<{ id: string; source?: string } | null>(null)
  const unregisterForgeRef = useRef<(() => void) | null>(null)
  const handleMint = useCallback((ticket: MintTicket) => setTickets((prev) => [...prev, ticket]), [])
  const handleKo = useCallback((minted: boolean) => setDryKos((d) => nextDryKos(d, minted)), [])
  // A live ticket owns the whole picture: the sidebar stays expanded (and the
  // collapse control is disabled) so the QTE can only sit in the right chrome,
  // never over the bottom-right of the press layer.
  useEffect(() => {
    if (tickets.length > 0) setSidebarCollapsed(false)
  }, [tickets.length])

  // The shell's AgeGateModal is the single 18+ gate (plan 5.5): mirror it
  // into the clicker store so the feed and the click game unlock together.
  useEffect(() => {
    if (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem('goonMatch_age_verified') === 'true' &&
      !useGame.getState().ageVerified
    ) {
      useGame.getState().verifyAge()
    }
  }, [])

  // Store toasts (KOs, purchases, unlocks) surface through the shell's toast
  // system — the legacy floating overlay + header bell are gone (plan 5.4).
  // Forwarded batches are cleared so the store queue never grows.
  useEffect(() => {
    if (toasts.length === 0) return
    for (const t of toasts) toast(t.msg, 'info')
    useGame.getState().clearToasts()
  }, [toasts, toast])

  // First feed pull once the age gate is passed. The clicker opens straight
  // into the game: tags are added in the Tags tab, and fetchFeed falls back to
  // the honest offline card until the player owns one.
  useEffect(() => {
    if (ageVerified) void useGame.getState().fetchFeed()
  }, [ageVerified])

  /** The gallery row a ticket was minted from — the drained foe's real tags. */
  const rowFor = useCallback(
    (ticket: MintTicket) => gallery.find((g) => g.url === ticket.source),
    [gallery],
  )

  /**
   * Accept is FREE and one click: cache the source bytes, forge them locally,
   * then mint the card with the `clicker` tag so the clicker! badge appears.
   * Resolves true only on a real card; every failure is reported honestly.
   */
  const acceptTicket = useCallback(
    async (ticket: MintTicket): Promise<boolean> => {
      if (!ticket.source) {
        toast('This minted card has no source image to forge.', 'error')
        return false
      }
      const row = rowFor(ticket)
      if (!row) {
        toast('The source keepsake is no longer in your gallery — cannot forge this card.', 'error')
        return false
      }
      const identity = getCurrentIdentity()
      if (!identity) {
        toast('Sign in to forge a card — nothing was created.', 'error')
        return false
      }
      const name = row.tags.find(Boolean)?.replace(/_/g, ' ') ?? 'Clicker find'
      const tags = [...new Set([...row.tags, CLICKER_CARD_TAG])]
      try {
        const file = await mediaUrlToCachedFile(ticket.source)
        // Dynamic import keeps the heavy forge graph out of the shell's boot.
        const { forgeMediaLocally } = await import('../../services/mediaForge')
        const forged = await forgeMediaLocally(file, identity, { caption: name, isPublic: false })
        if (!forged?.id) {
          toast('Could not forge the card bytes — nothing was created.', 'error')
          return false
        }
        const card = await createCardFromMedia(identity, forged.id, name, { tags })
        if (!card) {
          toast('The node refused the card — nothing was created.', 'error')
          return false
        }
        return true
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'the source refused the transfer'
        toast(`Could not mint this card — ${reason}.`, 'error')
        return false
      }
    },
    [rowFor, toast],
  )

  const handleAccept = useCallback(
    (ticket: MintTicket) => {
      // Ignore a second click while this ticket's forge is in flight: one press
      // forges one card, never two.
      if (forgingRef.current.has(ticket.id)) return
      forgingRef.current.add(ticket.id)
      setForgingIds([...forgingRef.current])
      void acceptTicket(ticket).then((ok) => {
        forgingRef.current.delete(ticket.id)
        setForgingIds([...forgingRef.current])
        if (!ok) return
        setTickets((prev) => prev.filter((t) => t.id !== ticket.id))
        toast(`Minted ${ticket.rarity} card.`, 'success')
      })
    },
    [acceptTicket, toast],
  )

  /**
   * Decline is the free way out: drop only this ticket. No service call, no
   * cost, no forge and no error toast — a declined drop is not a failure.
   */
  const handleDecline = useCallback((ticket: MintTicket) => {
    setTickets((prev) => prev.filter((t) => t.id !== ticket.id))
  }, [])

  /** A timed-out ticket is discarded for free; say so instead of faking a mint. */
  const handleExpire = useCallback((_ticket: MintTicket) => {
    toast('Card lost — no card created.', 'warning')
  }, [toast])

  /** Release the busy flag WITHOUT consuming the ticket — the cancel path. */
  const releaseEdit = useCallback(() => {
    const edited = editedTicketRef.current
    editedTicketRef.current = null
    unregisterForgeRef.current?.()
    unregisterForgeRef.current = null
    if (!edited) return
    forgingRef.current.delete(edited.id)
    setForgingIds([...forgingRef.current])
  }, [])

  // Edit clears its ticket only when the app confirms THAT card was created.
  // `orbit-cards-refresh` is global: a bare/foreign event must be ignored, so
  // App dispatches it with the ticket id (or media object id) it created from.
  useEffect(() => {
    const onCardsRefresh = (e: Event) => {
      const edited = editedTicketRef.current
      if (!edited) return
      const detail = (e as CustomEvent<{ ticketId?: string; cardId?: string; mediaObjectId?: string }>).detail
      if (!detail) return
      const matches =
        detail.ticketId === edited.id ||
        (!!edited.source && detail.mediaObjectId === edited.source)
      if (!matches) return
      releaseEdit()
      setTickets((prev) => prev.filter((t) => t.id !== edited.id))
      toast('Minted card.', 'success')
    }
    window.addEventListener('orbit-cards-refresh', onCardsRefresh)
    return () => window.removeEventListener('orbit-cards-refresh', onCardsRefresh)
  }, [toast, releaseEdit])

  // If the workspace unmounts mid-edit, never leave a ticket permanently busy.
  useEffect(() => {
    return () => {
      if (editedTicketRef.current) {
        forgingRef.current.delete(editedTicketRef.current.id)
        editedTicketRef.current = null
      }
      unregisterForgeRef.current?.()
      unregisterForgeRef.current = null
    }
  }, [])

  const handleEdit = useCallback(
    (ticket: MintTicket) => {
      // A forge already owns this ticket (Accept, or a previous Edit): never
      // overwrite its creator ref or let a second forge mint the same card.
      if (forgingRef.current.has(ticket.id)) return
      if (!onCreateCard) {
        toast('This build cannot edit a minted card here — nothing was opened.', 'error')
        return
      }
      if (!ticket.source) {
        toast('This minted card has no source image to edit.', 'error')
        return
      }
      const row = rowFor(ticket)
      if (!row) {
        toast('The source keepsake is no longer in your gallery — cannot edit this card.', 'error')
        return
      }
      const name = row.tags.find(Boolean)?.replace(/_/g, ' ') ?? 'Clicker find'
      // Mark the ticket busy on the SAME guard Accept uses, so Accept on this row
      // is disabled while the creator is open (Edit → Accept must not double-forge).
      forgingRef.current.add(ticket.id)
      setForgingIds([...forgingRef.current])
      editedTicketRef.current = { id: ticket.id, source: ticket.source }
      // App calls this if the creator closes WITHOUT creating a card: the
      // ticket stays, but Accept/Decline stop being blocked by a dead edit.
      unregisterForgeRef.current?.()
      unregisterForgeRef.current =
        onCloseForge?.(() => {
          if (editedTicketRef.current?.id === ticket.id) releaseEdit()
        }) ?? null
      onCreateCard({ url: ticket.source, tags: row.tags, name, clicker: true, ticketId: ticket.id })
      // The ticket stays until an identified creation confirms the card exists.
    },
    [rowFor, onCreateCard, onCloseForge, releaseEdit, toast],
  )

  const openGallery = () => {
    playPress(750)
    setGalleryOpen(true)
  }
  const openBrowse = () => {
    playPress(720)
    setBrowserOpen(true)
  }
  const openCache = () => {
    playPress(740)
    setCacheOpen(true)
  }
  const openActions = () => {
    playPress(700)
    setRailOpen(true)
  }

  // The feed head reads the SAME foe data the stage shows — no second fetch,
  // no fabricated rarity. The store's KO projection is the authority.
  const currentRarity = current
    ? imageRarity(rarityBaseForPost(current.id), gallery.length, foeClicks + 1)
    : null

  return (
    <div
      className={classes('clicker bg-surface-canvas p-1.5', CHROME.overlayPanel, sidebarCollapsed && 'sidebar-collapsed')}
      data-testid="clicker-root"
    >
      {/* One inset stage frame inside the floating card — the same bounded
          treatment the Watch theater uses, but with a SOLID fill. */}
      <div className={classes('stage', CLICKER_STAGE_FRAME)} data-testid="stage">
        <GoonPanel
          onMint={handleMint}
          onKo={handleKo}
          dryKos={dryKos}
          motionMuted={motionMuted}
          blurMedia={blurMedia}
        />
      </div>

      <aside className="sidebar" data-testid="sidebar" aria-label="Clicker sidebar">
        {/* 1 — STATS: one compact icon-first row, no repeated labels. */}
        <section className="sidebar-stats stats border-b border-edge pb-1" data-testid="sidebar-stats" aria-label="Clicker stats">
          <div className="grid grid-cols-6 gap-1">
            <Stat testId="stat-pts" icon={<Coin size={13} weight="bold" />} value={formatNum(points)} title="Idle points — earned by clicking" />
            <Stat testId="stat-shards" icon={<Diamond size={13} weight="bold" />} value={formatNum(shards)} title="Corruption shards — each adds 10% click power" />
            <Stat testId="stat-heat" icon={<Lightning size={13} weight="bold" />} value={`x${heat}`} active={heatLive} title={`Heat combo: ${heatStreak} rapid clicks`} />
            <Stat testId="stat-dry" icon={<Sparkle size={13} weight="bold" />} value={formatNum(dryKos)} title="KOs since the last minted card — a fact" />
            <Stat testId="stat-kos" icon={<Sword size={13} weight="bold" />} value={formatNum(defeated)} title="Foes drained this run" />
            <button
              type="button"
              data-testid="sidebar-collapse"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              disabled={tickets.length > 0}
              onClick={() => setSidebarCollapsed(true)}
              className={classes(TOOL_BTN, 'w-full')}
            >
              <SidebarSimple size={14} weight="bold" />
            </button>
          </div>
        </section>

        {/* 2 — NAVIGATION: three equal columns, icon above its label. The
            Actions rail has exactly one trigger — the toolbar icon below. */}
        <nav className="sidebar-nav border-b border-edge pb-1" data-testid="sidebar-nav" aria-label="Clicker navigation">
          <div className="grid grid-cols-3 gap-1">
            <NavButton
              icon={<Images size={16} weight="bold" className={COLOR.accent} />}
              label="Gallery"
              title="Keepsakes Gallery (drained foes)"
              onClick={openGallery}
            />
            <NavButton
              icon={<MagnifyingGlass size={16} weight="bold" className={COLOR.accent} />}
              label="Browse"
              title="Browse images by owned tag"
              onClick={openBrowse}
            />
            <NavButton
              icon={<HardDrive size={16} weight="bold" className={COLOR.accent} />}
              label="Cache"
              title="Picture cache — the pictures you already saw, ready to save"
              onClick={openCache}
            />
          </div>
        </nav>

        {/* 3 — TOOLBAR: six 32px targets in one row, each with a title and a
            44px invisible tap layer. No Fit control: the picture is never
            cropped or expanded on load. */}
        <div className="sidebar-toolbar border-b border-edge pb-1" data-testid="sidebar-toolbar" role="group" aria-label="Clicker controls">
          <div className="grid grid-cols-[repeat(6,32px)] gap-1">
            <button
              type="button"
              data-testid="clicker-mute"
              data-hit="44"
              aria-label={motionMuted ? 'Unmute' : 'Mute'}
              aria-pressed={!motionMuted}
              title={motionMuted ? 'Sound off — click to unmute' : 'Sound on — click to mute'}
              onClick={() => setMotionMuted((m) => !m)}
              className={TOOL_BTN}
            >
              {motionMuted ? <SpeakerSlash size={14} weight="bold" /> : <SpeakerHigh size={14} weight="bold" />}
            </button>
            <button
              type="button"
              data-testid="clicker-blur"
              data-hit="44"
              aria-label={blurMedia ? 'Unblur image' : 'Blur image'}
              aria-pressed={blurMedia}
              title={blurMedia ? 'Image unblurred — click to veil it' : 'Veil the image until you hover'}
              onClick={() => setBlurMedia((b) => !b)}
              className={TOOL_BTN}
            >
              {blurMedia ? <EyeSlash size={14} weight="bold" /> : <Eye size={14} weight="bold" />}
            </button>
            <span className="relative flex items-center">
              <button
                ref={banButtonRef}
                type="button"
                data-testid="clicker-ban"
                data-hit="44"
                aria-label="Ban tags from this image"
                aria-expanded={banPickerOpen}
                title="Choose which tags of this image to ban"
                disabled={!current}
                onClick={toggleBanPicker}
                className={TOOL_BTN}
              >
                <Prohibit size={14} weight="bold" />
              </button>
            </span>
            <button
              type="button"
              data-testid="clicker-fullscreen"
              data-hit="44"
              aria-label={idleFullscreen ? 'Exit fullscreen' : 'Play fullscreen'}
              aria-pressed={idleFullscreen}
              title={idleFullscreen ? 'Exit fullscreen' : 'Play fullscreen'}
              disabled={!onToggleFullscreen}
              onClick={() => onToggleFullscreen?.()}
              className={TOOL_BTN}
            >
              {idleFullscreen ? <ArrowsIn size={14} weight="bold" /> : <ArrowsOut size={14} weight="bold" />}
            </button>
            <button
              type="button"
              data-testid="clicker-sources"
              data-hit="44"
              aria-label="Custom image sources"
              title="Custom image sources: add your own URLs or folders"
              disabled={!onOpenSources}
              onClick={() => { playPress(700); onOpenSources?.() }}
              className={TOOL_BTN}
            >
              <FolderOpen size={14} weight="bold" />
            </button>
            <button
              type="button"
              data-testid="open-game-actions"
              data-hit="44"
              aria-label="Open game actions"
              aria-expanded={railOpen}
              title="Open game actions — layout, stats and settings"
              onClick={() => { playPress(700); openActions() }}
              className={TOOL_BTN}
            >
              <SidebarSimple size={14} weight="bold" />
            </button>
          </div>
        </div>

        {/* 4 — SKILLS: the two permanent caps, one instance, keys 1/2. */}
        <section className="sidebar-skills border-b border-edge pb-1" data-testid="sidebar-skills" aria-label="Buy caps">
          <div className="grid grid-cols-2 gap-1" data-testid="cap-row">
            {ALL_CAP_IDS.map((id, idx) => {
              const def = CAPS[id]
              const owned = capStacks(caps, id, Date.now()).count
              const cost = capPrice(id, owned)
              const next = capStackMultiplier(id, owned + 1)
              const afford = points >= cost
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={`Buy ${def.name} — x${next} click after this pop`}
                  title={`${def.name} — x${next} click after this pop, permanent. Costs ${formatNum(cost)} pts. Shortcut ${idx + 1}`}
                  disabled={!afford}
                  onClick={() => { playPress(800); popCap(id) }}
                  className={classes(
                    MONO,
                    'relative flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-1 text-2xs font-bold transition-colors',
                    COLOR.edge,
                    afford ? COLOR.interactive : COLOR.canvasSurface,
                    afford ? COLOR.fg : COLOR.muted,
                    COLOR.hoverFg,
                    'cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
                    TOOL_HIT,
                  )}
                >
                  <span className={COLOR.faint}>{idx + 1}</span>
                  <span className="truncate">{def.name}</span>
                  <span className={afford ? 'text-warning-fg' : COLOR.faint}>{formatNum(cost)}</span>
                </button>
              )
            })}
          </div>
        </section>

        {/* 5 — FEED: the ONLY scroll area. Foe tags and the ONE tag panel;
             minted cards are a one-shot popup, never a sidebar rack. */}
        <div className="feed styled-scrollbar overflow-y-auto border-b border-edge" data-testid="feed" aria-label="Feed and tags">
          <header className="flex items-center justify-between gap-1 border-b border-edge pb-1">
            <div className="flex min-w-0 items-center gap-1 overflow-hidden">
              {current?.tags.slice(0, 4).map((tag) => (
                <span
                  key={tag}
                  className={classes(MONO, TYPE.caption, COLOR.muted, 'truncate rounded-md border px-1', COLOR.edge)}
                >
                  {tag}
                </span>
              ))}
              {!current && <span className={classes(MONO, TYPE.caption, COLOR.muted)}>No foe</span>}
            </div>
            {currentRarity && (
              <span
                data-testid="feed-rarity"
                className={classes(MONO, TYPE.caption, WEIGHT.bold, 'uppercase shrink-0', RARITY[currentRarity.toLowerCase() as keyof typeof RARITY] ?? COLOR.muted)}
              >
                {currentRarity}
              </span>
            )}
          </header>
          <TagsMini onAdd={() => setTagsModalOpen(true)} />
        </div>

        {/* 6 — FOOTER: a short MONO counter, nothing else. */}
        <footer className="sidebar-footer" data-testid="sidebar-footer">
          <span className={classes(MONO, TYPE.caption, COLOR.body)}>
            Minted <span className={WEIGHT.bold}>{tickets.length}</span>
          </span>
        </footer>
    </aside>

      {/* The one-shot mint popup: fixed, non-blocking, driven by the ticket
          queue. It is NOT in the sidebar and never covers the stage. */}
      <CardQte
        tickets={tickets}
        onAccept={handleAccept}
        onEdit={handleEdit}
        onDecline={handleDecline}
        onExpire={handleExpire}
        pendingIds={forgingIds}
      />

      {/* Ban picker portaled to body at the highest layer — it sits above the
          gallery/browser modals, which live at --z-modal. */}
      {banPickerOpen && current && createPortal(
        <div
          ref={banPickerRef}
          data-testid="ban-picker"
          role="dialog"
          aria-label="Ban tags from this image"
          className={classes(
            'fixed w-64 rounded-lg border border-edge bg-surface-canvas p-2.5 shadow-panel',
            'z-[var(--z-ban,var(--z-system))]',
          )}
          style={{ top: banAnchor.top, left: banAnchor.left }}
        >
          <div className={`${TYPE.sub} ${WEIGHT.bold} mb-1.5 ${COLOR.fg}`}>Ban tags from this image</div>
          <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto styled-scrollbar">
            {banTags.map((tag) => {
              const already = userExcludes.includes(tag)
              const on = banPick.includes(tag)
              return (
                <button
                  key={tag}
                  type="button"
                  disabled={already}
                  onClick={() => toggleBanPick(tag)}
                  aria-pressed={on}
                  title={already ? `${tag} is already excluded` : `Ban ${tag}`}
                  className={`${MONO} cursor-pointer rounded-md border px-1.5 py-0.5 text-2xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'border-danger bg-surface-interactive text-danger-fg' : `border-edge bg-surface-canvas ${COLOR.body} ${COLOR.hoverFg}`}`}
                >
                  {tag}
                </button>
              )
            })}
            {banTags.length === 0 && (
              <span className={`${MONO} ${TYPE.caption} ${COLOR.muted}`}>No tags</span>
            )}
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void applyBanCurrent()}
              disabled={banPick.length === 0}
              className={`${MONO} flex-1 cursor-pointer rounded-md border border-danger bg-surface-interactive px-2 py-1 text-2xs font-bold text-danger-fg transition-colors disabled:opacity-40`}
            >
              Ban {banPick.length || ''} selected
            </button>
            <button
              type="button"
              onClick={() => { purgePost(current); setBanPickerOpen(false); setBanPick([]) }}
              title="Purge the image and auto-learn its rarest tags"
              className={`${MONO} cursor-pointer rounded-md border border-edge bg-surface-canvas px-2 py-1 text-2xs font-bold ${COLOR.body} ${COLOR.hoverFg} transition-colors`}
            >
              Purge
            </button>
          </div>
        </div>,
        document.body,
      )}

      {/* The compact sidebar line's single destination: the FULL tag panel.
          Market/custom live here only — never duplicated in the sidebar. */}
      {tagsModalOpen && (
        <div
          className={classes(RECIPE.modalOverlay, 'items-center justify-center')}
          role="dialog"
          aria-modal="true"
          aria-label="Tags"
          data-testid="tags-modal"
          onClick={() => setTagsModalOpen(false)}
        >
          <div
            className={classes('relative flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden', COLOR.panel, PADDING[5])}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-edge pb-2">
              <h3 className={classes(TYPE.sub, WEIGHT.bold, COLOR.fg)}>Tags</h3>
              <button type="button" onClick={() => setTagsModalOpen(false)} className={MODAL_CLOSE} aria-label="Close tags">
                <X size={14} weight="bold" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pt-3 styled-scrollbar">
              <TagsTab />
            </div>
          </div>
        </div>
      )}

      {/* Re-entry after the column collapses — the same one UI-only boolean. */}
      {sidebarCollapsed && (
        <button
          type="button"
          data-testid="sidebar-expand"
          aria-label="Expand sidebar"
          title="Expand sidebar"
          onClick={() => setSidebarCollapsed(false)}
          className={classes(TOOL_BTN, 'absolute right-1 top-1 z-20')}
        >
          <SidebarSimple size={14} weight="bold" />
        </button>
      )}

      {/* The only right-side slide-out: game actions (layout/stats/settings). */}
      <IdleRail open={railOpen} onClose={() => setRailOpen(false)} />

      {/* Three browse surfaces, ONE fixed-size balloon shell. */}
      {galleryOpen && (
        <BrowseBalloon
          label="Keepsakes Gallery"
          title="Drained Foes Gallery"
          icon={<Images size={16} weight="bold" />}
          closeLabel="Close gallery"
          onClose={() => setGalleryOpen(false)}
          testId="gallery-modal"
        >
          <IdleGalleryView
            onRepostImage={onRepostImage}
            onAddToStory={onAddToStory}
            onCreateCard={onCreateCard}
            onSetWallpaper={onSetWallpaper}
          />
        </BrowseBalloon>
      )}

      {browserOpen && (
        <BrowseBalloon
          label="Browse by tag"
          title="Tag Browser"
          icon={<MagnifyingGlass size={16} weight="bold" />}
          closeLabel="Close tag browser"
          onClose={() => setBrowserOpen(false)}
          testId="browser-modal"
        >
          <TagBrowser />
        </BrowseBalloon>
      )}

      {cacheOpen && (
        <BrowseBalloon
          label="Picture cache"
          title="Picture Cache"
          icon={<HardDrive size={16} weight="bold" />}
          closeLabel="Close picture cache"
          onClose={() => setCacheOpen(false)}
          testId="cache-modal"
        >
          <ClickerCacheView toast={toast} />
        </BrowseBalloon>
      )}
    </div>
  )
}
