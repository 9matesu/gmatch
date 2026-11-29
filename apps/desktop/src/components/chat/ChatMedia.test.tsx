// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ChatAttachment, ChatCardShare, CHAT_MEDIA_WAIT_MS } from './ChatMedia'
import { PEER_ONLINE_EVENT } from '../../utils/p2pSwarm'
import type { CardShare } from '../../utils/cardChat'

const ladder = vi.hoisted(() => ({ url: null as string | null, failed: false }))

vi.mock('../../hooks/useObjectImage', () => ({
  MEDIA_RETRY_EVENT: 'gmatch-media-retry',
  useObjectImage: vi.fn(() => ({
    url: ladder.url,
    failed: ladder.failed,
    isVideo: false,
    isLink: false,
    linkUrl: null,
    awaitingSeeder: ladder.failed,
  })),
}))

vi.mock('../ObjectImage', () => ({
  ObjectImage: ({ onLoad, onMediaUnavailable, hideUnavailable }: {
    onLoad?: () => void; onMediaUnavailable?: () => void; hideUnavailable?: boolean
  }) => (
    <div data-testid="object-image" data-hide-unavailable={String(hideUnavailable)}>
      <button data-testid="media-load" onClick={onLoad} />
      <button data-testid="media-fail" onClick={onMediaUnavailable} />
    </div>
  ),
}))

vi.mock('../cards/GameCard', () => ({
  GameCard: ({ objectId }: { objectId: string | null }) => (
    <div data-testid="game-card" data-object-id={objectId ?? ''} />
  ),
}))

const identity = { orbitId: 'me', publicKeyHex: 'p', privateKeyHex: 'k' } as never
const share: CardShare = {
  id: 'c1', mediaId: 'art-1', name: 'EmberFox', tags: ['fire'], description: '',
  rarity: 'gold', value: 2500, creatorId: 'me',
}

describe('bounded chat media states', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    ladder.url = null
    ladder.failed = false
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('never paints a waiting strip or a miss label — chat shows nothing at all', () => {
    render(<ChatAttachment url="/api/objects/a" objectId="a" identity={identity} />)
    expect(screen.queryByText(/Waiting for poster/)).toBeNull()
    expect(screen.queryByText('Media unavailable')).toBeNull()

    act(() => { vi.advanceTimersByTime(CHAT_MEDIA_WAIT_MS) })
    expect(screen.queryByText('Media unavailable')).toBeNull()
    expect(screen.queryByText('Loading media...')).toBeNull()
    // The media stays mounted at zero height so a later byte arrival promotes it.
    expect(screen.getByTestId('object-image')).toHaveAttribute('data-hide-unavailable', 'true')
  })

  it('shows verified attachment bytes and no unavailable state', () => {
    render(<ChatAttachment url="/api/objects/a" objectId="a" identity={identity} />)
    fireEvent.click(screen.getByTestId('media-load'))
    act(() => { vi.advanceTimersByTime(CHAT_MEDIA_WAIT_MS) })
    expect(screen.queryByText('Media unavailable')).toBeNull()
  })

  it('a failed attachment stays silent and retryable when a peer comes online', () => {
    render(<ChatAttachment url="/api/objects/a" objectId="a" identity={identity} />)
    fireEvent.click(screen.getByTestId('media-fail'))
    expect(screen.queryByText('Media unavailable')).toBeNull()

    fireEvent(window, new Event(PEER_ONLINE_EVENT))
    act(() => { vi.advanceTimersByTime(CHAT_MEDIA_WAIT_MS) })
    expect(screen.queryByText('Media unavailable')).toBeNull()
    expect(screen.getByTestId('object-image')).toHaveAttribute('data-hide-unavailable', 'true')
  })

  it('renders verified card art through the same GameCard as the Cards tab', () => {
    ladder.url = 'blob:card-art'
    render(<ChatCardShare share={share} identity={identity} />)
    expect(screen.getByTestId('game-card')).toHaveAttribute('data-object-id', 'art-1')
    expect(screen.queryByText('Media unavailable')).toBeNull()
  })

  it('a failed card shows only printed facts — no state label, no diamond back', () => {
    ladder.failed = true
    render(<ChatCardShare share={share} identity={identity} />)
    expect(screen.queryByTestId('game-card')).toBeNull()
    expect(screen.queryByText('Media unavailable')).toBeNull()
    expect(screen.queryByText('Loading card art')).toBeNull()
    expect(screen.getByText('EmberFox')).toBeTruthy()
    expect(document.querySelector('[data-card-back]')).toBeNull()
  })

  it('a bounded card-art miss shows no waiting or unavailable label', () => {
    render(<ChatCardShare share={share} identity={identity} />)
    expect(screen.queryByText('Loading card art')).toBeNull()
    act(() => { vi.advanceTimersByTime(CHAT_MEDIA_WAIT_MS) })
    expect(screen.queryByText('Media unavailable')).toBeNull()
    expect(screen.getByText('EmberFox')).toBeTruthy()
  })

  it('a card without art shows the printed facts and no label', () => {
    render(<ChatCardShare share={{ ...share, mediaId: '' }} identity={identity} />)
    expect(screen.queryByText('Loading card art')).toBeNull()
    expect(screen.queryByText('Media unavailable')).toBeNull()
    expect(screen.getByText('EmberFox')).toBeTruthy()
    expect(screen.getByText('2500')).toBeTruthy()
  })
})
