// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DistributedInvites } from './DistributedInvites'

describe('DistributedInvites', () => {
  it('renders nothing when there are no invites', () => {
    const { container } = render(<DistributedInvites state={{ incoming: [], outgoing: [] }} />)
    expect(container.firstChild).toBeNull()
  })

  it('shows incoming and outgoing distributed invites', () => {
    render(<DistributedInvites state={{
      incoming: [{ id: 'i1', from: 'alice', to: 'me', createdAt: 1 }],
      outgoing: [{ id: 'o1', from: 'me', to: 'bob', createdAt: 2 }],
    }} />)
    expect(screen.getByText(/challenged you/)).toBeTruthy()
    expect(screen.getByText(/Waiting on/)).toBeTruthy()
  })
})