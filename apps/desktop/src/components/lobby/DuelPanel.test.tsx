// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DuelPanel } from './DuelPanel'
import { createDuel, playCard } from '../../services/duelEngine'

const card = (id: string, value: number) => ({ id, value, gacha_downloads_count: value } as never)

describe('DuelPanel', () => {
  it('plays the selected card with its real value', () => {
    const onPlayCard = vi.fn()
    let state = createDuel('m1', 'host', 'guest')
    state = playCard(state, 'guest', { ref: 'g', value: 10 }) // guest already played
    render(<DuelPanel
      duels={{ m1: state }}
      selfId="host"
      myCards={[card('c1', 30), card('c2', 70)]}
      onPlayCard={onPlayCard}
      onReveal={vi.fn()}
    />)
    screen.getByRole('button', { name: 'Play card' }).click()
    expect(onPlayCard).toHaveBeenCalledWith('m1', { ref: 'c1', value: 30 })
  })

  it('renders nothing with no duels', () => {
    const { container } = render(<DuelPanel duels={{}} selfId="host" myCards={[]} onPlayCard={vi.fn()} onReveal={vi.fn()} />)
    expect(container.firstChild).toBeNull()
  })
})