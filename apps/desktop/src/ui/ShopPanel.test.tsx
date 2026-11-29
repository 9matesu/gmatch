// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ShopPanel, { TagsMini, TagsTab } from './ShopPanel'
import { useGame } from '../game/store'

vi.mock('../services/booru', () => ({
  fetchPosts: vi.fn(async () => ({ posts: [], source: null, ok: false, offline: true })),
}))

describe('ShopPanel category separation tags (REAL / HENTAI)', () => {
  it('renders REAL and HENTAI category tags above all tags', () => {
    useGame.setState({ allowReal: true, allowHentai: true, tags: [] })
    render(<ShopPanel />)

    const realBtn = screen.getByRole('button', { name: /real/i })
    const hentaiBtn = screen.getByRole('button', { name: /hentai/i })
    expect(realBtn).toBeInTheDocument()
    expect(hentaiBtn).toBeInTheDocument()
    expect(screen.getByText('Feed Pool')).toBeInTheDocument()
  })

  it('clicking REAL and HENTAI toggles their active states in the game store', async () => {
    useGame.setState({ allowReal: true, allowHentai: true, tags: [] })
    render(<ShopPanel />)

    const realBtn = screen.getByRole('button', { name: /real/i })
    await userEvent.click(realBtn)
    expect(useGame.getState().allowReal).toBe(false)
    expect(useGame.getState().allowHentai).toBe(true)

    const hentaiBtn = screen.getByRole('button', { name: /hentai/i })
    // With real disabled, clicking hentai should preserve hentai (cannot disable both)
    await userEvent.click(hentaiBtn)
    expect(useGame.getState().allowHentai).toBe(true)

    // Re-enable real
    await userEvent.click(realBtn)
    expect(useGame.getState().allowReal).toBe(true)
  })

  it('keeps the custom tag box a compact single-line field', async () => {
    useGame.setState({ allowReal: true, allowHentai: true, tags: [] })
    render(<ShopPanel />)

    await userEvent.click(screen.getByRole('button', { name: /Add Tag/i }))
    const input = screen.getByLabelText('Search a custom tag')
    expect(input.tagName).toBe('INPUT')
    expect(input.className).toContain('py-1.5')
    expect(input.className).toContain('text-xs')
    expect(input.className).not.toMatch(/\bpy-(2|2\.5|3)\b/)
  })

  it('renders an owned tag as sibling buttons, never a button inside a button', () => {
    useGame.setState({
      allowReal: true,
      allowHentai: true,
      points: 1000,
      tags: [{ name: 'gangbang', level: 1, base: 10, income: 1, weight: 1, selected: true }],
    })
    const { container } = render(<ShopPanel />)

    // The pill is a container with two REAL sibling buttons (the tag action
    // and its delete). Nesting a <button> in a <button> is invalid HTML and
    // React logs a hydration error for it — which the network guard treats as
    // a failure.
    expect(container.querySelector('button button')).toBeNull()
    expect(screen.getByRole('button', { name: 'gangbang' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete gangbang' })).toBeInTheDocument()
  })

  it('keeps market discoveries one layer away until opened', () => {
    useGame.setState({
      allowReal: true,
      allowHentai: true,
      points: 1000,
      tags: [{ name: 'milf', level: 0, base: 10, income: 1, weight: 1 }],
    })
    render(<ShopPanel />)
    const details = screen.getByTestId('tag-market-discoveries') as HTMLDetailsElement
    expect(details.open).toBe(false)
    expect(screen.getByText(/Market Discoveries \(1\)/)).toBeInTheDocument()
    fireEvent.click(screen.getByText(/Market Discoveries \(1\)/))
    expect(details.open).toBe(true)
  })
})

describe('TagsMini is the sidebar\'s one-line tag owner', () => {
  it('shows only the pool selector, active count and Add — no market or custom field', () => {
    useGame.setState({
      allowReal: true,
      allowHentai: true,
      tags: [
        { name: 'milf', level: 1, base: 10, income: 1, weight: 1, selected: true },
        { name: 'cyberpunk', level: 0, base: 10, income: 1, weight: 1 },
      ],
    })
    const { container } = render(<TagsMini onAdd={vi.fn()} />)

    expect(screen.getByRole('button', { name: /^REAL$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^HENTAI$/ })).toBeInTheDocument()
    expect(screen.getByTestId('active-tags-count')).toHaveTextContent('Active Tags (1)')
    expect(screen.getByRole('button', { name: /Add Tag/i })).toBeInTheDocument()
    expect(screen.queryByTestId('tag-market-discoveries')).toBeNull()
    expect(screen.queryByLabelText('Search a custom tag')).toBeNull()
    expect(container.querySelectorAll('button')).toHaveLength(3)
  })

  it('toggles the pools in place and delegates Add to the modal opener', async () => {
    const onAdd = vi.fn()
    useGame.setState({ allowReal: true, allowHentai: true, tags: [] })
    render(<TagsMini onAdd={onAdd} />)

    await userEvent.click(screen.getByRole('button', { name: /^REAL$/ }))
    expect(useGame.getState().allowReal).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: /Add Tag/i }))
    expect(onAdd).toHaveBeenCalledTimes(1)
  })
})

describe('TagsTab is the single owner of the tag panel', () => {
  it('lays out selector → active tags → tag market → custom input with no inner tabs', () => {
    useGame.setState({
      allowReal: true,
      allowHentai: true,
      points: 1000,
      tags: [
        { name: 'milf', level: 1, base: 10, income: 1, weight: 1, selected: true },
        { name: 'cyberpunk', level: 0, base: 10, income: 1, weight: 1 },
      ],
    })
    const { container } = render(<TagsTab />)

    expect(container.querySelector('[role="tablist"]')).toBeNull()
    const real = screen.getByRole('button', { name: /^REAL$/ })
    const hentai = screen.getByRole('button', { name: /^HENTAI$/ })
    const active = screen.getByText(/Active Tags/)
    const market = screen.getByTestId('tag-market-discoveries')
    fireEvent.click(screen.getByRole('button', { name: /Add Tag/i }))
    const input = screen.getByLabelText('Search a custom tag')

    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(real, hentai)).toBe(true)
    expect(follows(hentai, active)).toBe(true)
    expect(follows(active, market)).toBe(true)
    expect(follows(market, input)).toBe(true)
  })
})
