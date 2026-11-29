// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import CardQte from './CardQte'
import type { MintTicket } from '../../game/mint'

afterEach(() => {
  vi.useRealTimers()
})

const ticket = (id: string, rarity = 'Gold'): MintTicket => ({
  id,
  rarity: rarity as MintTicket['rarity'],
  source: `https://img.test/${id}.jpg`,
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

    // A late interval must not discard (or toast) the same ticket twice.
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

    // Well past the 5s deadline: a forging ticket is frozen, not discarded.
    act(() => {
      clock = 9000
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).not.toHaveBeenCalled()
    expect(h.onExpire).not.toHaveBeenCalled()
    expect(screen.getByTestId('qte-countdown')).toHaveTextContent('5s')

    // The in-flight flag clears: the RESTORED window runs, and only then can
    // the honest timeout decline fire — once.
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
      clock = 8000 // 4s into B's fresh window
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).not.toHaveBeenCalled()

    act(() => {
      clock = 13000 // 5s into B's window
      vi.advanceTimersByTime(100)
    })
    expect(h.onDecline).toHaveBeenCalledTimes(1)
    expect(h.onDecline).toHaveBeenCalledWith(b)
    expect(h.onExpire).toHaveBeenCalledWith(b)
  })

  it('offers exactly three actions and forwards the current ticket', () => {
    const h = handlers()
    const t = ticket('a')
    render(<CardQte tickets={[t]} {...h} />)

    fireEvent.click(screen.getByTestId('qte-accept'))
    fireEvent.click(screen.getByTestId('qte-edit'))
    fireEvent.click(screen.getByTestId('qte-decline'))

    expect(h.onAccept).toHaveBeenCalledTimes(1)
    expect(h.onAccept).toHaveBeenCalledWith(t)
    expect(h.onEdit).toHaveBeenCalledTimes(1)
    expect(h.onEdit).toHaveBeenCalledWith(t)
    expect(h.onDecline).toHaveBeenCalledTimes(1)
    expect(h.onDecline).toHaveBeenCalledWith(t)
  })

  it('gives each 32px action a 44px invisible hit box', () => {
    render(<CardQte tickets={[ticket('a')]} {...handlers()} />)
    for (const id of ['qte-accept', 'qte-edit', 'qte-decline']) {
      const button = screen.getByTestId(id)
      expect(button.className).toContain('size-8')
      expect(button.className).toContain('after:-inset-[6px]')
      expect(button).toHaveAttribute('aria-label')
      expect(button.querySelector('svg')).not.toBeNull()
    }
  })

  it('never blocks the stage: the layer passes pointer events through', () => {
    render(<CardQte tickets={[ticket('a')]} {...handlers()} />)
    const layer = screen.getByTestId('card-qte')
    const panel = screen.getByTestId('card-qte-panel')

    expect(layer.className).toContain('pointer-events-none')
    expect(layer.className).not.toContain('inset-0')
    expect(layer.className).not.toContain('bg-black')
    expect(panel.className).toContain('pointer-events-auto')
    expect(layer).toContainElement(panel)
  })

  it('is an opaque popup with printed odds — no glass, no panel alpha, no emoji', () => {
    const { container } = render(<CardQte tickets={[ticket('a')]} {...handlers()} />)
    expect(screen.getByTestId('qte-drop-rate')).toHaveTextContent('Drop 20%')
    const panel = screen.getByTestId('card-qte-panel').className
    expect(panel).toContain('bg-surface-canvas')
    expect(panel).not.toContain('solid-panel')
    expect(panel).not.toContain('glass')
    expect(container.innerHTML).not.toMatch(/bg-glass-|backdrop-blur|bg-black|panel-alpha/)
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
  })

  it('Escape declines the current ticket — the popup is not a modal', () => {
    const h = handlers()
    const t = ticket('a')
    render(<CardQte tickets={[t]} {...h} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(h.onDecline).toHaveBeenCalledWith(t)
  })

  it('disables Accept and Decline while the ticket is in flight', () => {
    render(<CardQte tickets={[ticket('a')]} {...handlers()} pendingIds={['a']} />)
    expect(screen.getByTestId('qte-accept')).toBeDisabled()
    expect(screen.getByTestId('qte-decline')).toBeDisabled()
    expect(screen.getByTestId('qte-edit')).not.toBeDisabled()
  })

  it('mounts nothing when the queue is empty', () => {
    const { container } = render(<CardQte tickets={[]} {...handlers()} />)
    expect(container.innerHTML).toBe('')
  })
})
