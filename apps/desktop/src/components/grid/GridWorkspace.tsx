import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowsIn,
  ArrowsOut,
  BookmarkSimple,
  Camera,
  CaretLeft,
  CaretRight,
  Eye,
  EyeSlash,
  FolderOpen,
  HardDrive,
  Images,
  MagnifyingGlass,
  Plus,
  Prohibit,
  SidebarSimple,
  SpeakerHigh,
  SpeakerSlash,
  X,
} from '@phosphor-icons/react'
import GoonPanel from '../../ui/GoonPanel'
import { NESTED_VIEWER_SELECTOR } from '../../ui/MediaViewerModal'
import CardQte from './CardQte'
import { useToast } from '../Toast'
import { useGame } from '../../game/store'
import { tagCost } from '../../game/tags'
import { nextDryKos, type MintTicket } from '../../game/mint'
import { CLICKER_CARD_TAG, createCardFromMedia } from '../../utils/cardCollection'
import { mediaUrlToCachedFile } from '../../utils/cacheMedia'
import { getCurrentIdentity } from '../../hooks/useIdentity'
import { useGlobalOverlayEscape } from '../../hooks/useGlobalOverlayEscape'
import IdleGalleryView from './IdleGalleryView'
import TagBrowser from './TagBrowser'
import { ClickerCacheView } from './ClickerCacheView'
import IdleRail from './IdleRail'
import { TagsMini } from '../../ui/ShopPanel'
import { ClickerStats } from '../../ui/StatsPanel'
import { playPress } from '../../utils/sounds'
import {
  CHROME,
  COLOR,
  MONO,
  MOTION,
  RECIPE,
  TRACKING,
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

/** The one quiet label recipe: a section or cluster name, never helper copy. */
const SECTION_LABEL = classes(MONO, TYPE.caption, WEIGHT.semibold, COLOR.muted, TRACKING.wide, 'uppercase')

/** ONE section shell reused by the sidebar's STATS and FEED blocks. */
function SidebarSection({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <section className="flex flex-col gap-2" data-testid={testId} aria-label={label}>
      <h3 className={SECTION_LABEL}>{label}</h3>
      {children}
    </section>
  )
}

/** ONE labelled cluster shell reused by the toolbar's VIEW and RULES groups. */
function ToolbarCluster({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1" role="group" aria-label={`${label} controls`}>
      <span className={SECTION_LABEL}>{label}</span>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  )
}

/** Invisible 44px tap layer over a 36px visual toolbar control. */
const TOOL_HIT = 'after:absolute after:-inset-[4px] after:content-[""]'

/** A 36px toolbar target — the VIEW / RULES clusters share this one recipe. */
const TOOL_BTN = classes(
  'relative inline-flex size-9 shrink-0 items-center justify-center rounded-md border',
  COLOR.edgeStrong,
  COLOR.surfaceRaised,
  COLOR.fg,
  COLOR.hoverFg,
  COLOR.hoverEdgeStrong,
  MOTION.transition.micro,
  COLOR.focusRing,
  'focus-visible:outline-none focus-visible:ring-2 cursor-pointer',
  'disabled:cursor-not-allowed disabled:opacity-40',
  TOOL_HIT,
)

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
      <span className={classes(TYPE.body, WEIGHT.medium, 'truncate')}>{label}</span>
    </button>
  )
}

/**
 * "Babecock · Idle" workspace: one flat grid — the picture and its one slim HUD
 * on the left, a 288px chrome column on the right. The column reads as three
 * labelled STATS and FEED blocks under a nav row and two icon
 * clusters; the space below FEED is left empty on purpose. The stage HUD keeps
 * only the cap buys, and rarity lives on the picture, never in the column.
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
  // Inline tag add lives in the FEED section — no modal, no waiting on a load.
  const [customTag, setCustomTag] = useState('')
  const [tagNote, setTagNote] = useState<string | null>(null)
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

  // Read-only projection the ban picker needs. Every readout is owned by the
  // sidebar's STATS section; the rarity chip lives on the picture itself.
  const current = useGame((s) => s.current)
  const ownedTags = useGame((s) => s.tags)
  const toggleTag = useGame((s) => s.toggleTag)
  const buyTag = useGame((s) => s.buyTag)
  const addCustomTag = useGame((s) => s.addCustomTag)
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
    // Fresh read, not the render-time slice: Capture adds the gallery row in
    // the same tick it opens the forge, and a stale closure would miss it.
    (ticket: MintTicket) => useGame.getState().gallery.find((g) => g.url === ticket.source),
    [],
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

  // Stage Capture/Keep: the player chooses what enters the vault. Both are
  // free: Keep saves bytes only; Capture also opens the card forge (name +
  // description there) to mint a card from the foe on stage, any time.
  const keptCurrent = !!current && gallery.some((g) => g.url === current.url)
  const keepCurrent = useCallback(() => {
    const post = useGame.getState().current
    if (!post) return
    playPress(750)
    if (useGame.getState().addGalleryImage(post.url, post.tags)) toast('Kept in gallery.', 'success')
  }, [toast])
  const captureCurrent = useCallback(() => {
    const post = useGame.getState().current
    if (!post) return
    playPress(760)
    useGame.getState().addGalleryImage(post.url, post.tags)
    const row = useGame.getState().gallery.find((g) => g.url === post.url)
    // Straight into the forge — never through the QTE queue, or the 5s mint
    // modal and the creator would stack on the same capture.
    handleEdit({
      id: `capture:${post.id}:${Date.now()}`,
      rarity: row?.rarity ?? 'Common',
      source: post.url,
    })
  }, [handleEdit])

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
        {/* Deliberate save, bottom-right of the picture: Keep is free and
            vault-only; Capture forges a named card for CAPTURE_SHARD_COST
            shards (charged on creation). Siblings of GoonPanel, so a press
            here never scores on the foe behind them. */}
        {current && (
          <div data-testid="clicker-capture-row" className="absolute right-2 bottom-2 z-40 flex gap-1">
            <button
              type="button"
              data-testid="clicker-keep"
              aria-label={keptCurrent ? 'Already kept in gallery' : 'Keep this picture in your gallery'}
              title={keptCurrent ? 'Already in your gallery' : 'Keep in gallery — free, no card'}
              disabled={keptCurrent}
              onClick={keepCurrent}
              className="relative flex items-center gap-1.5 rounded-md border border-edge bg-surface-raised/90 px-2.5 py-1.5 text-xs font-bold text-retro-fg cursor-pointer disabled:cursor-default disabled:opacity-50 after:absolute after:-inset-[10px] after:content-['']"
            >
              <BookmarkSimple size={14} weight="bold" />
              {keptCurrent ? 'Kept' : 'Keep'}
            </button>
            <button
              type="button"
              data-testid="clicker-capture"
              aria-label="Capture this picture as a card — free"
              title="Capture as a card — free. Name and describe it in the forge."
              onClick={captureCurrent}
              className="relative flex items-center gap-1.5 rounded-md border border-edge bg-surface-raised/90 px-2.5 py-1.5 text-xs font-bold text-retro-fg cursor-pointer after:absolute after:-inset-[10px] after:content-['']"
            >
              <Camera size={14} weight="bold" />
              Capture
            </button>
          </div>
        )}
      </div>

      <aside className="sidebar" data-testid="sidebar" aria-label="Clicker sidebar">
        {/* 0 — STATS: the ONE owner of every stage readout. Full numbers,
            big Phosphor icons, a ~300ms tween and an accent pop on change. */}
        <ClickerStats tickets={tickets.length} />

        {/* 1 — NAVIGATION: three equal columns, icon above its label. The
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

        {/* 2 — TOOLBAR: the same six controls, now two labelled clusters.
            VIEW owns what the player sees; RULES owns what the feed allows.
            Every target keeps its title, icon and 44px invisible tap layer. */}
        <div className="sidebar-toolbar flex gap-3 border-b border-edge pb-2" data-testid="sidebar-toolbar" role="group" aria-label="Clicker controls">
          <ToolbarCluster label="VIEW">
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
          </ToolbarCluster>
          <ToolbarCluster label="RULES">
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
          </ToolbarCluster>
        </div>

        {/* 3 — FEED: the foe's full tags, the pool toggles, the active count
            and Add Tag — together again in ONE owner. Rarity is ON the art. */}
        <SidebarSection label="FEED" testId="feed">
          <div
            className="tag-scroll flex items-center gap-1 overflow-x-auto pb-1"
            role="group"
            tabIndex={0}
            aria-label="Foe tags — scroll for more"
          >
            {current?.tags.map((tag, i) => (
              <span
                // Booru tags can repeat on one post; the index keeps keys unique.
                key={`${tag}-${i}`}
                className={classes(MONO, TYPE.body, COLOR.fg, 'shrink-0 whitespace-nowrap rounded-md border px-1.5 py-1', COLOR.edgeStrong, COLOR.surfaceRaised)}
              >
                {tag}
              </span>
            ))}
            {!current && <span className={classes(MONO, TYPE.body, COLOR.muted)}>No foe</span>}
          </div>
          {/* Owned tags stay pinned here: clicking pauses/resumes the tag
              instead of removing it from the panel. */}
          <div className="tag-scroll flex items-center gap-1 overflow-x-auto pb-1" role="group" aria-label="Active tags">
            {ownedTags.filter((t) => t.level > 0).length === 0 ? (
              <span className={classes(MONO, TYPE.body, COLOR.muted)}>No tags</span>
            ) : (
              ownedTags.filter((t) => t.level > 0).map((tag) => {
                const active = tag.selected !== false
                return (
                  <button
                    key={tag.name}
                    type="button"
                    onClick={() => toggleTag(tag.name)}
                    title={active ? `${tag.name} active — click to pause` : `${tag.name} paused — click to resume`}
                    aria-label={`${tag.name} ${active ? 'active' : 'paused'}, click to ${active ? 'pause' : 'resume'}`}
                    aria-pressed={active}
                    className={`relative shrink-0 whitespace-nowrap rounded-full border px-2 py-1 text-2xs font-mono font-bold cursor-pointer transition-colors after:absolute after:-inset-y-2 after:inset-x-0 after:content-[''] ${
                      active
                        ? 'border-retro-accent bg-retro-accent/20 text-retro-fg'
                        : 'border-dashed border-edge-strong bg-surface-canvas text-retro-muted hover:text-retro-fg'
                    }`}
                  >
                    {tag.name}{tag.level > 1 ? ` ·${tag.level}` : ''}
                  </button>
                )
              })
            )}
          </div>
          <TagsMini />
          {/* Add a tag right here: joins immediately, never waits on a load
              or a probe (the probe only warns afterwards, in the store). */}
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              const q = customTag.trim()
              if (!q) return
              setTagNote(null)
              void addCustomTag(q).then((r) => {
                setTagNote(r.message)
                if (r.added) setCustomTag('')
              })
            }}
          >
            <input
              aria-label="Custom tag"
              placeholder="Tag name"
              value={customTag}
              onChange={(e) => setCustomTag(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-edge bg-surface-canvas px-2.5 py-2 font-mono text-xs text-retro-fg outline-none transition-colors placeholder:text-retro-muted focus:border-retro-accent"
            />
            <button
              type="submit"
              aria-label="Add tag"
              title="Add tag"
              disabled={!customTag.trim()}
              className="relative flex min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-retro-accent bg-retro-accent/20 px-2.5 text-xs font-bold text-retro-fg disabled:cursor-not-allowed disabled:opacity-40 after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']"
            >
              <Plus size={14} weight="bold" />
              Add
            </button>
          </form>
          {tagNote && <div className="text-xs text-retro-muted">{tagNote}</div>}
          {ownedTags.filter((t) => t.level <= 0).length > 0 && (
            <details data-testid="tag-market-discoveries">
              <summary className={`${MONO} cursor-pointer text-2xs font-bold uppercase tracking-wider text-retro-muted`}>
                Market ({ownedTags.filter((t) => t.level <= 0).length})
              </summary>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {ownedTags.filter((t) => t.level <= 0).map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => buyTag(t.name)}
                    title={`${t.name} · buy for ${tagCost(t.base, t.level)} pts`}
                    className="relative shrink-0 cursor-pointer rounded-full border border-dashed border-edge-strong bg-surface-canvas px-2 py-1 font-mono text-xs text-retro-muted transition-colors hover:border-retro-accent hover:text-retro-fg after:absolute after:-inset-y-2 after:inset-x-0 after:content-['']"
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </details>
          )}
        </SidebarSection>
      </aside>

      {/* Fixed chevron tabs at the column's top-right: collapse, and the slim
          edge tab that brings it back. Same UI-only boolean, CSS owns motion. */}
      {!sidebarCollapsed ? (
        <button
          type="button"
          data-testid="sidebar-collapse"
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          onClick={() => setSidebarCollapsed(true)}
          className="sidebar-tab"
        >
          <CaretRight size={18} weight="bold" />
        </button>
      ) : (
        <button
          type="button"
          data-testid="sidebar-expand"
          aria-label="Expand sidebar"
          title="Expand sidebar"
          onClick={() => setSidebarCollapsed(false)}
          className="sidebar-tab"
        >
          <CaretLeft size={18} weight="bold" />
        </button>
      )}

      {/* The one-shot mint is a centered modal: it owns the screen for its
          5s window, then closes. It is NOT a sidebar row. */}
      <CardQte
        tickets={forgingIds.length > 0 ? [] : tickets}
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
            {banTags.map((tag, i) => {
              const already = userExcludes.includes(tag)
              const on = banPick.includes(tag)
              return (
                <button
                  // Tags can repeat on one foe; the index keeps keys unique.
                  key={`${tag}-${i}`}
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
