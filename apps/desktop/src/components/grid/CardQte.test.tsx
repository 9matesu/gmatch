// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import CardQte from './CardQte'
import type { MintTicket } from '../../game/mint'

const mocks = vi.hoisted(() => ({
  cachedImageFor: vi.fn<(url: string) => string | undefined>(() => undefined),
  reduceMotion: false,
}))

vi.mock('../../services/imageCache', () => ({ cachedImageFor: mocks.cachedImageFor }))
// The QTE reuses the Cards-tab component; the light stand-in records the props
// that prove frame/rarity/art/3D come from GameCard and not a cloned skin.
vi.mock('../cards/GameCard', () => ({
  GameCard: (p: {
    src?: string | null
    name?: string | null
    frame?: string
    rarity?: { label: string }
    interactive?: boolean
    clicker?: boolean
  }) => (
    <div
      data-testid="shared-game-card"
      data-src={p.src ?? ''}
      data-name={p.name ?? ''}
      data-frame={p.frame ?? ''}
      data-rarity={p.rarity?.label ?? ''}
      data-interactive={String(p.interactive)}
      data-clicker={String(p.clicker)}
    />
  ),
}))

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  mocks.reduceMotion = false
  mocks.cachedImageFor.mockReset()
  mocks.cachedImageFor.mockReturnValue(undefined)
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation(() => ({
    get matches() { return mocks.reduceMotion },
    addEventListener: () => {},
    removeEventListener: () => {},
  })))
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number)
})

const ticket = (id: string, rarity = 'Gold', withDrop = false): MintTicket => ({
  id,
  rarity: rarity as MintTicket['rarity'],
  source: `https://img.test/${id}.jpg`,
  ...(withDrop
    ? { drop: { rarity: 'Diamond' as const, frame: 'holo' as const, name: 'Diamond Holo Find' } }
    : {}),
})

const handlers = () => ({
  onAccept: vi.fn(),
  onEdit: vi.fn(),
  onDecline: vi.fn(),
  onExpire: vi.fn(),
})

describe('CardQte', () => {
  it('shows at most one ticket at a time with a MONO +N queue counter', () => {
    const h = handlers()
    render(<CardQte tickets={[ticket('a'), ticket('b'), ticket('c')]} {...h} />)

    expect(screen.getAllByTestId('card-qte-panel')).toHaveLength(1)
    expect(screen.getByTestId('qte-queue')).toHaveTextContent('+2')
  })

  it('expires after five seconds: free decline plus the honest callback, once only', () => {
    vi.useFakeTimers()
    let clock = 0
    const now = () => clock
    const h = handlers()
    const t = ticket('a')
    render(<CardQte tickets={[t]} {...h} now={now} />)

    expect(h.onDecline).not.toHaveBeenCalled()
    act(() => {
      clock = 5000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).toHaveBeenCalledTimes(1)
    expect(h.onDecline).toHaveBeenCalledWith(t)
    expect(h.onExpire).toHaveBeenCalledTimes(1)
    expect(h.onExpire).toHaveBeenCalledWith(t)

    act(() => {
      clock = 9000
      vi.advanceTimersByTime(1000)
    })
    expect(h.onDecline).toHaveBeenCalledTimes(1)
    expect(h.onExpire).toHaveBeenCalledTimes(1)
  })

  it('never expires a ticket whose Accept forge or Edit is in flight, then resumes the remaining window', () => {
    vi.useFakeTimers()
    let clock = 0
    const now = () => clock
    const h = handlers()
    const t = ticket('a')
    const { rerender } = render(
      <CardQte tickets={[t]} {...h} now={now} pendingIds={['a']} />,
    )

    act(() => {
      clock = 9000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).not.toHaveBeenCalled()
    expect(h.onExpire).not.toHaveBeenCalled()
    expect(screen.getByTestId('qte-countdown')).toHaveTextContent('5s')

    rerender(<CardQte tickets={[t]} {...h} now={now} pendingIds={[]} />)
    act(() => {
      clock = 13000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).not.toHaveBeenCalled()
    act(() => {
      clock = 14000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).toHaveBeenCalledTimes(1)
    expect(h.onDecline).toHaveBeenCalledWith(t)
    expect(h.onExpire).toHaveBeenCalledTimes(1)
  })

  it('restarts the window when the ticket changes and does not expire the old one', () => {
    vi.useFakeTimers()
    let clock = 0
    const now = () => clock
    const h = handlers()
    const a = ticket('a')
    const b = ticket('b')
    const { rerender } = render(<CardQte tickets={[a]} {...h} now={now} />)

    act(() => {
      clock = 4000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).not.toHaveBeenCalled()

    rerender(<CardQte tickets={[b]} {...h} now={now} />)
    act(() => {
      clock = 8000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).not.toHaveBeenCalled()

    act(() => {
      clock = 13000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).toHaveBeenCalledTimes(1)
    expect(h.onDecline).toHaveBeenCalledWith(b)
    expect(h.onExpire).toHaveBeenCalledWith(b)
  })

  it('offers exactly three labelled actions and forwards the current ticket', () => {
    const h = handlers()
    const t = ticket('a')
    render(<CardQte tickets={[t]} {...h} />)

    fireEvent.click(screen.getByTestId('qte-accept'))
    fireEvent.click(screen.getByTestId('qte-edit'))
    fireEvent.click(screen.getByTestId('qte-decline'))

    for (const [id, fn] of [['qte-accept', h.onAccept], ['qte-edit', h.onEdit], ['qte-decline', h.onDecline]] as const) {
      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith(t)
      expect(screen.getByTestId(id).textContent).toBeTruthy()
    }
  })

  it('is ONE centered modal portaled to the body — not a sidebar popup', () => {
    render(<CardQte tickets={[ticket('a')]} {...handlers()} />)
    const layer = screen.getByTestId('card-qte')
    const panel = screen.getByTestId('card-qte-panel')

    expect(document.body).toContainElement(layer)
    expect(layer).toHaveAttribute('role', 'dialog')
    expect(layer).toHaveAttribute('aria-modal', 'true')
    expect(layer.className).toContain('fixed')
    expect(layer.className).toContain('items-center')
    expect(layer.className).toContain('justify-center')
    expect(layer).toContainElement(panel)
    expect(within(panel).getByRole('heading', { name: 'Card found' })).toBeTruthy()
    expect(panel.className).toContain('overscroll-contain')
  })

  it('renders the actual card through the shared GameCard, including holo frame and 3D tilt', () => {
    mocks.cachedImageFor.mockImplementation((url) => url.includes('a.jpg') ? 'gmcache://a' : undefined)
    render(<CardQte tickets={[ticket('a', 'Gold', true)]} {...handlers()} />)
    const card = screen.getByTestId('shared-game-card')
    expect(card).toHaveAttribute('data-frame', 'holo')
    expect(card).toHaveAttribute('data-rarity', 'Diamond')
    expect(card).toHaveAttribute('data-src', 'gmcache://a')
    expect(card).toHaveAttribute('data-name', 'Diamond Holo Find')
    expect(card).toHaveAttribute('data-interactive', 'true')
    expect(card).toHaveAttribute('data-clicker', 'true')
    expect(screen.getByTestId('qte-drop-rate')).toHaveTextContent('Drop 20%')
  })

  it('prints the odds and uses no emoji', () => {
    const { container } = render(<CardQte tickets={[ticket('a')]} {...handlers()} />)
    expect(screen.getByTestId('qte-drop-rate')).toHaveTextContent('Drop 20%')
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
  })

  it('Escape and a scrim click both decline, restoring focus to the trigger', async () => {
    const h = handlers()
    const trigger = document.createElement('button')
    trigger.textContent = 'stage'
    document.body.appendChild(trigger)
    trigger.focus()

    const { rerender } = render(<CardQte tickets={[ticket('a')]} {...h} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(h.onDecline).toHaveBeenCalledWith(ticket('a'))

    const dialog = screen.getByTestId('card-qte')
    fireEvent.click(dialog)
    expect(h.onDecline).toHaveBeenCalledTimes(2)

    rerender(<CardQte tickets={[]} {...h} />)
    await waitFor(() => expect(trigger).toHaveFocus())
    trigger.remove()
  })

  it('does not let a dialog above the QTE own its Escape', () => {
    const h = handlers()
    const above = document.createElement('div')
    above.setAttribute('role', 'dialog')
    document.body.appendChild(above)
    render(<CardQte tickets={[ticket('a')]} {...h} />)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(h.onDecline).not.toHaveBeenCalled()
    above.remove()
  })

  it('disables all three actions while the ticket is in flight', () => {
    render(<CardQte tickets={[ticket('a')]} {...handlers()} pendingIds={['a']} />)
    expect(screen.getByTestId('qte-accept')).toBeDisabled()
    expect(screen.getByTestId('qte-decline')).toBeDisabled()
    expect(screen.getByTestId('qte-edit')).toBeDisabled()
  })

  it('drops the pop animation and card tilt under prefers-reduced-motion', () => {
    mocks.reduceMotion = true
    render(<CardQte tickets={[ticket('a')]} {...handlers()} />)
    expect(screen.getByTestId('card-qte-panel').className).not.toContain('animate-orbit-pop')
    expect(screen.getByTestId('shared-game-card')).toHaveAttribute('data-interactive', 'false')
  })

  it('mounts nothing when the queue is empty', () => {
    const { container } = render(<CardQte tickets={[]} {...handlers()} />)
    expect(container.innerHTML).toBe('')
    expect(document.body.querySelector('[data-testid="card-qte"]')).toBeNull()
  })
})
