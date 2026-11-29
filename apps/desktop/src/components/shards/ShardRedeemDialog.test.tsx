// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ShardRedeemDialog from './ShardRedeemDialog'
import { useGame } from '../../game/store'
import { getCurrentIdentity } from '../../hooks/useIdentity'
import { redeemShards } from '../../services/shardRedeem'

// Node 22's experimental localStorage global shadows jsdom's, so install a
// real in-memory store that beforeEach can clear between tests.
const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
    removeItem: (k: string) => { mem.delete(k) },
    clear: () => { mem.clear() },
  },
})

vi.mock('../../services/shardRedeem', () => ({ redeemShards: vi.fn() }))
vi.mock('../../hooks/useIdentity', () => ({ getCurrentIdentity: vi.fn(() => ({ orbitId: 'me' })) }))

const redeem = vi.mocked(redeemShards)
const onClose = vi.fn()
const future = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString()

describe('ShardRedeemDialog — the one authorized crossing (SPEC §2)', () => {
  beforeEach(() => {
    // Each test owns its cooldown hint; a previous test's scoped write must
    // not disable the button in the next one.
    localStorage.clear()
    vi.clearAllMocks()
    redeem.mockReset()
    vi.mocked(getCurrentIdentity).mockReturnValue({ orbitId: 'me' } as never)
    useGame.setState({ shards: 5000, toasts: [] } as never)
  })

  it('states the balance, exact rate, both caps and the next eligible time', () => {
    render(<ShardRedeemDialog onClose={onClose} />)
    expect(screen.getByTestId('shard-redeem-balance').textContent).toBe('5,000 shards')
    expect(screen.getByTestId('shard-redeem-rate').textContent).toBe('1,000 shards → 1 g$')
    expect(screen.getByText('Caps')).toBeTruthy()
    expect(screen.getByTestId('shard-redeem-caps').textContent).toBe('1 redemption / 6 hours · 5 g$ / 24 hours')
    expect(screen.getByTestId('shard-redeem-next').textContent).toBe('Available now')
    const button = screen.getByRole('button', { name: /Redeem 1,000 shards/ })
    expect((button as HTMLButtonElement).disabled).toBe(false)
  })

  it('spends only the ledger\'s shardsSpent and toasts the real g$ grant', async () => {
    redeem.mockResolvedValueOnce({
      ok: true, grantedG: 1, shardsSpent: 1000, balance: 6,
      remaining24h: 4, nextRedeemAt: future,
    })
    render(<ShardRedeemDialog onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: /Redeem 1,000 shards/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(redeem).toHaveBeenCalledWith({ orbitId: 'me' }, 1000)
    expect(useGame.getState().shards).toBe(4000)
    expect(useGame.getState().toasts.at(-1)?.msg).toContain('+1 g$ credited.')
  })

  it('a replay spends no shards locally even though g$ was granted', async () => {
    redeem.mockResolvedValueOnce({
      ok: true, grantedG: 1, shardsSpent: 0, balance: 6,
      remaining24h: 4, nextRedeemAt: future, replayed: true,
    })
    render(<ShardRedeemDialog onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: /Redeem 1,000 shards/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(useGame.getState().shards).toBe(5000)
    expect(useGame.getState().toasts.at(-1)?.msg).toContain('+1 g$ credited.')
  })

  it('shows the real node error, changes no shards, and disables during cooldown', async () => {
    redeem.mockResolvedValueOnce({
      ok: false, grantedG: 0, shardsSpent: 0, balance: 0,
      remaining24h: 0, nextRedeemAt: future, error: 'Shard redemption is cooling down', retryAfterMs: 5000,
    })
    render(<ShardRedeemDialog onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: /Redeem 1,000 shards/ }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Shard redemption is cooling down')
    expect(alert.textContent).toContain('Retry in 5s.')
    expect(useGame.getState().shards).toBe(5000)
    expect(onClose).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: /Redeem 1,000 shards/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/Cooling down until/)).toBeTruthy()
  })

  it('disables with a clear reason below the rate without a network call', () => {
    useGame.setState({ shards: 42 } as never)
    render(<ShardRedeemDialog onClose={onClose} />)
    expect((screen.getByRole('button', { name: /Redeem 1,000 shards/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Need 1,000 shards — balance is 42.')).toBeTruthy()
    expect(redeem).not.toHaveBeenCalled()
  })

  it('closes on Escape and on a backdrop click', () => {
    render(<ShardRedeemDialog onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    const backdrop = screen.getByRole('dialog').parentElement!
    fireEvent.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
