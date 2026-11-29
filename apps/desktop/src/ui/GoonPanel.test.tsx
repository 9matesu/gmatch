// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react'
import GoonPanel from './GoonPanel'
import { useGame, __resetFeedRetryForTests } from '../game/store'
import type { BooruPost, GridCell } from '../game/types'
import type { CardDrop } from '../game/cardDrop'

vi.mock('../services/booru', () => ({
  searchPosts: vi.fn(async () => []),
  randomPosts: vi.fn(async () => []),
  fetchPosts: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
  fetchPostsMulti: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
  clearMirrorCooldowns: vi.fn(),
  clearSeenMemory: vi.fn(),
  matchesQuery: () => true,
}))

vi.mock('./CachedImg', () => ({
  default: (p: { src: string; alt?: string }) => <img data-testid="cached-img" src={p.src} alt={p.alt ?? ''} />,
}))

vi.mock('../utils/sound', () => ({ playHit: vi.fn() }))
vi.mock('../utils/sounds', () => ({ playHit: vi.fn(), playPress: vi.fn(), playKo: vi.fn() }))

// Card drops are random and unit-tested in game/cardDrop.test.ts; here we only
// assert the WIRING: one roll per KO, one ticket on a hit, none on a miss.
const dropRoll = vi.hoisted(() => ({
  rollCardDrop: vi.fn<() => CardDrop | null>(() => null),
}))
vi.mock('../game/cardDrop', () => ({
  CARD_DROP_RATE: 0.2,
  rollCardDrop: dropRoll.rollCardDrop,
}))

const mocks = vi.hoisted(() => ({
  getCurrentIdentity: vi.fn(),
  cachedImageFor: vi.fn<(url: string) => string | undefined>(() => undefined),
  resolveImage: vi.fn(async (_url: string) => undefined as string | undefined),
  prefetchImages: vi.fn(),
}))
vi.mock('../hooks/useIdentity', () => ({ getCurrentIdentity: mocks.getCurrentIdentity }))
vi.mock('../services/imageCache', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/imageCache')>()
  return {
    ...mod,
    cachedImageFor: mocks.cachedImageFor,
    prefetchImages: mocks.prefetchImages,
    resolveImage: mocks.resolveImage,
  }
})

beforeEach(() => {
  __resetFeedRetryForTests()
  mocks.resolveImage.mockReset()
  // Stays pending so tests never take an async state update outside act; the
  // byte-gated stage still mounts its src-less <img>. The resolution test
  // overrides this with a real gmcache URL.
  mocks.resolveImage.mockImplementation(() => new Promise<string | undefined>(() => {}))
  // One roll per KO, defaulting to a miss; the mint suite opts into a drop.
  dropRoll.rollCardDrop.mockReset()
  dropRoll.rollCardDrop.mockReturnValue(null)
  // useReducedMotion reads matchMedia; jsdom ships none.
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
})

const post = (id: string, kind: BooruPost['kind'] = 'image'): BooruPost => ({
  id,
  kind,
  url: `https://cdn.test/${id}.${kind === 'video' ? 'mp4' : 'jpg'}`,
  preview: `https://cdn.test/${id}-p.jpg`,
  tags: ['ahegao'],
  rating: 'explicit',
})

/** Put the store in single-foe mode with a known foe. */
function seedSingle(hp: number, maxHp: number) {
  useGame.setState({
    viewMode: '1x1',
    current: post('foe-1'),
    foeHp: hp,
    foeMaxHp: maxHp,
    grid: [],
    imageReady: true,
  } as never)
}

function seedGrid(cells: GridCell[]) {
  useGame.setState({ viewMode: '2x2', grid: cells, current: post('foe-1'), imageReady: true } as never)
}

const cell = (id: string, hp: number, maxHp: number): GridCell =>
  ({ post: post(id), hp, maxHp, clicks: 0 }) as GridCell

describe('GoonPanel click feedback', () => {
  beforeEach(() => {
    useGame.setState({ viewMode: '1x1', current: post('foe-1'), foeHp: 100, foeMaxHp: 100, grid: [], imageReady: true, pendingNext: null } as never)
  })

  // THE BUG. The stage used to carry `key={shakeCell === null ? shakeKey : 0}`,
  // so every click unmounted the subtree holding the <img>/<video>: a video
  // restarted from 0 and a cached image flashed a blank frame. Assert the media
  // ELEMENT identity survives a click, which is what actually regressed.
  it('does not remount the video element when the stage is clicked', () => {
    useGame.setState({ viewMode: '1x1', current: post('foe-1', 'video'), foeHp: 100, foeMaxHp: 100, imageReady: true } as never)
    const { container } = render(<GoonPanel />)
    const video = container.querySelector('video')!
    expect(video).toBeTruthy()

    fireEvent.click(container.querySelector('button[aria-label="Attack the current foe"]')!)

    // Same node object, not merely an equivalent one.
    expect(container.querySelector('video')).toBe(video)
  })

  it('honours the controlled motionMuted prop and never purges on right-click', () => {
    useGame.setState({ viewMode: '1x1', current: post('foe-1', 'video'), foeHp: 100, foeMaxHp: 100, imageReady: true } as never)
    const { container, rerender } = render(<GoonPanel motionMuted={false} />)
    const video = container.querySelector('video')!
    const attack = screen.getByLabelText('Attack the current foe')

    expect(video.muted).toBe(false)
    fireEvent.contextMenu(attack)
    // The toggle lives in the sidebar; a right-click here changes nothing.
    expect(video.muted).toBe(false)
    expect(screen.getByLabelText('Attack the current foe')).toBeTruthy()
    rerender(<GoonPanel motionMuted />)
    expect(container.querySelector('video')!.muted).toBe(true)
  })

  it('a right-click on a motion grid square never purges it; mute follows the prop', () => {
    const motionCell = { post: post('g-video', 'video'), hp: 100, maxHp: 100, clicks: 0 } as GridCell
    seedGrid([motionCell, cell('g-2', 100, 100), cell('g-3', 100, 100), cell('g-4', 100, 100)])
    const { container } = render(<GoonPanel motionMuted={false} />)
    const video = container.querySelector('video')!
    expect(video.muted).toBe(false)

    fireEvent.contextMenu(screen.getByRole('button', { name: /Foe 1:/ }))
    // The motion square is still on the board.
    expect(screen.getByRole('button', { name: /Foe 1:/ })).toBeTruthy()
    expect(container.querySelector('video')).toBe(video)
    // Still-image squares keep purge on right-click.
    expect(screen.getByRole('button', { name: /Foe 2:/ }).getAttribute('aria-label')).toContain('right-click to purge')
    seedSingle(100, 100)
  })

  it('does not remount the image element when the stage is clicked', () => {
    useGame.setState({ viewMode: '1x1', current: post('foe-1'), foeHp: 100, foeMaxHp: 100, imageReady: true } as never)
    const { container } = render(<GoonPanel />)
    const img = container.querySelector('img[alt="goon feed"]')!
    expect(img).toBeTruthy()

    fireEvent.click(container.querySelector('button[aria-label="Attack the current foe"]')!)

    expect(container.querySelector('img[alt="goon feed"]')).toBe(img)
  })

  it('does not remount a grid tile media element when that tile is clicked', () => {
    seedGrid([cell('g1', 100, 100), cell('g2', 100, 100), cell('g3', 100, 100), cell('g4', 100, 100)])
    const { container } = render(<GoonPanel />)
    const tile = screen.getByRole('button', { name: /Foe 1:/ })
    const img = tile.querySelector('img')!

    fireEvent.click(tile)
    fireEvent.click(screen.getByRole('button', { name: /Foe 1:/ }))
    fireEvent.click(screen.getByRole('button', { name: /Foe 1:/ }))

    expect(screen.getByRole('button', { name: /Foe 1:/ }).querySelector('img')).toBe(img)
    expect(container).toBeTruthy()
  })

  // Progressive overlay: absent at full health, deepening as the foe is worn
  // down, so the stage shows "how close is this to dying" at a glance.
  it('shows no damage wash at full health and deepens it as HP falls', () => {
    seedSingle(100, 100)
    const { container, rerender } = render(<GoonPanel />)
    expect(container.querySelector('[data-testid="goon-white-flash"]')).toBeNull()

    // The progressive wash is the sibling span that carries a radial-gradient
    // background AND an explicit inline opacity (the per-hit flash has no
    // inline opacity, it is driven purely by its CSS animation).
    const washOpacity = () => {
      const nodes = Array.from(container.querySelectorAll('span[aria-hidden="true"]')).filter((n) => {
        const el = n as HTMLElement
        return el.style.backgroundImage?.includes('radial-gradient') && el.style.opacity !== ''
      })
      return nodes.map((n) => Number((n as HTMLElement).style.opacity))
    }

    const at = (hp: number) => {
      useGame.setState({ foeHp: hp } as never)
      rerender(<GoonPanel />)
      return washOpacity()
    }

    const hurt = Math.max(...at(50))
    const nearly = Math.max(...at(5))
    const almost = Math.max(...at(1))
    expect(hurt).toBeGreaterThan(0)
    expect(nearly).toBeGreaterThan(hurt)
    expect(almost).toBeGreaterThan(nearly)
    // Never fully opaque: the media must stay readable underneath.
    expect(almost).toBeLessThanOrEqual(0.75)
  })

  it('owns hit feedback in ONE white flash; the tint is the progressive wash only', () => {
    // Huge pool: two hits cannot KO, so both flashes are from live presses.
    seedSingle(1e9, 1e9)
    const { container } = render(<GoonPanel />)
    const stage = container.querySelector('button[aria-label="Attack the current foe"]')!
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    // 1x1 scores on PRESS; the follow-up click is deliberately ignored.
    press(stage)
    const flash = container.querySelector('[data-testid="goon-white-flash"]')!
    expect(flash).toBeTruthy()
    press(stage)
    // The white flash is the ONE hit flash; the tint is the progressive wash
    // only and never mounts a second animated flash layer.
    expect(container.querySelector('[data-testid="goon-white-flash"]')).toBeTruthy()
    expect(container.querySelector('[data-testid="goon-hit-flash"]')).toBeNull()
    expect(container.querySelector('img[alt="goon feed"]')).toBe(
      container.querySelector('img[alt="goon feed"]'),
    )
  })

  it('does not score a click until the picture has painted', () => {
    // The regression this guards: imageReady used to be set the instant the
    // URL was assigned, so the first click or two of every picture scored
    // against a frame that had not been drawn yet.
    seedSingle(100, 100)
    useGame.setState({ clicks: 0, crits: 0, foeClicks: 0 } as never)
    const { container } = render(<GoonPanel />)
    const stage = container.querySelector('button[aria-label="Attack the current foe"]')!
    expect(useGame.getState().imageReady).toBe(false)

    fireEvent.click(stage)
    expect(useGame.getState().clicks).toBe(0)
    // The Loading label is real UI, not dead markup.
    expect(screen.getByRole('status').textContent).toBe('Loading…')

    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    expect(useGame.getState().imageReady).toBe(true)
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.click(stage)
    expect(useGame.getState().clicks).toBe(1)
  })

  it('never mounts the bare hotlink first: it waits for gmcache bytes', async () => {
    seedSingle(100, 100)
    mocks.resolveImage.mockImplementation(async (url) =>
      url.includes('foe-1') ? 'gmcache://foe-1' : url,
    )
    const { container } = render(<GoonPanel />)
    // The provider URL is NOT the initial src — a rejecting host would fire
    // onError and drop a valid foe before the encrypted cache answered.
    const img = container.querySelector('img[alt="goon feed"]')!
    expect(img.getAttribute('src')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    await waitFor(() => expect(img.getAttribute('src')).toBe('gmcache://foe-1'))
    expect(container.querySelector('img[src="https://cdn.test/foe-1.jpg"]')).toBeNull()
  })

  it('never paints a remote hotlink while warm local bytes are still being looked up', async () => {
    // Local storage is authoritative: a fast remote frame must not replace a
    // local copy the device already holds.
    const probes: Array<{ onload: (() => void) | null; onerror: (() => void) | null; src: string; load: () => void }> = []
    class ProbeImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      src = ''
      constructor() { probes.push(this) }
      load() { this.onload?.() }
    }
    const originalImage = globalThis.Image
    vi.stubGlobal('Image', ProbeImage)
    try {
      let settle!: (url: string | undefined) => void
      mocks.resolveImage.mockImplementation(() => new Promise<string | undefined>((resolve) => { settle = resolve }))
      seedSingle(100, 100)
      const { container } = render(<GoonPanel />)
      const img = container.querySelector('img[alt="goon feed"]')!
      expect(img.getAttribute('src')).toBeNull()
      await act(async () => { probes.at(-1)?.load() })
      expect(img.getAttribute('src')).toBeNull()
      await act(async () => { settle('gmcache://foe-1') })
      expect(img.getAttribute('src')).toBe('gmcache://foe-1')
    } finally {
      vi.stubGlobal('Image', originalImage)
    }
  })

  it('scores on press, ignores the follow-up click, and keeps keyboard activation', () => {
    seedSingle(100, 100)
    useGame.setState({ clicks: 0, crits: 0, foeClicks: 0 } as never)
    const { container } = render(<GoonPanel />)
    const stage = container.querySelector('button[aria-label="Attack the current foe"]')!
    // Scoring is gated on the picture painting; jsdom never loads images.
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    expect(useGame.getState().imageReady).toBe(true)

    // Press (pointerdown) scores immediately…
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    expect(useGame.getState().clicks).toBe(1)
    // …and the click that follows a real press (detail > 0) does NOT double-count.
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(useGame.getState().clicks).toBe(1)
    // Keyboard activation (detail 0) still scores exactly once.
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    expect(useGame.getState().clicks).toBe(2)
  })

  // THE BUG (real browser): the absolutely-positioned <img> painted AFTER the
  // attack button, so elementFromPoint over the art returned the IMG and a real
  // click scored 0. The press layer must be pointer-events-auto ABOVE the art
  // and the decorative overlays, while the art itself is transparent to input.
  it('scores once from a press at a coordinate over the art, and once on Enter', () => {
    seedSingle(100, 100)
    useGame.setState({ clicks: 0, foeClicks: 0 } as never)
    const { container } = render(<GoonPanel />)
    const img = container.querySelector('img[alt="goon feed"]')!
    fireEvent.load(img)
    const attack = screen.getByRole('button', { name: 'Attack the current foe' })

    expect(attack.className).toContain('pointer-events-auto')
    expect(attack.className).toMatch(/\bz-20\b/)
    expect(img.className).toContain('pointer-events-none')

    // A pointerdown anywhere on the picture — including a coordinate over the
    // image element — reaches the press layer and scores exactly once.
    attack.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 420, clientY: 300 }))
    expect(useGame.getState().clicks).toBe(1)
    // The follow-up mouse click (detail > 0) does not double-count.
    attack.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 420, clientY: 300 }))
    expect(useGame.getState().clicks).toBe(1)

    // Enter on the focused button becomes a click with detail 0 in the browser.
    fireEvent.keyDown(attack, { key: 'Enter', code: 'Enter' })
    attack.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    expect(useGame.getState().clicks).toBe(2)
  })

  // The stage is a BOX, not a button: it holds <video controls> and the
  // overlay nav buttons, and interactive content must never nest in a button.
  it('layers the click target over the stage instead of nesting it', () => {
    useGame.setState({ viewMode: '1x1', current: post('foe-1', 'video'), foeHp: 100, foeMaxHp: 100, imageReady: true } as never)
    const { container } = render(<GoonPanel />)
    const target = container.querySelector('button[aria-label="Attack the current foe"]')
    expect(target).toBeTruthy()
    expect(target!.querySelector('video')).toBeNull()
    expect(target!.querySelector('button')).toBeNull()
    const video = container.querySelector('video')
    expect(video).toBeTruthy()
    expect(video!.closest('button')).toBeNull()
  })

  it('applies a damage wash per grid tile based on that tile own HP', () => {
    seedGrid([cell('g1', 100, 100), cell('g2', 10, 100), cell('g3', 100, 100), cell('g4', 100, 100)])
    render(<GoonPanel />)
    const fresh = screen.getByRole('button', { name: /Foe 1:/ })
    const hurt = screen.getByRole('button', { name: /Foe 2:/ })
    const washIn = (b: HTMLElement) =>
      Array.from(b.querySelectorAll('span[aria-hidden="true"]'))
        .filter(
          (n) =>
            (n as HTMLElement).style.backgroundImage?.includes('radial-gradient') &&
            (n as HTMLElement).style.opacity !== '',
        )
        .map((n) => Number((n as HTMLElement).style.opacity))
    expect(washIn(fresh)).toHaveLength(0)
    expect(Math.max(0, ...washIn(hurt))).toBeGreaterThan(0.5)
  })

  // THE BUG: the window keydown handler attacked the foe on Space even when a
  // real control had focus, so Space both scored a foe AND fired the button.
  it('does not hijack Space when a button is focused', () => {
    useGame.setState({ clicks: 0, foeHp: 100, foeMaxHp: 100 } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    const next = screen.getByLabelText('Next image')
    next.focus()
    expect(document.activeElement).toBe(next)

    fireEvent.keyDown(next, { code: 'Space', key: ' ' })

    // No foe was attacked — Space belongs to the focused control.
    expect(useGame.getState().clicks).toBe(0)
  })
})

/** A real press on the stage (scores on pointerdown, per SPEC §7). */
function press(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
  })
}

describe('GoonPanel gacha hit sequence', () => {
  beforeEach(() => {
    mocks.getCurrentIdentity.mockReset()
    mocks.cachedImageFor.mockReset()
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
    useGame.setState({
      viewMode: '1x1',
      current: post('gacha-foe'),
      foeHp: 100,
      foeMaxHp: 100,
      grid: [],
      clicks: 0,
      crits: 0,
      points: 0,
      shards: 0,
      gallery: [],
      tags: [],
      userExcludes: [],
      pendingDrops: [],
      feedOffline: false,
      fetching: false,
      queue: [],
      defeated: 0,
      pendingNext: null,
    } as never)
  })

  it('flashes the picture white with a hit-proportional peak and restarts per hit', () => {
    const { container } = render(<GoonPanel />)
    const img = container.querySelector('img[alt="goon feed"]')!
    fireEvent.load(img)
    const stage = container.querySelector('button[aria-label="Attack the current foe"]')!

    press(stage)
    expect(useGame.getState().clicks).toBe(1)
    const first = container.querySelector('[data-testid="goon-white-flash"]') as HTMLElement
    expect(first).toBeTruthy()
    const peak = Number(first.style.getPropertyValue('--gg-flash-peak'))
    expect(peak).toBeGreaterThan(0)
    expect(peak).toBeLessThanOrEqual(0.85)
    const firstName = first.className

    press(stage)
    const second = container.querySelector('[data-testid="goon-white-flash"]') as HTMLElement
    expect(second).toBeTruthy()
    expect(second.className).not.toBe(firstName)
    // The white flash never remounts the art it plays over.
    expect(container.querySelector('img[alt="goon feed"]')).toBe(img)
  })

  it('scales the flash peak with the damage dealt to that foe', () => {
    const peakFor = (maxHp: number) => {
      useGame.setState({ foeHp: maxHp, foeMaxHp: maxHp, clicks: 0 } as never)
      const { container, unmount } = render(<GoonPanel />)
      fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
      press(container.querySelector('button[aria-label="Attack the current foe"]')!)
      const el = container.querySelector('[data-testid="goon-white-flash"]') as HTMLElement
      const peak = Number(el.style.getPropertyValue('--gg-flash-peak'))
      unmount()
      return peak
    }
    // Same click power, bigger foe: a proportionally softer flash.
    expect(peakFor(1000)).toBeLessThan(peakFor(10))
  })

  it('floats one +N xM with the live heat multiplier — one float, one flash per press', () => {
    useGame.setState({ heatStreak: 30, lastClickAt: Date.now(), clicks: 0, points: 0 } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    press(container.querySelector('button[aria-label="Attack the current foe"]')!)
    const floats = container.querySelectorAll('[data-testid="goon-float"]')
    expect(floats).toHaveLength(1)
    expect(floats[0].textContent).toMatch(/^\+[\d,.]+ x[\d.]+$/)
    expect(container.querySelectorAll('[data-testid="goon-white-flash"]')).toHaveLength(1)
  })

  it('shakes the media element itself, not an empty overlay', () => {
    const { container } = render(<GoonPanel />)
    const img = container.querySelector('img[alt="goon feed"]')!
    fireEvent.load(img)
    const stage = container.querySelector('button[aria-label="Attack the current foe"]')!

    press(stage)
    expect(img.className).toMatch(/animate-\[gg-shake-[ab]/)
    const firstName = img.className
    press(stage)
    expect(img.className).not.toBe(firstName)
    expect(container.querySelector('img[alt="goon feed"]')).toBe(img)
  })

  it('reveals the KO shard GAIN and only the fresh drop, not a stale one', () => {
    useGame.setState({
      foeHp: 1,
      foeMaxHp: 100,
      // Lifetime total is NOT what this KO earned: only the +1 delta is shown.
      shards: 1000,
      defeated: 4,
      pendingDrops: [{ id: 'drop:stale', foeTitle: 'stale', tags: ['old_a', 'old_b', 'old_c'], timestamp: 1 }],
      current: { ...post('gacha-foe'), tags: ['blonde'] },
    } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    const stage = container.querySelector('button[aria-label="Attack the current foe"]')!

    press(stage)
    expect(container.querySelector('[data-testid="gacha-dissolve"]')).toBeTruthy()
    const reveal = screen.getByTestId('gacha-reveal')
    expect(reveal.textContent).toMatch(/Common|Copper|Silver|Gold|Diamond/)
    expect(reveal.textContent).toContain('1 shard')
    expect(reveal.textContent).not.toContain('1000 shards')
    expect(reveal.textContent).toContain('1 tag')
    expect(reveal.textContent).not.toContain('3 tags')
  })

  it('shows no drop count when the KO produced no new drop', () => {
    useGame.setState({
      foeHp: 1,
      foeMaxHp: 100,
      pendingDrops: [{ id: 'drop:stale', foeTitle: 'stale', tags: ['old_a'], timestamp: 1 }],
      current: { ...post('gacha-foe'), tags: [] },
    } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    press(container.querySelector('button[aria-label="Attack the current foe"]')!)
    expect(screen.getByTestId('gacha-reveal').textContent).not.toMatch(/tag/)
  })

  it('dissolves from the cached bytes with no referrer', () => {
    mocks.cachedImageFor.mockImplementation((url) => url.includes('dissolve-foe') ? 'gmcache://dissolved' : undefined)
    useGame.setState({ foeHp: 1, foeMaxHp: 100, current: post('dissolve-foe') } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    press(container.querySelector('button[aria-label="Attack the current foe"]')!)
    const dissolve = container.querySelector('[data-testid="gacha-dissolve"]')!
    expect(dissolve.getAttribute('src')).toBe('gmcache://dissolved')
    expect(dissolve.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('uses the gold rarity token on the KO reveal for a Gold foe', () => {
    useGame.setState({ current: post('gold-foe'), foeHp: 1, foeMaxHp: 100, gallery: [], foeClicks: 0 } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    press(container.querySelector('button[aria-label="Attack the current foe"]')!)
    const reveal = screen.getByTestId('gacha-reveal')
    expect(reveal.textContent).toContain('Gold FOE')
    expect(reveal.querySelector('.text-rarity-gold')).toBeTruthy()
  })

  it('banks the KO click in the displayed rarity at a tier boundary', () => {
    // 'foe-1' has base 478: 478+1021 = 1499 (Silver), +1 = 1500 (Gold).
    useGame.setState({ viewMode: '1x1', current: post('foe-1'), foeHp: 1, foeMaxHp: 100, gallery: [], foeClicks: 1021 } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    press(container.querySelector('button[aria-label="Attack the current foe"]')!)
    expect(screen.getByTestId('gacha-reveal').textContent).toContain('Gold FOE')
  })

  it('gives every grid square its own HP bar and no on-art chips', () => {
    const named = (id: string): BooruPost => ({ ...post(id), tags: ['blonde_girl'] })
    useGame.setState({
      viewMode: '1x2',
      gallery: [],
      grid: [
        { post: named('b1'), hp: 100, maxHp: 100, clicks: 0 },
        { post: named('b2'), hp: 25, maxHp: 100, clicks: 0 },
      ] as never,
    } as never)
    const { container } = render(<GoonPanel />)
    const first = screen.getByRole('button', { name: /Foe 1:/ })
    const second = screen.getByRole('button', { name: /Foe 2:/ })
    // Name and rarity are accessible text on the square, not visible chips.
    expect(first.getAttribute('aria-label')).toContain('blonde girl')
    expect(first.getAttribute('aria-label')).toMatch(/Common|Copper|Silver|Gold|Diamond/)
    expect(container.querySelector('[data-testid="foe-name"]')).toBeNull()
    expect(container.querySelector('[data-testid="foe-rarity"]')).toBeNull()
    expect(container.querySelector('[data-testid="current-tag"]')).toBeNull()
    const fill = (b: HTMLElement) =>
      (b.querySelector('[data-testid="foe-hp-fill"]') as HTMLElement).style.transform
    expect(fill(first)).toBe('scaleX(1)')
    expect(fill(second)).toBe('scaleX(0.25)')
    // Growth is composited scaleX, never a width change that relayouts.
    expect((second.querySelector('[data-testid="foe-hp-fill"]') as HTMLElement).className).toContain('hp-hairline-fill')
  })

  it('keeps the stage HUD to the one-tap cap buys — readouts live in sidebar STATS', () => {
    useGame.setState({ points: 999, shards: 7, heatStreak: 12, lastClickAt: Date.now() } as never)
    render(<GoonPanel />)
    const hud = screen.getByTestId('clicker-hud')
    expect(screen.queryByTestId('counter-cluster')).toBeNull()
    for (const id of ['hud-pts', 'hud-shards', 'hud-combo']) {
      expect(screen.queryByTestId(id)).toBeNull()
      expect(hud.textContent).not.toMatch(/pts|shards|combo/i)
    }
    expect(screen.getAllByTestId('cap-row')).toHaveLength(1)
    expect(within(hud).getAllByRole('button')).toHaveLength(2)
  })

  it('puts the rarity label on the picture, top-left, with a scrim — no sidebar chip', () => {
    useGame.setState({ gallery: [], foeClicks: 0 } as never)
    const { container } = render(<GoonPanel />)
    const media = container.querySelector('.stage-media')!
    const chip = screen.getByTestId('feed-rarity')
    expect(media).toContainElement(chip)
    expect(chip.textContent).toMatch(/Common|Copper|Silver|Gold|Diamond/)
    expect(chip.className).toContain('pointer-events-none')
    expect(chip.className).toContain('absolute')
    expect(chip.className).toContain('top-2')
    expect(chip.className).toContain('left-2')
    expect(chip.className).toContain('bg-black/30')
    // Solid RARITY fill, not a new palette colour or a glass fill.
    expect(chip.firstElementChild!.className).toMatch(/bg-rarity-(common|copper|silver|gold|diamond)/)
    expect(chip.firstElementChild!.className).not.toContain('bg-glass-')
    // The picture keeps object-contain: the chip never crops or expands it.
    expect(container.querySelector('img[alt="goon feed"]')!.className).toMatch(/object-contain/)
  })

  it('buys a cap in one tap with the next multiplier and price disclosed on the control', () => {
    const popCap = vi.fn()
    useGame.setState({ points: 1000, caps: [], popCap } as never)
    render(<GoonPanel />)
    const cap = screen.getByTestId('cap-blue')
    expect(cap.getAttribute('title')).toContain('Costs 150 pts')
    expect(cap.getAttribute('aria-label')).toContain('x2 click after this pop')
    fireEvent.click(cap)
    expect(popCap).toHaveBeenCalledWith('blue')
  })

  it('preloads the next foes off-stage so the swap is not a loading frame', async () => {
    useGame.setState({
      current: post('foe-1'),
      queue: [post('next-1'), post('next-2')],
      foeHp: 100,
      foeMaxHp: 100,
    } as never)
    render(<GoonPanel />)
    await waitFor(() => {
      const urls = mocks.resolveImage.mock.calls.map((c) => c[0])
      expect(urls).toContain('https://cdn.test/next-1.jpg')
      expect(urls).toContain('https://cdn.test/next-2.jpg')
    })
    expect(mocks.resolveImage.mock.calls.length).toBeLessThanOrEqual(4)
  })

  it('keeps the media and the attack target in the one stage-media box', () => {
    useGame.setState({ viewMode: '1x1', current: post('card-foe'), foeHp: 100, foeMaxHp: 100, gallery: [], foeClicks: 0 } as never)
    const { container } = render(<GoonPanel />)
    const media = container.querySelector('.stage-media')!
    expect(media).toContainElement(container.querySelector('img[alt="goon feed"]')!)
    expect(media).toContainElement(screen.getByRole('button', { name: 'Attack the current foe' }))
    expect(screen.queryByTestId('current-tag')).toBeNull()
  })

  it('skips all hit animation under prefers-reduced-motion but still scores', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
    useGame.setState({ foeHp: 1, foeMaxHp: 100 } as never)
    const before = useGame.getState().defeated
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    const stage = container.querySelector('button[aria-label="Attack the current foe"]')!
    press(stage)
    expect(container.querySelector('[data-testid="goon-white-flash"]')).toBeNull()
    expect(container.querySelector('[data-testid="gacha-dissolve"]')).toBeNull()
    expect(useGame.getState().defeated).toBe(before + 1)
  })

  it('scores a grid square once on click (mouse or keyboard), never on a drag', () => {
    // Exactly fill a 1x2 board so the grid top-up effect leaves it alone.
    useGame.setState({ viewMode: '1x2', grid: [cell('g1', 100, 100), cell('g2', 100, 100)], clicks: 0 } as never)
    render(<GoonPanel />)
    const tile = screen.getByRole('button', { name: /Foe 1:/ })
    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(useGame.getState().clicks).toBe(1)
    tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    expect(useGame.getState().clicks).toBe(2)
  })

  it('does not score the press that starts a tile drag', () => {
    useGame.setState({ viewMode: '1x2', grid: [cell('g1', 100, 100), cell('g2', 100, 100)], clicks: 0 } as never)
    render(<GoonPanel />)
    const tile = screen.getByRole('button', { name: /Foe 1:/ })
    const dataTransfer = { setData: vi.fn(), getData: vi.fn(() => '0'), effectAllowed: '', dropEffect: '' }
    // Real browser order: pointerdown -> pointermove -> dragstart -> dragend.
    // A drag produces no click, so a click-only tile cannot score it.
    press(tile)
    fireEvent.pointerMove(tile)
    fireEvent.dragStart(tile, { dataTransfer })
    fireEvent.dragEnd(tile, { dataTransfer })
    expect(useGame.getState().clicks).toBe(0)
    fireEvent.click(tile)
    expect(useGame.getState().clicks).toBe(1)
  })

  // THE BUG: after a KO the foe is gone and the offline strip sat where the
  // picture was, with `+pts` floating over it. The reveal must keep the drained
  // image mounted and suppress the strip until its stamp clears.
  it('keeps the KO reveal and suppresses the offline strip until the stamp clears', () => {
    useGame.setState({
      foeHp: 1,
      foeMaxHp: 100,
      feedOffline: false,
      current: post('payoff-foe'),
      queue: [],
    } as never)
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    press(container.querySelector('button[aria-label="Attack the current foe"]')!)

    // The reveal and the defeated image are mounted.
    expect(screen.getByTestId('gacha-reveal')).toBeTruthy()
    expect(container.querySelector('[data-testid="gacha-dissolve"]')).toBeTruthy()

    // The foe is now gone and the feed reads offline.
    act(() => {
      useGame.setState({ feedOffline: true, current: null } as never)
    })

    // The reveal still owns the stage; the offline diagnostic strip is hidden.
    expect(screen.getByTestId('gacha-reveal')).toBeTruthy()
    expect(screen.queryByText('Sources offline. Check your connection.')).toBeNull()
  })

  // THE BUG (follow-up): the defeated image used gg-gacha-ko (fade to opacity 0
  // in 150ms) while the reveal ran to 950ms, so from ~150ms the player saw a
  // dark empty stage. The picture must stay at FULL opacity for the whole stamp
  // and no `+1` float may sit stray above the reveal chip.
  it('keeps the defeated image opaque behind the reveal (no fade-out) with no stray float', () => {
    vi.useFakeTimers()
    try {
      useGame.setState({
        foeHp: 1,
        foeMaxHp: 100,
        feedOffline: false,
        current: post('payoff-foe'),
        queue: [],
      } as never)
      const { container } = render(<GoonPanel />)
      fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

      press(container.querySelector('button[aria-label="Attack the current foe"]')!)

      const dissolve = container.querySelector('[data-testid="gacha-dissolve"]') as HTMLElement
      expect(dissolve).toBeTruthy()
      // No fade-out / opacity-0 class on the picture itself.
      expect(dissolve.className).not.toMatch(/gg-gacha-ko/)
      expect(dissolve.className).not.toMatch(/opacity-0/)

      // Advance PAST the old 150ms fade-out point: the picture is still mounted
      // (same node) and the reveal still owns the stage.
      act(() => {
        vi.advanceTimersByTime(200)
      })
      expect(container.querySelector('[data-testid="gacha-dissolve"]')).toBe(dissolve)
      expect(screen.getByTestId('gacha-reveal')).toBeTruthy()

      // No stray float outside the reveal slot while the stamp is up.
      expect(container.querySelector('[data-testid="goon-float"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('holds the drained foe until the replacement decodes, then commits', async () => {
    useGame.setState({
      viewMode: '1x1',
      current: post('held-foe'),
      queue: [post('next-foe')],
      foeHp: 1,
      foeMaxHp: 100,
      imageReady: true,
      gallery: [],
      defeated: 0,
      clicks: 0,
    } as never)
    mocks.cachedImageFor.mockImplementation((u) =>
      u.includes('held-foe') ? 'gmcache://held' : undefined,
    )
    mocks.resolveImage.mockImplementation(async (u) =>
      u.includes('held-foe') ? 'gmcache://held' : 'gmcache://next',
    )
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    press(container.querySelector('button[aria-label="Attack the current foe"]')!)

    // Scoring landed, but the picture is still the drained foe.
    expect(useGame.getState().defeated).toBe(1)
    expect(useGame.getState().current?.id).toBe('held-foe')
    expect(useGame.getState().pendingNext?.current?.id).toBe('next-foe')
    await waitFor(() => expect(useGame.getState().pendingNext).toBeNull())
    expect(useGame.getState().current?.id).toBe('next-foe')
  })

  it('a decode failure still advances — the player is never stranded on the dead foe', async () => {
    useGame.setState({
      viewMode: '1x1',
      current: post('doomed-foe'),
      queue: [post('next-foe')],
      foeHp: 1,
      foeMaxHp: 100,
      imageReady: true,
      clicks: 0,
    } as never)
    // Stage bytes resolve so the foe is live; the NEXT foe's decode fails.
    mocks.cachedImageFor.mockImplementation((u) =>
      u.includes('doomed-foe') ? 'gmcache://doomed' : undefined,
    )
    mocks.resolveImage.mockImplementation(async (u) =>
      u.includes('doomed-foe') ? 'gmcache://doomed' : Promise.reject(new Error('no bytes')),
    )
    const { container } = render(<GoonPanel />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    press(container.querySelector('button[aria-label="Attack the current foe"]')!)
    expect(useGame.getState().current?.id).toBe('doomed-foe')
    await waitFor(() => expect(useGame.getState().pendingNext).toBeNull())
    // Advance to the next foe; its own byte ladder decides what to show.
    expect(useGame.getState().current?.id).toBe('next-foe')
  })
})

describe('GoonPanel mint hook', () => {
  const drop: CardDrop = { rarity: 'Diamond', frame: 'holo', name: 'Diamond Holo Find' }
  beforeEach(() => {
    dropRoll.rollCardDrop.mockReset()
    dropRoll.rollCardDrop.mockReturnValue(null)
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
    useGame.setState({
      viewMode: '1x1',
      current: post('mint-foe'),
      foeHp: 1,
      foeMaxHp: 100,
      foeClicks: 0,
      grid: [],
      clicks: 0,
      crits: 0,
      points: 0,
      shards: 0,
      gallery: [],
      tags: [],
      userExcludes: [],
      pendingDrops: [],
      feedOffline: false,
      fetching: false,
      queue: [],
      defeated: 0,
      imageReady: true,
      pendingNext: null,
    } as never)
  })

  it('rolls once per KO and mints one ticket carrying the drop, with a unique id', () => {
    dropRoll.rollCardDrop.mockReturnValue(drop)
    const onMint = vi.fn()
    const onKo = vi.fn()
    const { container } = render(<GoonPanel onMint={onMint} onKo={onKo} />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    press(container.querySelector('button[aria-label="Attack the current foe"]')!)

    expect(dropRoll.rollCardDrop).toHaveBeenCalledTimes(1)
    expect(onMint).toHaveBeenCalledTimes(1)
    const ticket = onMint.mock.calls[0][0]
    expect(ticket.id).toBe('mint-foe:1')
    expect(ticket.rarity).toBe('Diamond')
    expect(ticket.source).toBe('https://cdn.test/mint-foe.jpg')
    expect(ticket.drop).toEqual(drop)
    // The reward toast keeps the foe's OWN pre-KO tier, not the card's rarity.
    expect(screen.getByTestId('gacha-reveal').textContent).toMatch(/Common|Copper|Silver|Gold|Diamond/)
    // A minted card resets the dry streak in the shell (nextDryKos(d, true)).
    expect(onKo).toHaveBeenCalledWith(true)
  })

  it('never mints when the roll misses, but still reports the dry KO', () => {
    dropRoll.rollCardDrop.mockReturnValue(null)
    const onMint = vi.fn()
    const onKo = vi.fn()
    const { container } = render(<GoonPanel onMint={onMint} onKo={onKo} />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    press(container.querySelector('button[aria-label="Attack the current foe"]')!)

    expect(dropRoll.rollCardDrop).toHaveBeenCalledTimes(1)
    expect(onMint).not.toHaveBeenCalled()
    expect(onKo).toHaveBeenCalledWith(false)
  })

  it('does not roll or fire onMint/onKo on a non-KO click', () => {
    dropRoll.rollCardDrop.mockReturnValue(drop)
    useGame.setState({ foeHp: 100 } as never)
    const onMint = vi.fn()
    const onKo = vi.fn()
    const { container } = render(<GoonPanel onMint={onMint} onKo={onKo} />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    press(container.querySelector('button[aria-label="Attack the current foe"]')!)

    expect(dropRoll.rollCardDrop).not.toHaveBeenCalled()
    expect(onMint).not.toHaveBeenCalled()
    expect(onKo).not.toHaveBeenCalled()
  })

  it('rolls once per KO in the grid and mints one ticket keyed by the click counter', () => {
    dropRoll.rollCardDrop.mockReturnValue(drop)
    useGame.setState({
      viewMode: '1x2',
      grid: [cell('g1', 1, 100), cell('g2', 100, 100)],
      current: post('mint-foe'),
    } as never)
    const onMint = vi.fn()
    const onKo = vi.fn()
    render(<GoonPanel onMint={onMint} onKo={onKo} />)

    fireEvent.click(screen.getByRole('button', { name: /Foe 1:/ }))

    expect(dropRoll.rollCardDrop).toHaveBeenCalledTimes(1)
    expect(onMint).toHaveBeenCalledTimes(1)
    // clicks starts at 0, so the first KO's id is `g1:1` (clicks + 1).
    expect(onMint).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1:1', rarity: 'Diamond', drop }))
    expect(onKo).toHaveBeenCalledWith(true)
  })

  it('reports a dry grid KO when the roll misses', () => {
    dropRoll.rollCardDrop.mockReturnValue(null)
    useGame.setState({
      viewMode: '1x2',
      grid: [cell('g1', 1, 100), cell('g2', 100, 100)],
      current: post('mint-foe'),
    } as never)
    const onMint = vi.fn()
    const onKo = vi.fn()
    render(<GoonPanel onMint={onMint} onKo={onKo} />)

    fireEvent.click(screen.getByRole('button', { name: /Foe 1:/ }))

    expect(dropRoll.rollCardDrop).toHaveBeenCalledTimes(1)
    expect(onMint).not.toHaveBeenCalled()
    expect(onKo).toHaveBeenCalledWith(false)
  })

  it('gives Undo + KO of the same square a fresh ticket id (no collision)', () => {
    dropRoll.rollCardDrop.mockReturnValue(drop)
    // A full queue keeps the board topped up so no async refill races the test.
    useGame.setState({
      viewMode: '1x2',
      grid: [cell('g1', 1, 100), cell('g2', 100, 100)],
      queue: [post('q1'), post('q2')],
      current: post('mint-foe'),
      clicks: 0,
    } as never)
    const onMint = vi.fn()
    const { container } = render(<GoonPanel onMint={onMint} />)

    fireEvent.click(screen.getByRole('button', { name: /Foe 1:/ }))
    // Undo brings the SAME foe back at index 0 (as undoGrid would).
    act(() => {
      useGame.setState({
        grid: [cell('g1', 1, 100), cell('g2', 100, 100)],
        queue: [post('q1'), post('q2')],
        pendingNext: null, // undone before the next KO — nothing held
      } as never)
    })
    fireEvent.click(screen.getByRole('button', { name: /Foe 1:/ }))

    const ids = onMint.mock.calls.map((c) => c[0].id as string)
    expect(ids).toEqual(['g1:1', 'g1:2'])
    expect(new Set(ids).size).toBe(2)
    expect(container).toBeTruthy()
  })

  it('still mints exactly once under prefers-reduced-motion', () => {
    // Every other mint test stubs matchMedia to false; the roll must fire once
    // even when motion is reduced (only the visuals are suppressed).
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
    dropRoll.rollCardDrop.mockReturnValue(drop)
    const onMint = vi.fn()
    const { container } = render(<GoonPanel onMint={onMint} />)
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)

    press(container.querySelector('button[aria-label="Attack the current foe"]')!)

    expect(onMint).toHaveBeenCalledTimes(1)
  })
})

describe('GoonPanel stage contract', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
    useGame.setState({
      viewMode: '1x1',
      current: post('shell-foe'),
      foeHp: 50,
      foeMaxHp: 100,
      foeClicks: 0,
      grid: [],
      imageReady: true,
      points: 3218,
      shards: 983,
      gallery: [],
      tags: [],
      userExcludes: [],
      pendingDrops: [],
      feedOffline: false,
      fetching: false,
      queue: [],
      clicks: 0,
      crits: 0,
      defeated: 0,
      pendingNext: null,
    } as never)
  })

  // The picture is the hero: it is shown WHOLE with object-contain, never
  // cropped to fill the fixed column.
  it('shows the whole 1x1 picture with object-contain, never cover', () => {
    const { container } = render(<GoonPanel />)
    const img = container.querySelector('img[alt="goon feed"]')!
    expect(img.className).toMatch(/object-contain/)
    expect(img.className).not.toMatch(/object-cover/)
    // Contain is unconditional: there is no fit state/prop left to flip it.
    const cssPath = [
      resolve(process.cwd(), 'src/ui/clicker.css'),
      resolve(process.cwd(), 'apps/desktop/src/ui/clicker.css'),
    ].find((p) => existsSync(p))
    expect(cssPath, 'clicker.css must resolve from the workspace or repo root').toBeTruthy()
    const css = readFileSync(cssPath!, 'utf8')
    expect(css).toMatch(/\.stage-media\s*>\s*:is\(img,\s*video\)\s*\{[^}]*object-fit:\s*contain/s)
    expect(css).not.toMatch(/object-fit:\s*cover/)
  })

  it('emits a single-row stage with the HP hairline inside the media', () => {
    const { container } = render(<GoonPanel />)
    const stage = container.querySelector('.stage')!
    const media = stage.querySelector('.stage-media') as HTMLElement
    expect(stage.tagName).toBe('SECTION')
    // ONE row: the media owns the whole stage; HP is painted inside it.
    expect(Array.from(stage.children)).toEqual([media])
    expect(container.querySelector('.stage-hp')).toBeNull()
    const overlay = media.querySelector('[data-testid="hp-overlay"]') as HTMLElement
    expect(media).toContainElement(overlay)
    expect(overlay.querySelector('[data-testid="hp-hairline-fill"]')).toBeTruthy()
    expect(overlay.querySelector('[data-testid="hp-readout"]')!.textContent).toMatch(/^\d+%$/)
    // Layout lives in clicker.css's grid, never in Tailwind flex utilities.
    // A `flex` on the stage used to beat the grid on CSS order and starve the
    // picture; `h-full`/`flex-1` on the media did the same.
    const stageCls = stage.getAttribute('class') ?? ''
    expect(stageCls).not.toMatch(/\bflex(?:-col|-row|-1|-auto)?\b/)
    expect(stageCls).not.toMatch(/\bh-full\b/)
    const mediaCls = media.getAttribute('class') ?? ''
    expect(mediaCls).not.toMatch(/\bflex-1\b|\bh-full\b/)
    // No frame, no padding, no border, no radius on the stage or the media.
    for (const el of [stage, media]) {
      const cls = el.getAttribute('class') ?? ''
      expect(cls).not.toMatch(/p-\d|px-\d|py-\d|rounded|border/)
    }
  })

  it('pins one full-height media row with no HP track in clicker.css', () => {
    const cssPath = [
      resolve(process.cwd(), 'src/ui/clicker.css'),
      resolve(process.cwd(), 'apps/desktop/src/ui/clicker.css'),
    ].find((p) => existsSync(p))
    expect(cssPath, 'clicker.css must resolve from the workspace or repo root').toBeTruthy()
    const css = readFileSync(cssPath!, 'utf8')
    // Both the shell wrapper and the panel own ONE track: no second row exists.
    expect(css).toMatch(/\.stage\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)\s*;/s)
    expect(css).not.toMatch(/grid-template-rows:\s*minmax\(0,\s*1fr\)\s+24px/)
    expect(css).not.toMatch(/\.stage-hp\s*\{/)
    expect(css).not.toMatch(/height:\s*24px/)
    expect(css).toMatch(/\.clicker\s*>\s*\.stage\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)\s*;/s)
  })

  it('imports clicker.css only once — grid-animations.css is keyframes only', () => {
    const animPath = [
      resolve(process.cwd(), 'src/ui/grid-animations.css'),
      resolve(process.cwd(), 'apps/desktop/src/ui/grid-animations.css'),
    ].find((p) => existsSync(p))
    expect(animPath, 'grid-animations.css must resolve from the workspace or repo root').toBeTruthy()
    const anim = readFileSync(animPath!, 'utf8')
    expect(anim).not.toMatch(/@import\s+["']\.\/clicker\.css["']/)
    expect(anim).toMatch(/@keyframes\s+gg-/)
  })

  it('uses SOLID canvas surfaces on the clicker, sidebar and stage — no glass', () => {
    const cssPath = [
      resolve(process.cwd(), 'src/ui/clicker.css'),
      resolve(process.cwd(), 'apps/desktop/src/ui/clicker.css'),
    ].find((p) => existsSync(p))
    expect(cssPath, 'clicker.css must resolve from the workspace or repo root').toBeTruthy()
    const css = readFileSync(cssPath!, 'utf8')
    const rules = [
      css.match(/\.clicker\s*\{[^}]*\}/s)?.[0] ?? '',
      css.match(/\.sidebar\s*\{[^}]*\}/s)?.[0] ?? '',
      css.match(/\.stage-media\s*\{[^}]*\}/s)?.[0] ?? '',
    ]
    // The alpha-driven raised tier drops to 0.35 when the player lowers opacity,
    // so a wallpaper bleeds through it. Every big clicker surface is SOLID.
    for (const rule of rules) {
      expect(rule).toMatch(/background:\s*var\(--color-surface-canvas\)/)
      expect(rule).not.toMatch(/background:[^;]*(?:rgba|surface-raised|color-glass|black|transparent)/i)
    }
    expect(css).not.toMatch(/rgba\s*\(|panel-alpha|glass|backdrop/i)
    const { container } = render(<GoonPanel />)
    const mediaCls = container.querySelector('.stage-media')!.getAttribute('class') ?? ''
    expect(mediaCls).not.toMatch(/\bbg-(?:black|transparent|glass-\w+)\b/)
    expect(mediaCls).not.toMatch(/backdrop-blur/)
  })

  it('draws the HP as a colored 2px on-media hairline with a MONO readout', () => {
    const { container } = render(<GoonPanel />)
    const overlay = screen.getByTestId('hp-overlay')
    expect(overlay.className).toContain('pointer-events-none')
    expect(overlay.className).toContain('absolute')
    expect(container.querySelector('.stage-media')).toContainElement(overlay)
    const track = screen.getByTestId('hp-hairline')
    expect(track.className).toContain('h-0.5')
    expect(track.className).toContain('w-full')
    const fill = screen.getByTestId('hp-hairline-fill') as HTMLElement
    // Colored via a theme token, never a raw hex or a one-off palette colour.
    expect(fill.className).toContain('bg-success')
    expect(fill.className).not.toMatch(/bg-retro-accent|bg-pink|bg-emerald-500|#/)
    // Grows via a composited scaleX, never a width change that relayouts.
    expect(fill.style.transform).toBe('scaleX(0.5)')
    expect(fill.style.width).toBe('')
    const readout = screen.getByTestId('hp-readout')
    expect(readout.className).toContain('font-mono')
    expect(readout.className).toContain('tabular-nums')
    expect(readout.className).toContain('bg-surface-canvas') // SOLID on-media chip
    expect(readout.className).not.toContain('bg-black/60')
    expect(readout.textContent).toBe('50%')
    // Low HP flips to the warning token — no new colour, no new bar.
    act(() => { useGame.setState({ foeHp: 20 } as never) })
    expect(screen.getByTestId('hp-hairline-fill').className).toContain('bg-warning')
  })

  it('animates the HP fill with a composited scaleX and a reduced-motion guard', () => {
    const cssPath = [
      resolve(process.cwd(), 'src/ui/clicker.css'),
      resolve(process.cwd(), 'apps/desktop/src/ui/clicker.css'),
    ].find((p) => existsSync(p))
    expect(cssPath, 'clicker.css must resolve from the workspace or repo root').toBeTruthy()
    const css = readFileSync(cssPath!, 'utf8')
    const fillRule = css.match(/\.hp-hairline-fill\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(fillRule).toMatch(/transform-origin:\s*left/)
    expect(fillRule).toMatch(/transition:\s*transform 160ms ease-out/)
    expect(fillRule).not.toMatch(/transition:\s*width/i)
    // One-shot damage pulse: opacity/scaleY only, 160ms, never an infinite loop.
    expect(css).toMatch(/@keyframes gg-hp-pulse-a\s*\{[^}]*scaleY/)
    expect(css).toMatch(/@keyframes gg-hp-pulse-b\s*\{[^}]*scaleY/)
    expect(css).toMatch(/\.hp-pulse-a\s*\{[^}]*animation:\s*gg-hp-pulse-a 160ms/)
    expect(css).toMatch(/\.hp-pulse-b\s*\{[^}]*animation:\s*gg-hp-pulse-b 160ms/)
    expect(css).not.toMatch(/gg-hp-pulse[\s\S]*?infinite/)
    // Reduced motion disables BOTH the transition and the pulse.
    const reduced = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/s)?.[1] ?? ''
    expect(reduced).toMatch(/\.hp-hairline-fill\s*\{\s*transition:\s*none;?\s*\}/)
    expect(reduced).toMatch(/\.hp-pulse-a,\s*\.hp-pulse-b\s*\{\s*animation:\s*none;?\s*\}/)
  })

  it('throbs the hairline once per damaging hit, alternating without a remount', () => {
    // A huge pool keeps the foe alive across two presses so the hairline stays
    // mounted (the store's power can be large from earlier tests).
    seedSingle(1e9, 1e9)
    const { container } = render(<GoonPanel />)
    // jsdom never decodes images; fire the load the browser would so scoring
    // (and therefore the HP change the pulse is keyed to) is unlocked.
    fireEvent.load(container.querySelector('img[alt="goon feed"]')!)
    const fill = screen.getByTestId('hp-hairline-fill')
    expect(screen.getByTestId('hp-hairline-fill').parentElement!.className).not.toMatch(/hp-pulse-/)

    const attack = container.querySelector('button[aria-label="Attack the current foe"]')!
    press(attack)
    expect(useGame.getState().clicks).toBeGreaterThan(0)
    const first = screen.getByTestId('hp-hairline-fill').parentElement!.className
    expect(first).toMatch(/hp-pulse-[ab]/)
    // A second hit alternates the animation NAME, restarting it in place — the
    // fill node stays put so its transform transition is never discarded.
    press(attack)
    expect(screen.getByTestId('hp-hairline-fill').parentElement!.className).not.toBe(first)
    expect(screen.getByTestId('hp-hairline-fill')).toBe(fill)
  })

  it('puts a 32px prev on the LEFT edge and a 32px next on the RIGHT edge', () => {
    const { container } = render(<GoonPanel />)
    const media = container.querySelector('.stage-media')!
    const prev = screen.getByLabelText('Previous image')
    const next = screen.getByLabelText('Next image')
    expect(media).toContainElement(prev)
    expect(media).toContainElement(next)
    // The CSS selectors are `.stage-nav.prev` / `.stage-nav.next`, so the JSX
    // must carry the `prev`/`next` tokens — `stage-prev`/`stage-next` never
    // matched and both arrows stacked at the left edge.
    expect(prev.className.split(/\s+/)).toContain('stage-nav')
    expect(prev.className.split(/\s+/)).toContain('prev')
    expect(prev.className.split(/\s+/)).toContain('size-8')
    expect(prev.className).not.toMatch(/stage-prev/)
    expect(next.className.split(/\s+/)).toContain('stage-nav')
    expect(next.className.split(/\s+/)).toContain('next')
    expect(next.className.split(/\s+/)).toContain('size-8')
    expect(next.className).not.toMatch(/stage-next/)
    // The two selectors must actually pin opposite edges in clicker.css.
    const cssPath = [
      resolve(process.cwd(), 'src/ui/clicker.css'),
      resolve(process.cwd(), 'apps/desktop/src/ui/clicker.css'),
    ].find((p) => existsSync(p))
    expect(cssPath, 'clicker.css must resolve from the workspace or repo root').toBeTruthy()
    const css = readFileSync(cssPath!, 'utf8')
    expect(css).toMatch(/\.stage-nav\.prev\s*\{[^}]*left:\s*8px[^}]*\}/s)
    expect(css).toMatch(/\.stage-nav\.next\s*\{[^}]*right:\s*8px[^}]*\}/s)
    // 32px glyph button with a 44px invisible tap target; hidden until hover/focus.
    expect(css).toMatch(/\.stage-nav\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/s)
    expect(css).toMatch(/\.stage-nav::after\s*\{[^}]*width:\s*var\(--tap-target\)[^}]*height:\s*var\(--tap-target\)/s)
    expect(css).toMatch(/\.stage-nav\s*\{[^}]*opacity:\s*0/s)
    expect(css).toMatch(/\.stage-nav:hover[\s\S]*?opacity:\s*1/)
    // Phosphor icons, never unicode glyphs.
    expect(prev.querySelector('svg')).toBeTruthy()
    expect(next.querySelector('svg')).toBeTruthy()
    expect((prev.textContent ?? '') + (next.textContent ?? '')).toBe('')
  })

  it('navigates with the overlay buttons without a footer row', () => {
    useGame.setState({ past: [post('past-foe')] } as never)
    render(<GoonPanel />)
    expect(screen.queryByTestId('clicker-buy-row')).toBeNull()
    fireEvent.click(screen.getByLabelText('Previous image'))
    expect(useGame.getState().current?.id).toBe('past-foe')
  })

  it('renders no chips, ban picker, drop tray or duplicated counter cluster in the stage', () => {
    useGame.setState({ dryKos: 7, points: 200 } as never)
    const { container } = render(<GoonPanel dryKos={7} />)
    for (const id of [
      'counter-cluster',
      'goon-icon-row',
      'clicker-buy-row',
      'foe-name',
      'foe-rarity',
      'current-tag',
      'redeem-shards',
    ]) {
      expect(screen.queryByTestId(id)).toBeNull()
    }
    expect(screen.queryByLabelText('Ban tags from this image')).toBeNull()
    expect(container.textContent).not.toContain('983 shards')
    expect(container.textContent).not.toContain('dry 7')
    // One HUD, one cap row — never a second stat/cap surface.
    expect(screen.getAllByTestId('clicker-hud')).toHaveLength(1)
    expect(screen.getAllByTestId('cap-row')).toHaveLength(1)
  })

  it('uses opaque surfaces only — no glass fills and no backdrop blur', () => {
    const { container } = render(<GoonPanel />)
    const names = Array.from(container.querySelectorAll('[class]'))
      .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    expect(names.some((name) => name.startsWith('bg-glass-'))).toBe(false)
    expect(names.some((name) => name.includes('backdrop-blur'))).toBe(false)
  })

  it('keeps the stage a fixed box that never takes its size from the picture', () => {
    const { container } = render(<GoonPanel />)
    const stage = container.querySelector('.stage') as HTMLElement
    const media = container.querySelector('.stage-media') as HTMLElement
    // Both sizes come from clicker.css's grid, not from utility classes.
    expect(stage.className).not.toMatch(/\bflex\b|\bflex-col\b|\bflex-1\b/)
    expect(media.className).toMatch(/w-full/)
    expect(media.className).not.toMatch(/\bh-full\b|\bflex-1\b|\baspect-/)
    expect(media.getAttribute('style')).toBeNull()
  })

  // The fit control was fake: `data-fit` had no CSS rule and contain was
  // unconditional. There is no fit prop, no data-fit and no fit state left.
  it('exposes no fit prop or data-fit attribute — contain is unconditional', () => {
    const srcPath = [
      resolve(process.cwd(), 'src/ui/GoonPanel.tsx'),
      resolve(process.cwd(), 'apps/desktop/src/ui/GoonPanel.tsx'),
    ].find((p) => existsSync(p))
    expect(srcPath, 'GoonPanel.tsx must resolve from the workspace or repo root').toBeTruthy()
    const src = readFileSync(srcPath!, 'utf8')
    expect(src).not.toMatch(/\bfit\??:\s*boolean/)
    expect(src).not.toMatch(/\bdata-fit\b/)

    const { container } = render(<GoonPanel />)
    const stage = container.querySelector('.stage')!
    expect(stage.hasAttribute('data-fit')).toBe(false)
    expect(screen.getByLabelText('Attack the current foe')).toBeTruthy()
    const img = container.querySelector('img[alt="goon feed"]')!
    expect(img.className).toMatch(/object-contain/)
    expect(img.className).not.toMatch(/object-cover/)
  })

  it('honours the controlled blurMedia prop on the stage media', () => {
    const { container, rerender } = render(<GoonPanel blurMedia />)
    expect(container.querySelector('img[alt="goon feed"]')!.className).toMatch(/blur-sm/)
    rerender(<GoonPanel blurMedia={false} />)
    expect(container.querySelector('img[alt="goon feed"]')!.className).not.toMatch(/blur-sm/)
  })

  it('honours the controlled motionMuted prop on a motion foe', () => {
    useGame.setState({ current: post('mute-foe', 'video') } as never)
    const { container, rerender } = render(<GoonPanel motionMuted={false} />)
    expect(container.querySelector('video')!.muted).toBe(false)
    rerender(<GoonPanel motionMuted />)
    expect(container.querySelector('video')!.muted).toBe(true)
  })
})

describe('GoonPanel failed-picture recovery', () => {
  const seedBroken = () => {
    useGame.setState({
      viewMode: '1x1',
      current: post('broken'),
      queue: [],
      foeHp: 100,
      foeMaxHp: 100,
      feedOffline: false,
      feedEmptyFresh: false,
      fetching: false,
      imageReady: true,
      // Owned tag: the auto-fetch keeps this foe instead of forcing offline.
      tags: [{ name: 'gangbang', level: 1, base: 10, income: 1, weight: 1 }],
    } as never)
  }

  // A failed URL used to stay failed for the whole session, so a back-arrow or
  // an exhausted pool that re-served it showed the offline strip with no attack.
  it('a failed URL is retried when a different foe takes the stage', () => {
    seedBroken()
    const { container } = render(<GoonPanel />)
    const img = container.querySelector('img[alt="goon feed"]')!
    // First error falls back to the preview; the second marks the foe broken.
    fireEvent.error(img)
    fireEvent.error(img)
    expect(screen.queryByLabelText('Attack the current foe')).toBeNull()

    act(() => {
      useGame.setState({ current: post('fresh'), foeHp: 100, foeMaxHp: 100, feedOffline: false } as never)
    })
    expect(screen.getByLabelText('Attack the current foe')).toBeTruthy()
  })

  it('Retry re-enables the attack on the same foe instead of pinning it offline', () => {
    seedBroken()
    const { container } = render(<GoonPanel />)
    const img = container.querySelector('img[alt="goon feed"]')!
    fireEvent.error(img)
    fireEvent.error(img)
    expect(screen.queryByLabelText('Attack the current foe')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.getByLabelText('Attack the current foe')).toBeTruthy()
  })
})
