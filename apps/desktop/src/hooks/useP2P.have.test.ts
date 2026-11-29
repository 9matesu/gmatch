// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { haveAnnounceStamp } from './useP2P'

describe('have-announce throttle', () => {
  it('a silent announce does not buy the 10s silence window', () => {
    const quiet = vi.fn(() => 0)
    expect(haveAnnounceStamp(20_000, 0, quiet)).toBe(0)
    expect(quiet).toHaveBeenCalledTimes(1)

    // A real broadcast stamps the window; a peer-online inside it is skipped.
    const sent = vi.fn(() => 2)
    expect(haveAnnounceStamp(20_000, 0, sent)).toBe(20_000)
    expect(haveAnnounceStamp(21_000, 20_000, sent)).toBe(20_000)
    expect(sent).toHaveBeenCalledTimes(1)

    // Once the window elapses, the next peer-online announces again.
    expect(haveAnnounceStamp(31_000, 20_000, sent)).toBe(31_000)
    expect(sent).toHaveBeenCalledTimes(2)
  })
})
