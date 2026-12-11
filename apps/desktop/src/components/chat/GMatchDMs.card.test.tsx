// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { GMatchDMs } from './GMatchDMs'
import { encodeCardToken } from '../../utils/cardChat'
import { encodeCommitToken } from '../../utils/duelSeed'
import type { ChatMessage } from '../../hooks/useP2P'

vi.mock('../../hooks/useObjectImage', () => ({
  MEDIA_RETRY_EVENT: 'gmatch-media-retry',
  useObjectImage: vi.fn(() => ({ url: null, failed: false, isVideo: false, isLink: false, linkUrl: null, awaitingSeeder: false })),
}))

const identity = {
  orbitId: 'me', publicKeyHex: 'pk', privateKeyHex: 'sk', encryptionPubHex: 'ep', encryptionPrivHex: 'es',
} as never
const PEER = { orbitId: 'peer', name: 'Peer' }
const AT = 1_700_000_000_000
const share = {
  id: 'c1', mediaId: 'm1', name: 'EmberFox', tags: ['fire', 'cute'], description: 'A bright keepsake',
  rarity: 'gold', value: 2500, creatorId: 'me',
}

function props(messages: ChatMessage[], peer = PEER, cards?: unknown[]) {
  return {
    identity,
    activePmPeer: peer,
    peers: [peer],
    profilePics: {},
    onSelectPeer: vi.fn(),
    pmMessages: messages,
    cards: cards as never,
  }
}

function renderThread(messages: ChatMessage[], cards?: unknown[]) {
  return render(<GMatchDMs {...props(messages, PEER, cards)} />)
}

const STAKE_CARD = {
  id: 'stake-card', mediaObjectId: '', name: 'Stake Fox', tags: ['fire'], description: '',
  rarity: 'gold', value: 100, creatorId: 'me', ownerId: 'me',
}
const MATCH = 'me|peer|1700000000000'
const row = (text: string, id = 'a'): ChatMessage => ({
  id, senderId: 'peer', senderName: 'Peer', text, timestamp: AT,
})
const stakeOffered = () => [row(encodeCommitToken(MATCH, 'a'.repeat(64)))]

describe('GMatchDMs card share rendering', () => {
  it('renders the shared GameCard with tags, description and value; hides the token', () => {
    renderThread([row(`look ${encodeCardToken(share)} now`)])
    expect(screen.getByText('EmberFox')).toBeTruthy()
    expect(screen.getByText('fire · cute')).toBeTruthy()
    expect(screen.getByText('A bright keepsake')).toBeTruthy()
    expect(screen.getByText('look now')).toBeTruthy()
    expect(screen.queryByText(/gmatch:card:v1:/)).toBeNull()
  })

  it('leaves unknown prefixes as plain text', () => {
    renderThread([row('gmatch:card:v9:unknown')])
    expect(screen.getByText('gmatch:card:v9:unknown')).toBeTruthy()
  })

  it('uses the structured card field when a sealed DM carries it', () => {
    renderThread([{ ...row(''), card: share }])
    expect(screen.getByText('EmberFox')).toBeTruthy()
  })

  it('renders a custom reaction as its short code when the bytes are missing', () => {
    renderThread([{
      ...row('hi'),
      reactions: { ':fire:': ['peer'] },
      reactionEmotes: { ':fire:': 'a'.repeat(64) },
    }])
    expect(screen.getByText(':fire:')).toBeTruthy()
  })

  it('states the honest wager limit before any stake is posted', () => {
    renderThread([row('hi')])
    fireEvent.click(screen.getByLabelText('Games'))
    fireEvent.click(screen.getByLabelText('Wager a card'))
    expect(screen.getByText('Card wager')).toBeTruthy()
    expect(screen.getByText('Choose your stake')).toBeTruthy()
  })

  it('hides the card token when a structured card also carries visible words', () => {
    renderThread([{ ...row(`look ${encodeCardToken(share)} now`), card: share }])
    expect(screen.getByText('EmberFox')).toBeTruthy()
    expect(screen.getByText('look now')).toBeTruthy()
    expect(screen.queryByText(/gmatch:card:v1:/)).toBeNull()
  })

  it('badges a shared card forged in the clicker from its tags', () => {
    renderThread([{ ...row(''), card: { ...share, tags: ['clicker', 'hentai'] } }])
    expect(screen.getByTitle('Found in the clicker game')).toBeTruthy()
  })

  it('the X closes an active wager instead of leaving the panel up', () => {
    renderThread(stakeOffered(), [STAKE_CARD])
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stake' }))
    expect(screen.getByText(/Stake posted/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Close wager'))
    expect(screen.queryByText('Card wager')).toBeNull()
  })

  it('switching peers drops the active wager instead of following the player', () => {
    const view = renderThread(stakeOffered(), [STAKE_CARD])
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stake' }))
    expect(screen.getByText(/Stake posted/)).toBeTruthy()
    view.rerender(<GMatchDMs {...props([], { orbitId: 'other', name: 'Other' }, [STAKE_CARD])} />)
    expect(screen.queryByText('Card wager')).toBeNull()
  })
})
