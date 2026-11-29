// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import StatsPanel from './StatsPanel'
import { imageCacheStats, onCacheUpdated } from '../services/imageCache'

vi.mock('../services/imageCache', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/imageCache')>()
  return {
    ...mod,
    imageCacheStats: vi.fn(async () => ({ files: 1, bytes: 2048, backend: 'disk' as const })),
    onCacheUpdated: vi.fn(() => () => {}),
  }
})
vi.mock('../utils/sounds', () => ({ playPress: vi.fn() }))

const mockedStats = vi.mocked(imageCacheStats)
const mockedSubscribe = vi.mocked(onCacheUpdated)

describe('StatsPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockedStats.mockReset().mockResolvedValue({ files: 1, bytes: 2048, backend: 'disk' })
    mockedSubscribe.mockReset().mockImplementation(() => () => {})
  })

  it('re-reads cache stats on a real cache write, then unsubscribes', async () => {
    let notify: (() => void) | undefined
    const unsubscribe = vi.fn(() => { notify = undefined })
    mockedSubscribe.mockImplementation((cb) => { notify = cb; return unsubscribe })

    const { unmount } = render(<StatsPanel />)
    await waitFor(() => expect(mockedStats).toHaveBeenCalledTimes(1))
    expect(mockedSubscribe).toHaveBeenCalledTimes(1)

    act(() => { notify?.() })
    await waitFor(() => expect(mockedStats).toHaveBeenCalledTimes(2))

    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
})
