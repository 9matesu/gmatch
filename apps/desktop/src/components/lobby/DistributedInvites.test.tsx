// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DistributedInvites } from './DistributedInvites'

const noop = () => {}

describe('DistributedInvites', () => {
  it('renders nothing when there are no invites or matches', () => {
    const { container } = render(<DistributedInvites state={{ incoming: [], outgoing: [] }} matches={[]} onAccept={noop} />)
    expect(container.firstChild).toBeNull()
  })

  it('shows incoming and outgoing distributed invites', () => {
    render(<DistributedInvites
      state={{
        incoming: [{ id: 'i1', from: 'alice', to: 'me', createdAt: 1 }],
        outgoing: [{ id: 'o1', from: 'me', to: 'bob', createdAt: 2 }],
      }}
      matches={[]}
      onAccept={noop}
    />)
    expect(screen.getByText(/challenged you/)).toBeTruthy()
    expect(screen.getByText(/Waiting on/)).toBeTruthy()
  })

  it('accept calls onAccept with the inviter and invite id', () => {
    const onAccept = vi.fn()
    render(<DistributedInvites
      state={{ incoming: [{ id: 'i1', from: 'alice', to: 'me', createdAt: 1 }], outgoing: [] }}
      matches={[]}
      onAccept={onAccept}
    />)
    screen.getByText('Accept').click()
    expect(onAccept).toHaveBeenCalledWith('alice', 'i1')
  })
})