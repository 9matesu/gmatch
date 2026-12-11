// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react'
import GridWorkspace from './GridWorkspace'
import { useGame } from '../../game/store'

// The stage itself is covered by GoonPanel.test.tsx. Here the stage is a light
// hook that only records the controlled props and exposes the mint callbacks;
// all counters and controls now belong to the pinned sidebar.
vi.mock('../../ui/GoonPanel', () => ({
  default: ({
    onKo,
    dryKos,
    motionMuted,
    blurMedia,
  }: {
    onKo?: (minted: boolean) => void
    dryKos?: number
    motionMuted?: boolean
    blurMedia?: boolean
  }) => {
    const mode = useGame((s) => s.viewMode)
    return (
      <div
        data-testid="stage-card"
        data-mode={mode}
        data-muted={String(!!motionMuted)}
        data-blur={String(!!blurMedia)}
        data-dry={String(dryKos ?? 0)}
      >
        <button type="button" data-testid="mock-ko" onClick={() => onKo?.(false)}>
          ko
        </button>
        {/* The scoring surface: a bottom-right press target. A popup that
            covered the picture would swallow this pointerdown. */}
        <button
          type="button"
          data-testid="stage-press-br"
          aria-label="Stage bottom-right press"
          className="absolute bottom-0 right-0 size-11"
          onPointerDown={() => mocks.stagePress()}
        />
      </div>
    )
  },
}))
vi.mock('../Toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))
// The gallery mounts the real nested viewer, so the Escape layering test drives
// the same DOM marker and key handler the product uses.
vi.mock('./IdleGalleryView', async () => {
  const { useState } = await import('react')
  const MediaViewerModal = (await import('../../ui/MediaViewerModal')).default
  return {
    default: () => {
      const [viewerOpen, setViewerOpen] = useState(false)
      return (
        <div>
          <button type="button" data-testid="open-nested-viewer" onClick={() => setViewerOpen(true)}>
            open viewer
          </button>
          {viewerOpen && (
            <MediaViewerModal onClose={() => setViewerOpen(false)} label="Keepsake viewer">
              <div>viewer body</div>
            </MediaViewerModal>
          )}
        </div>
      )
    },
  }
})
vi.mock('./TagBrowser', () => ({ default: () => <div /> }))
vi.mock('./ClickerCacheView', () => ({ ClickerCacheView: () => <div /> }))
// The mint is now a one-shot popup, not a sidebar rack. The mock records the
// wiring (one ticket, the pending guard, the honest expiry callback) so these
// tests stay about the shell; CardQte.test.tsx owns the popup itself.
vi.mock('./CardQte', async () => {
  // Most tests use the light recording mock; the stage-press proof mounts the
  // REAL popup so its anchor and pointer-events contract are exercised too.
  const actual = await vi.importActual<typeof import('./CardQte')>('./CardQte')
  return {
    default: (props: {
      tickets: { id: string; rarity: string }[]
      onAccept: (t: { id: string; rarity: string }) => void
      onEdit: (t: { id: string; rarity: string }) => void
      onDecline: (t: { id: string; rarity: string }) => void
      pendingIds?: readonly string[] | ReadonlySet<string>
      onExpire?: (t: { id: string; rarity: string }) => void
    }) => {
      if (mocks.useRealQte) {
        return <actual.default {...(props as unknown as ComponentProps<typeof actual.default>)} />
      }
      const { tickets, onAccept, onEdit, onDecline, pendingIds, onExpire } = props
      if (tickets.length === 0) return null
      const t = tickets[0]
      const pending = Array.isArray(pendingIds)
        ? (pendingIds as readonly string[]).includes(t.id)
        : (pendingIds as ReadonlySet<string> | undefined)?.has(t.id)
      return (
        <div data-testid="card-qte" data-on-expire={typeof onExpire === 'function'}>
          <div data-testid="qte-ticket">
            <span>{t.rarity}</span>
            <button
              type="button"
              aria-label={`Accept minted card: ${t.rarity}`}
              disabled={pending}
              onClick={() => onAccept(t)}
            >
              Accept
            </button>
            <button type="button" aria-label={`Edit minted card: ${t.rarity}`} onClick={() => onEdit(t)}>
              Edit
            </button>
            <button
              type="button"
              aria-label={`Decline minted card: ${t.rarity}`}
              disabled={pending}
              onClick={() => onDecline(t)}
            >
              Decline
            </button>
          </div>
          {tickets.length > 1 && <span data-testid="qte-queue">+{tickets.length - 1}</span>}
        </div>
      )
    },
  }
})
vi.mock('../../utils/sounds', () => ({ playPress: vi.fn() }))
// The real QTE path mounts GameCard; keep the shell test about wiring, not art.
vi.mock('../cards/GameCard', () => ({
  GameCard: (p: { frame?: string }) => <div data-testid="shared-game-card" data-frame={p.frame ?? ''} />,
}))
vi.mock('../../services/booru', () => ({
  fetchPosts: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
}))
vi.mock('../../services/imageCache', () => ({
  imageCacheStats: vi.fn(async () => ({ files: 0, bytes: 0 })),
  clearImageCache: vi.fn(async () => {}),
  cachedImageFor: vi.fn(() => undefined),
  resolveImage: vi.fn(async () => undefined),
}))
vi.mock('../../ui/StatsPanel', async () => {
  const actual = await vi.importActual<typeof import('../../ui/StatsPanel')>('../../ui/StatsPanel')
  return {
    default: () => <div data-testid="full-stats-body" />,
    ClickerStats: actual.ClickerStats,
  }
})

const mocks = vi.hoisted(() => ({
  mediaUrlToCachedFile: vi.fn(),
  forgeMediaLocally: vi.fn(),
  createCardFromMedia: vi.fn(),
  getCurrentIdentity: vi.fn(),
  toast: vi.fn(),
  mintSeq: { n: 0 },
  useRealQte: false,
  stagePress: vi.fn(),
}))
vi.mock('../../utils/cacheMedia', () => ({ mediaUrlToCachedFile: mocks.mediaUrlToCachedFile }))
vi.mock('../../services/mediaForge', () => ({ forgeMediaLocally: mocks.forgeMediaLocally }))
vi.mock('../../utils/cardCollection', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../utils/cardCollection')>()
  return { ...mod, createCardFromMedia: mocks.createCardFromMedia }
})
vi.mock('../../hooks/useIdentity', () => ({ getCurrentIdentity: mocks.getCurrentIdentity }))

// The mint mock always names `foe-1.jpg` as its source; gallery rows must carry
// that url for `rowFor(ticket)` to find the drained foe.
const keep = (id: string) =>
  ({ id, url: 'https://cdn.test/foe-1.jpg', tags: ['blonde'], rarityBase: 10, clicks: 0, rarity: 'Gold' }) as never

/** Ticket assertions stay inside the one-shot popup. */
const qte = () => within(screen.getByTestId('card-qte'))
/** The pinned sidebar children: STATS, nav, toolbar, FEED. */
const sections = () => Array.from(screen.getByTestId('sidebar').children) as HTMLElement[]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mintSeq.n = 0
  mocks.useRealQte = false
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })))
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
    clear: () => {},
    removeItem: () => {},
  })
  useGame.setState({
    ageVerified: false,
    toasts: [],
    viewMode: '1x1',
    current: null,
    gallery: [],
    tags: [],
    caps: [],
    capsUsed: [],
    userExcludes: [],
    heatStreak: 0,
    lastClickAt: 0,
    xp: 0,
    points: 0,
    shards: 0,
    defeated: 0,
    foeClicks: 0,
    allowReal: true,
    allowHentai: true,
    achievements: [],
  } as never)
})

describe('GridWorkspace shell and sidebar', () => {
  it('opens and closes the Actions rail from its ONE toolbar trigger', () => {
    render(<GridWorkspace />)
    const trigger = screen.getByTestId('open-game-actions')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('complementary', { name: 'Game actions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull()

    fireEvent.click(trigger)
    expect(screen.getByRole('group', { name: 'Feed layout' })).toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(document.querySelector('[data-side-sheet-backdrop]')!)
    expect(screen.queryByRole('group', { name: 'Feed layout' })).toBeNull()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps 3x3 reachable from the rail while the stage reads the same mode', () => {
    render(<GridWorkspace />)
    fireEvent.click(screen.getByTestId('open-game-actions'))
    fireEvent.click(screen.getByRole('button', { name: '3×3' }))
    expect(useGame.getState().viewMode).toBe('3x3')
    expect(screen.getByTestId('stage-card')).toHaveAttribute('data-mode', '3x3')
  })

  it('is a bounded floating card with an inset stage frame — the Watch treatment', () => {
    render(<GridWorkspace />)
    const root = screen.getByTestId('clicker-root')
    expect(root).toHaveClass('clicker')
    // CHROME.overlayPanel: one hairline, one raised plate, panel radius, shadow.
    expect(root.className).toMatch(/\bborder\b/)
    expect(root.className).toMatch(/\brounded-xl\b/)
    expect(root.className).toMatch(/\bshadow-xl\b/)
    expect(root.className).toMatch(/\bp-1\.5\b/)
    // The equal outer margins still come from clicker.css (unlayered CSS beats
    // layered utilities), so no second margin recipe is added here.
    const stage = screen.getByTestId('stage')
    expect(stage.className).toMatch(/\bborder\b/)
    expect(stage.className).toMatch(/\bshadow-inner\b/)
    expect(root.className).not.toContain('sidebar-collapsed')
    expect(document.body.innerHTML).not.toMatch(/bg-glass-|backdrop-blur/)
  })

  it('is two columns: STATS leads the sidebar, then nav, toolbar and FEED', () => {
    render(<GridWorkspace />)
    const root = screen.getByTestId('clicker-root')
    // The chevron tab is a fixed sibling of the stage + sidebar columns.
    expect(root.children).toHaveLength(3)
    const [stage, sidebar, tab] = Array.from(root.children) as HTMLElement[]
    expect(stage).toBe(screen.getByTestId('stage'))
    expect(stage).toHaveClass('stage')
    expect(stage.querySelector('[data-testid="stage-card"]')).not.toBeNull()
    expect(stage.textContent).not.toMatch(/pts|shards|dry|heat|Gallery|Browse|Cache|Actions/i)
    expect(sidebar).toBe(screen.getByTestId('sidebar'))
    expect(sidebar).toHaveClass('sidebar')
    expect(tab).toBe(screen.getByTestId('sidebar-collapse'))

    const [stats, nav, toolbar, feed] = sections()
    expect(stats).toBe(screen.getByTestId('sidebar-stats'))
    expect(stats.getAttribute('aria-label')).toBe('Clicker stats')
    expect(nav).toBe(screen.getByTestId('sidebar-nav'))
    expect(toolbar).toBe(screen.getByTestId('sidebar-toolbar'))
    expect(feed).toBe(screen.getByTestId('feed'))
    expect(feed.getAttribute('aria-label')).toBe('FEED')
    expect(sections()).toHaveLength(4)
  })

  it('renders foe tags in full in FEED — the rarity label lives on the picture, not here', () => {
    useGame.setState({
      current: { id: 'foe-tags', tags: ['big_abs', 'bodily_fluids', 'breasts', 'brown_hair', 'curvy'] },
    } as never)
    render(<GridWorkspace />)
    const feed = screen.getByTestId('feed')
    const row = feed.children[1] as HTMLElement
    expect(row.className).toContain('tag-scroll')
    expect(row.className).toContain('overflow-x-auto')
    // A keyboard-only player can focus the row and scroll to hidden tags.
    expect(row.getAttribute('role')).toBe('group')
    expect(row.tabIndex).toBe(0)
    for (const tag of ['big_abs', 'bodily_fluids', 'breasts', 'brown_hair', 'curvy']) {
      const chip = within(row).getByText(tag)
      expect(chip.textContent).toBe(tag)
      expect(chip.className).toContain('whitespace-nowrap')
      expect(chip.className).not.toContain('truncate')
    }
    expect(screen.queryByTestId('feed-rarity')).toBeNull()
    expect(feed.textContent).not.toMatch(/common|copper|silver|gold|diamond/i)
  })

  it('gives duplicate tags unique keys in the FEED row and the ban picker', () => {
    // Real booru posts repeat tags (blush / small_breasts twice). key={tag}
    // made React log a collision and remount pills on every render.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      useGame.setState({
        current: { id: 'foe-dup', tags: ['blush', 'small_breasts', 'blush', 'small_breasts'] },
      } as never)
      render(<GridWorkspace />)
      const row = screen.getByTestId('feed').children[1] as HTMLElement
      expect(within(row).getAllByText('blush')).toHaveLength(2)

      fireEvent.click(screen.getByTestId('clicker-ban'))
      const picker = screen.getByTestId('ban-picker')
      expect(within(picker).getAllByRole('button', { name: 'blush' })).toHaveLength(2)
      expect(error.mock.calls.some(([msg]) => String(msg).includes('same key'))).toBe(false)
    } finally {
      error.mockRestore()
    }
  })

  it('owns the readouts once in STATS and keeps cap buys on the stage', () => {
    useGame.setState({ points: 8338, shards: 42 } as never)
    render(<GridWorkspace />)
    const stats = screen.getByTestId('sidebar-stats')
    expect(screen.queryByTestId('sidebar-skills')).toBeNull()
    expect(screen.queryByTestId('cap-row')).toBeNull()
    expect(screen.queryByTestId('footer-counters')).toBeNull()
    expect(within(stats).getByTestId('hud-pts').textContent).toBe('8,338')
    expect(within(stats).getByTestId('hud-shards').textContent).toBe('42')
    expect(screen.queryByText(/Dry|KOs|Minted/)).toBeNull()
  })

  it('renders three equal navigation columns — no duplicate Actions nav', () => {
    render(<GridWorkspace />)
    const nav = screen.getByTestId('sidebar-nav')
    const grid = nav.firstElementChild as HTMLElement
    expect(grid.className).toContain('grid-cols-3')
    const buttons = within(nav).getAllByRole('button')
    expect(buttons).toHaveLength(3)
    for (const name of ['Gallery', 'Browse', 'Cache']) {
      const button = screen.getByRole('button', { name })
      expect(button).toHaveAttribute('title')
      expect(button.textContent).toContain(name)
      expect(button.querySelector('svg')).not.toBeNull()
    }
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull()
    expect(screen.getAllByTestId('open-game-actions')).toHaveLength(1)
  })

  it('renders the six toolbar targets in two labelled clusters with 44px hit layers — no Fit', () => {
    render(<GridWorkspace />)
    const toolbar = screen.getByTestId('sidebar-toolbar')
    const clusters = within(toolbar).getAllByRole('group')
    expect(clusters).toHaveLength(2)
    expect(clusters.map((c) => c.getAttribute('aria-label'))).toEqual(['VIEW controls', 'RULES controls'])
    expect(clusters[0].textContent).toContain('VIEW')
    expect(clusters[1].textContent).toContain('RULES')
    const buttons = within(toolbar).getAllByRole('button')
    expect(buttons).toHaveLength(6)
    for (const id of ['clicker-mute', 'clicker-blur', 'clicker-ban', 'clicker-fullscreen', 'clicker-sources', 'open-game-actions']) {
      const button = screen.getByTestId(id)
      expect(button).toHaveAttribute('title')
      expect(button.className).toContain('size-9')
      expect(button).toHaveAttribute('data-hit', '44')
      expect(button.className).toContain('after:-inset-[4px]')
    }
    expect(screen.queryByTestId('clicker-fit')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Fit full image|Fill frame/)
  })

  it('does not duplicate the stage cap buys in the shell', () => {
    useGame.setState({
      points: 1_000,
      caps: [{ capId: 'blue', expiresAt: Number.POSITIVE_INFINITY }],
    } as never)
    render(<GridWorkspace />)
    expect(screen.queryByTestId('sidebar-skills')).toBeNull()
    expect(screen.queryByTestId('cap-row')).toBeNull()
    expect(screen.queryAllByRole('button', { name: /^Buy / })).toHaveLength(0)
  })

  it('keeps only the tag row scrollable, with pools, count and Add Tag together in FEED', () => {
    render(<GridWorkspace />)
    for (const section of ['feed', 'sidebar-nav', 'sidebar-toolbar', 'sidebar-footer', 'sidebar-stats']) {
      expect(screen.getByTestId(section).className).not.toContain('overflow-y-auto')
    }
    const feed = screen.getByTestId('feed')
    expect(within(feed).getByRole('button', { name: /Add Tag/i })).toBeInTheDocument()
    expect(within(feed).getByRole('button', { name: /^REAL$/ })).toBeInTheDocument()
    expect(within(feed).getByRole('button', { name: /^HENTAI$/ })).toBeInTheDocument()
    expect(within(feed).getByTestId('active-tags-count')).toBeInTheDocument()
    expect(within(feed).getAllByRole('button')).toHaveLength(3)
    expect(screen.queryByTestId('card-rack')).toBeNull()
    expect(screen.queryByTestId('card-qte')).toBeNull()
    expect(screen.getAllByRole('button', { name: /Add Tag/i })).toHaveLength(1)
  })

  it('Tags owns the Real/Hentai selector and active tags exactly once', () => {
    render(<GridWorkspace />)
    const feed = screen.getByTestId('feed')
    expect(within(feed).getByRole('button', { name: /^REAL$/ })).toBeInTheDocument()
    expect(within(feed).getByRole('button', { name: /^HENTAI$/ })).toBeInTheDocument()
    expect(within(feed).getByText(/Active Tags/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^REAL$/ })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: /^HENTAI$/ })).toHaveLength(1)
    expect(screen.queryByRole('tablist')).toBeNull()
  })


  it('adds tags inline in the FEED section — no modal, no waiting on a load', async () => {
    const addCustomTag = vi.fn(async () => ({ added: true, message: 'Added newtag — steering the feed.' }))
    useGame.setState({
      // A load in flight must not gate the field.
      fetching: true,
      addCustomTag,
      tags: [
        { name: 'milf', level: 1, base: 10, income: 1, weight: 1, selected: true },
        { name: 'cyberpunk', level: 0, base: 10, income: 1, weight: 1 },
      ],
    } as never)
    render(<GridWorkspace />)
    expect(screen.queryByTestId('tags-modal')).toBeNull()
    expect(screen.queryByTestId('tags-add')).toBeNull()
    expect(screen.getByTestId('tag-market-discoveries')).toBeInTheDocument()

    const input = screen.getByRole('textbox', { name: /Custom tag/i })
    expect(input).not.toBeDisabled()
    fireEvent.change(input, { target: { value: 'newtag' } })
    fireEvent.click(screen.getByRole('button', { name: /Add tag/i }))
    await waitFor(() => expect(addCustomTag).toHaveBeenCalledWith('newtag'))
    await waitFor(() => expect(screen.getByDisplayValue('')).toBe(input))
  })

  it('portals the ban picker to body above every modal', () => {
    useGame.setState({ current: { id: 'foe-1', tags: ['blonde', 'big_tits'] } } as never)
    render(<GridWorkspace />)
    fireEvent.click(screen.getByTestId('clicker-ban'))

    const picker = screen.getByTestId('ban-picker')
    expect(document.body).toContainElement(picker)
    expect(screen.getByTestId('clicker-root')).not.toContainElement(picker)
    expect(picker.className).toContain('z-[var(--z-ban,var(--z-system))]')
    expect(picker.className).toContain('bg-surface-canvas')
    expect(within(picker).getByRole('button', { name: 'blonde' })).toBeInTheDocument()
  })

  it('keeps the picker and its selection open when any ban fails — no advance', async () => {
    const banTag = vi.fn().mockResolvedValue(false)
    const advanceFeed = vi.fn()
    useGame.setState({ current: { id: 'foe-x', tags: ['blonde'] }, banTag, advanceFeed } as never)
    render(<GridWorkspace />)

    const trigger = screen.getByTestId('clicker-ban')
    trigger.focus()
    fireEvent.click(trigger)
    const picker = screen.getByTestId('ban-picker')
    const pill = within(picker).getByRole('button', { name: 'blonde' })
    fireEvent.click(pill)
    await act(async () => {
      fireEvent.click(within(picker).getByRole('button', { name: /Ban 1 selected/ }))
    })

    expect(banTag).toHaveBeenCalledWith('blonde')
    expect(screen.getByTestId('ban-picker')).toBeInTheDocument()
    expect(pill).toHaveAttribute('aria-pressed', 'true')
    expect(advanceFeed).not.toHaveBeenCalled()
  })

  it('closes the ban picker on Escape or an outside pointerdown, restoring focus', async () => {
    useGame.setState({ current: { id: 'foe-x', tags: ['blonde'] } } as never)
    render(<GridWorkspace />)
    const trigger = screen.getByTestId('clicker-ban')

    trigger.focus()
    fireEvent.click(trigger)
    expect(screen.getByTestId('ban-picker')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('ban-picker')).toBeNull()
    await waitFor(() => expect(trigger).toHaveFocus())

    trigger.focus()
    fireEvent.click(trigger)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('ban-picker')).toBeNull()
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('collapses from a fixed chevron tab and reopens from the slim edge tab', () => {
    render(<GridWorkspace />)
    const root = screen.getByTestId('clicker-root')
    const collapse = screen.getByTestId('sidebar-collapse')
    expect(collapse.className).toContain('sidebar-tab')
    expect(collapse.querySelector('svg')).toBeTruthy()
    expect(collapse.textContent).toBe('')
    fireEvent.click(collapse)
    expect(root).toHaveClass('sidebar-collapsed')
    expect(screen.queryByTestId('sidebar-collapse')).toBeNull()
    const expand = screen.getByTestId('sidebar-expand')
    expect(expand.className).toContain('sidebar-tab')
    fireEvent.click(expand)
    expect(root).not.toHaveClass('sidebar-collapsed')
    expect(screen.getByTestId('sidebar-collapse')).toBeTruthy()
  })

  it('does not duplicate tags, caps or navigation while the Actions rail is open', () => {
    render(<GridWorkspace />)
    fireEvent.click(screen.getByTestId('open-game-actions'))
    expect(screen.getAllByRole('button', { name: /Add Tag/i })).toHaveLength(1)
    expect(screen.queryAllByRole('button', { name: /^Buy / })).toHaveLength(0)
    expect(screen.getAllByRole('navigation', { name: 'Clicker navigation' })).toHaveLength(1)
    expect(screen.queryByRole('tab', { name: /Caps/i })).toBeNull()
  })

  it('passes controlled, chrome-free state to the stage and reflects toolbar toggles', () => {
    render(<GridWorkspace />)
    const stage = screen.getByTestId('stage-card')
    expect(stage).toHaveAttribute('data-muted', 'true')
    expect(stage).toHaveAttribute('data-blur', 'false')

    fireEvent.click(screen.getByRole('button', { name: 'Blur image' }))
    expect(stage).toHaveAttribute('data-blur', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }))
    expect(stage).toHaveAttribute('data-muted', 'false')
  })

  it('passes sources, fullscreen and actions callbacks through the toolbar', () => {
    const onOpenSources = vi.fn()
    const onToggleFullscreen = vi.fn()
    render(
      <GridWorkspace
        idleFullscreen
        onOpenSources={onOpenSources}
        onToggleFullscreen={onToggleFullscreen}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Custom image sources' }))
    expect(onOpenSources).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Exit fullscreen' }))
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('open-game-actions'))
    expect(screen.getByRole('group', { name: 'Feed layout' })).toBeInTheDocument()
  })


  it('opens the same four surfaces from the navigation row', () => {
    render(<GridWorkspace />)
    fireEvent.click(screen.getByRole('button', { name: 'Gallery' }))
    expect(screen.getByRole('dialog', { name: 'Keepsakes Gallery' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Keepsakes Gallery' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    expect(screen.getByRole('dialog', { name: 'Browse by tag' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Cache' }))
    expect(screen.getByRole('dialog', { name: 'Picture cache' })).toBeInTheDocument()
  })

  it('uses ONE fixed-size balloon with a pinned header and a single scroller, above the island and below the picker', () => {
    render(<GridWorkspace />)
    for (const [nav, name] of [['Cache', 'Picture cache'], ['Browse', 'Browse by tag']] as const) {
      fireEvent.click(screen.getByRole('button', { name: nav }))
      const dialog = screen.getByRole('dialog', { name })
      expect(dialog.className).toContain('z-[var(--z-modal)]')
      expect(dialog.className).toContain('pb-[calc(1rem+var(--island-clearance))]')
      const panel = dialog.firstElementChild as HTMLElement
      expect(panel.className).toMatch(/h-\[min\(36rem/)
      expect(panel.className).toMatch(/w-\[min\(64rem/)
      const header = panel.firstElementChild as HTMLElement
      expect(header.className).toContain('shrink-0')
      const body = panel.lastElementChild as HTMLElement
      expect(body.className).toContain('flex')
      expect(body.className).toContain('flex-col')
      expect(body.className).toContain('min-h-0')
      expect(body.className).toContain('overflow-y-auto')
      expect(body.className).toContain('overscroll-contain')
      expect(panel.querySelectorAll('.overflow-y-auto')).toHaveLength(1)
      const close = within(dialog).getByRole('button', { name: /^Close / })
      expect(close.className).toContain('relative')
      expect(close.className).toContain('after:-inset-[6px]')
      fireEvent.keyDown(window, { key: 'Escape' })
    }
  })

  it('returns focus to the nav trigger on backdrop and Escape close', async () => {
    render(<GridWorkspace />)
    const trigger = screen.getByRole('button', { name: 'Gallery' })
    trigger.focus()
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Keepsakes Gallery' })
    fireEvent.click(dialog)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keepsakes Gallery' })).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())

    trigger.focus()
    fireEvent.click(trigger)
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keepsakes Gallery' })).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('Escape closes a nested viewer first and the Gallery modal second', () => {
    render(<GridWorkspace />)
    fireEvent.click(screen.getByRole('button', { name: 'Gallery' }))
    fireEvent.click(screen.getByTestId('open-nested-viewer'))
    expect(screen.getByRole('dialog', { name: 'Keepsake viewer' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Keepsake viewer' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Keepsakes Gallery' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Keepsakes Gallery' })).toBeNull()
  })

  it('uses no glass or emoji anywhere in the workspace', () => {
    render(<GridWorkspace />)
    expect(document.body.innerHTML).not.toMatch(/bg-glass-|backdrop-blur/)
    expect(document.body.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
  })
})

describe('stage Capture/Keep (deliberate saves only)', () => {
  const foe = { id: 'foe-1', url: 'https://cdn.test/foe-1.jpg', tags: ['blonde'] }

  it('Keep adds the current foe to the gallery once, free', () => {
    useGame.setState({ current: foe, shards: 0 } as never)
    render(<GridWorkspace />)
    fireEvent.click(screen.getByTestId('clicker-keep'))
    expect(useGame.getState().gallery.map((g) => g.url)).toContain(foe.url)
    expect(useGame.getState().shards).toBe(0)
    expect(screen.getByTestId('clicker-keep')).toBeDisabled()
  })

  it('Capture opens the forge for free and never charges shards', () => {
    const onCreateCard = vi.fn()
    useGame.setState({ current: foe, shards: 2 } as never)
    render(<GridWorkspace onCreateCard={onCreateCard} />)
    fireEvent.click(screen.getByTestId('clicker-capture'))
    expect(onCreateCard).toHaveBeenCalledTimes(1)
    const arg = onCreateCard.mock.calls[0][0] as { url: string; clicker: boolean; ticketId: string }
    expect(arg).toMatchObject({ url: foe.url, clicker: true })
    expect(arg.ticketId).toMatch(/^capture:/)
    expect(useGame.getState().shards).toBe(2)
    act(() => {
      window.dispatchEvent(new CustomEvent('orbit-cards-refresh', { detail: { ticketId: arg.ticketId, cardId: 'card-9' } }))
    })
    // Free is free: creation confirms the card, still no charge.
    expect(useGame.getState().shards).toBe(2)
  })

  it('Capture is available with zero shards', () => {
    const onCreateCard = vi.fn()
    useGame.setState({ current: foe, shards: 0 } as never)
    render(<GridWorkspace onCreateCard={onCreateCard} />)
    const btn = screen.getByTestId('clicker-capture')
    expect(btn).not.toBeDisabled()
    fireEvent.click(btn)
    expect(onCreateCard).toHaveBeenCalledTimes(1)
  })
})
