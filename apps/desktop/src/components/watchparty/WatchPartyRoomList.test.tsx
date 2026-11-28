// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { WatchPartyRoomList } from './WatchPartyRoomList'

vi.mock('../../hooks/useObjectImage', () => ({
  useObjectImage: (url: string | null) => ({
    url: url ? `blob:${url}` : null,
    failed: false,
    isVideo: url ? url.includes('.mp4') : false,
    isLink: false,
    linkUrl: null,
    awaitingSeeder: false,
  }),
}))

const mockJoinPartyById = vi.fn()
const mockJoinNotice = vi.fn(() => '')
vi.mock('../../hooks/watchPartyStore', () => ({
  joinPartyById: (...args: any[]) => mockJoinPartyById(...args),
  watchJoinNotice: () => mockJoinNotice(),
  // The gallery also offers rooms this device remembers but has left.
  rememberedRooms: () => [],
}))

const mockOrbitFetch = vi.fn()
vi.mock('../../utils/api', () => ({
  orbitFetch: (...args: any[]) => mockOrbitFetch(...args),
}))

describe('WatchPartyRoomList Gallery Grid', () => {
  const identity = { orbitId: 'user-alice', publicKeyHex: 'pub', privateKeyHex: 'priv' }

  beforeEach(() => {
    vi.clearAllMocks()
    mockOrbitFetch.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/api/watchparty') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            parties: [
              {
                id: 'room-1',
                name: 'Anime Chill Room',
                members: 4,
                mediaName: 'Episode 12.mp4',
                mediaUrl: 'https://example.com/ep12.mp4',
              },
              {
                id: 'room-2',
                name: 'Late Night Cinema',
                members: 0,
                mediaName: 'Movie.mp4',
                mediaUrl: 'https://example.com/movie.mp4',
              },
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
  })

  it('joins by bare room id', async () => {
    mockJoinPartyById.mockResolvedValueOnce(true)
    render(<WatchPartyRoomList identity={identity} onNewParty={() => {}} joinedIds={[]} />)
    fireEvent.change(screen.getByLabelText('Room id or invite link'), { target: { value: 'abcdef12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(mockJoinPartyById).toHaveBeenCalledWith(identity, 'abcdef12', undefined))
  })

  it('shows the store\'s real join reason, not a generic error', async () => {
    mockJoinPartyById.mockResolvedValueOnce(false)
    mockJoinNotice.mockReturnValueOnce('Room not found. Private rooms need an invite from the host.')
    render(<WatchPartyRoomList identity={identity} onNewParty={() => {}} joinedIds={[]} />)
    fireEvent.change(screen.getByLabelText('Room id or invite link'), { target: { value: 'deadbeef' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Private rooms need an invite'))
  })

  it('joins by full invite link, passing the token through', async () => {
    mockJoinPartyById.mockResolvedValueOnce(true)
    render(<WatchPartyRoomList identity={identity} onNewParty={() => {}} joinedIds={[]} />)
    const token = 'b'.repeat(32)
    fireEvent.change(screen.getByLabelText('Room id or invite link'), { target: { value: `https://node.example/#/watch?room=abcdef12&invite=${token}` } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(mockJoinPartyById).toHaveBeenCalledWith(identity, 'abcdef12', token))
  })

  it('rejects garbage join input without calling the server', () => {
    render(<WatchPartyRoomList identity={identity} onNewParty={() => {}} joinedIds={[]} />)
    fireEvent.change(screen.getByLabelText('Room id or invite link'), { target: { value: 'not a room' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(screen.getByText(/room id or paste an invite link/i)).toBeTruthy()
    expect(mockJoinPartyById).not.toHaveBeenCalled()
  })

  it('renders Create Room silhouette card and triggers onNewParty when clicked', async () => {
    const onNewParty = vi.fn()
    render(<WatchPartyRoomList identity={identity} onNewParty={onNewParty} />)

    const createBtn = screen.getByRole('button', { name: /create a new room/i })
    expect(createBtn).toBeInTheDocument()
    expect(screen.getByText('Create Room')).toBeInTheDocument()
    expect(screen.getByText('Start a new watch party')).toBeInTheDocument()

    fireEvent.click(createBtn)
    expect(onNewParty).toHaveBeenCalledOnce()

    expect(await screen.findByText('Anime Chill Room')).toBeInTheDocument()
  })

  it('renders room cards in gallery grid with thumbnails, counts, and persistent status', async () => {
    render(<WatchPartyRoomList identity={identity} onNewParty={() => {}} />)

    expect(await screen.findByText('Anime Chill Room')).toBeInTheDocument()
    expect(screen.getByText('Episode 12.mp4')).toBeInTheDocument()
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()

    // Persistent empty room
    expect(screen.getByText('Late Night Cinema')).toBeInTheDocument()
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.getByText('Persistent')).toBeInTheDocument()

    // Clicking room card joins the party
    const roomBtn = screen.getByRole('button', { name: /join room anime chill room/i })
    fireEvent.click(roomBtn)
    expect(mockJoinPartyById).toHaveBeenCalledWith(identity, 'room-1')
  })
})
