// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import type { PartyRuntime } from '../../hooks/watchPartyStore'
import { SHADOW } from '../../ui/tokens'

let mockParties: PartyRuntime[] = []

vi.mock('../../hooks/watchPartyStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/watchPartyStore')>()
  return {
    ...actual,
    useWatchParty: () => ({
      parties: mockParties,
      kickedNotice: null,
    }),
    joinPartyById: vi.fn(),
    MAX_SLOTS: 4,
    controlPlayback: vi.fn(),
    queueOp: vi.fn(),
    serverNow: () => 100,
  }
})

vi.mock('../../hooks/useObjectImage', () => ({
  MEDIA_RETRY_EVENT: 'gmatch-media-retry',
  useObjectImage: (url: string | null) => ({
    url: url ? `blob:${url}` : null,
    failed: false,
    isVideo: url ? url.includes('.mp4') : false,
    isLink: false,
    linkUrl: null,
    awaitingSeeder: false,
  }),
}))

vi.mock('./WatchPartyRoomList', () => ({
  WatchPartyRoomList: () => <div data-testid="room-list">Room List</div>,
}))

vi.mock('./WatchPartySlot', () => ({
  WatchPartySlot: () => <div data-testid="watch-slot">Video Slot</div>,
}))

vi.mock('./WatchPartyTimeline', () => ({
  WatchPartyTimeline: ({ onToggleRail, railOpen }: { onToggleRail?: () => void; railOpen?: boolean }) => (
    <div data-testid="timeline">
      <button type="button" onClick={onToggleRail} aria-label="Toggle side panel">
        {railOpen ? 'Close Rail' : 'Open Rail'}
      </button>
    </div>
  ),
}))

vi.mock('./WatchPartyChat', () => ({
  WatchPartyChat: () => <div data-testid="chat">Chat</div>,
}))

vi.mock('./WatchPartyQueue', () => ({
  WatchPartyQueue: () => <div data-testid="queue">Queue</div>,
}))

vi.mock('./WatchRoomHeader', () => ({
  WatchRoomHeader: () => <div data-testid="room-header">Room Header</div>,
}))

import { WatchPartyView } from './WatchPartyView'

describe('WatchPartyView Component', () => {
  const identity = { orbitId: 'user-1', publicKeyHex: 'pub', privateKeyHex: 'priv' }

  beforeEach(() => {
    mockParties = []
    vi.clearAllMocks()
  })

  it('renders full-width gallery in browse mode when no party is active', () => {
    mockParties = []
    render(<WatchPartyView identity={identity} profilePics={{}} />)

    expect(screen.getByTestId('room-list')).toBeDefined()
    expect(screen.getByText('Watch')).toBeDefined()
    expect(screen.queryByText('No room open')).toBeNull()
    expect(screen.queryByText('In this room')).toBeNull()
  })

  it('renders video theater and toggles docked side rail in room mode', () => {
    mockParties = [
      {
        id: 'party-1',
        name: 'Cool Party',
        url: 'https://example.com/v.mp4',
        mediaName: 'Cool Video',
        host: 'user-1',
        queue: [],
        current: 'q1',
        members: [{ id: 'user-1', name: 'User 1' }],
        chat: [],
        mutedIds: {},
        lockVideo: false,
        isPrivate: false,
        frame: { url: 'https://example.com/v.mp4', action: 'play', position: 0, rate: 1, updatedAt: 100 },
      } as unknown as PartyRuntime,
    ]

    render(<WatchPartyView identity={identity} profilePics={{}} />)

    expect(screen.getByTestId('watch-slot')).toBeDefined()
    expect(screen.getByTestId('timeline')).toBeDefined()

    const toggleBtn = screen.getByLabelText('Toggle side panel')
    expect(toggleBtn).toBeDefined()

    // Rail should toggle open when clicked
    fireEvent.click(toggleBtn)
    expect(screen.getByText('In this room')).toBeDefined()
  })

  it('defaults to a bounded floating card with margins, never a fullscreen bleed', () => {
    mockParties = [
      {
        id: 'party-1',
        name: 'Cool Party',
        url: 'https://example.com/v.mp4',
        mediaName: 'Cool Video',
        host: 'user-1',
        queue: [],
        current: 'q1',
        members: [{ id: 'user-1', name: 'User 1' }],
        chat: [],
        mutedIds: {},
        lockVideo: false,
        isPrivate: false,
        frame: { url: 'https://example.com/v.mp4', action: 'play', position: 0, rate: 1, updatedAt: 100 },
      } as unknown as PartyRuntime,
    ]

    render(<WatchPartyView identity={identity} profilePics={{}} />)
    const root = screen.getByTestId('watch-room-root')
    // CHROME.overlayPanel + equal outer margins: a card, not an inset-0 sheet.
    expect(root.className).toMatch(/m-2/)
    expect(root.className).toMatch(/sm:m-4/)
    expect(root.className).toMatch(/rounded-xl/)      // RADIUS.panel
    expect(root.className).toContain(SHADOW.modal)
    expect(root.className).toMatch(/min-h-0/)
    expect(root.className).toMatch(/overflow-hidden/)
    expect(root.className).not.toMatch(/\babsolute\b/)
    expect(root.className).not.toMatch(/inset-0/)
    // The App wrapper owns the island strip; the view must not add it twice.
    expect(root.className).not.toMatch(/island-clearance/)
    // The theater is the inset stage frame, and still contains the transport.
    const theater = screen.getByTestId('watch-theater')
    expect(theater.className).toMatch(/backdrop-blur-md/) // RECIPE.stageFrame
    expect(theater.className).toMatch(/min-h-0/)
    expect(theater.className).toMatch(/overflow-hidden/)
    expect(within(theater).getByTestId('timeline')).toBeTruthy()
    expect(within(theater).getByTestId('watch-slot')).toBeTruthy()
  })

  it('previews the current media when hovering the now-playing card, hides on leave', () => {
    mockParties = [
      {
        id: 'party-1',
        name: 'Cool Party',
        url: 'https://example.com/v.mp4',
        mediaName: 'Cool Video',
        host: 'user-1',
        queue: [{ id: 'q1', name: 'Cool Video', url: 'https://example.com/v.mp4' }],
        current: 'q1',
        members: [{ id: 'user-1', name: 'User 1' }],
        chat: [],
        mutedIds: {},
        lockVideo: false,
        isPrivate: false,
        frame: { url: 'https://example.com/v.mp4', action: 'play', position: 0, rate: 1, updatedAt: 100 },
      } as unknown as PartyRuntime,
    ]

    render(<WatchPartyView identity={identity} profilePics={{}} />)
    expect(screen.getByText('Now playing')).toBeDefined()
    expect(screen.queryByTestId('now-playing-preview')).toBeNull()

    const card = screen.getByText('Now playing').closest('div')!.parentElement!
    fireEvent.mouseEnter(card)
    expect(screen.getByTestId('now-playing-preview')).toBeDefined()
    fireEvent.mouseLeave(card)
    expect(screen.queryByTestId('now-playing-preview')).toBeNull()
  })

  it('keeps secondary room facts behind a single Details disclosure', () => {
    mockParties = [
      {
        id: 'party-1',
        name: 'Cool Party',
        url: 'https://example.com/v.mp4',
        mediaName: 'Cool Video',
        host: 'user-1',
        queue: [],
        current: 'q1',
        members: [{ id: 'user-1', name: 'User 1' }],
        chat: [],
        mutedIds: {},
        lockVideo: false,
        isPrivate: false,
        frame: { url: 'https://example.com/v.mp4', action: 'play', position: 0, rate: 1, updatedAt: 100 },
      } as unknown as PartyRuntime,
    ]

    render(<WatchPartyView identity={identity} profilePics={{}} />)
    const details = screen.getByText('Details').closest('details') as HTMLDetailsElement
    expect(details).toBeTruthy()
    expect(details.open).toBe(false)
    expect(screen.getByText('In this room')).toBeDefined()

    fireEvent.click(screen.getByText('Details'))
    expect(details.open).toBe(true)
    // The now-playing card also names the media; scope to the disclosure.
    expect(within(details).getByText('Cool Video')).toBeDefined()
  })
})
