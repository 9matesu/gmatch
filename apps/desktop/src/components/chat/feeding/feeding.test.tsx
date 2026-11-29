// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { FeedingMatch } from '../../../game/feedingChallenge'
import type { FeedingChallengeApi } from '../../../hooks/useFeedingChallenge'
import {
  FeedingChallengeGuest,
  FeedingChallengeHost,
  FeedingChallengeOverlay,
  FeedingChallengeScoreboard,
} from './index'

vi.mock('../../ObjectImage', () => ({
  ObjectImage: ({ objectId, alt }: { objectId?: string | null; alt?: string }) => (
    <img data-testid="object-image" data-object-id={objectId ?? ''} alt={alt ?? ''} src="data:image/png;base64,AA" />
  ),
}))

vi.mock('../../CropModal', () => ({
  CropModal: ({
    onDone, onCancel,
  }: { onDone: (r: { dataUrl: string; file: File | null }) => void; onCancel: () => void }) => (
    <div data-testid="crop-modal">
      <button type="button" onClick={() => onDone({ dataUrl: 'data:image/jpeg;base64,AAA', file: new File(['crop'], 'crop.jpg', { type: 'image/jpeg' }) })}>
        Apply crop
      </button>
      <button type="button" onClick={onCancel}>Cancel crop</button>
    </div>
  ),
  isCropableImage: (file: File) => file.type.startsWith('image/') && !/gif/i.test(file.type),
  dataUrlToFile: vi.fn(),
}))

vi.mock('../../../utils/p2pSwarm', () => ({
  registerLocalObject: vi.fn(),
  announceHeldObjects: vi.fn(),
  getLocalObject: vi.fn(async () => new Blob(['full'], { type: 'image/jpeg' })),
  sha256HexBlob: vi.fn(async (blob: Blob) =>
    blob instanceof File && blob.name === 'crop.jpg' ? 'b'.repeat(64) : 'a'.repeat(64)),
}))

vi.mock('../../../utils/contentAddressedMedia', () => ({
  PEER_MEDIA_TIMEOUT_MS: 5000,
  resolveContentAddressedMedia: vi.fn(async () => new Blob(['full'], { type: 'image/jpeg' })),
}))

let drawImageMock: ReturnType<typeof vi.fn>

function makeApi(overrides: Record<string, unknown> = {}): FeedingChallengeApi {
  return {
    matches: [],
    tally: { wins: 0, losses: 0 },
    busy: false,
    error: null,
    invite: vi.fn(async () => 'm1'),
    accept: vi.fn(async () => {}),
    crop: vi.fn(async () => {}),
    answer: vi.fn(async () => {}),
    verdict: vi.fn(async () => {}),
    advance: vi.fn(async () => {}),
    ...overrides,
  } as unknown as FeedingChallengeApi
}

function makeMatch(overrides: Partial<FeedingMatch> = {}): FeedingMatch {
  return {
    id: 'm1',
    peerId: 'peer1',
    role: 'host',
    round: 1,
    attempts: 0,
    phase: 'invited',
    question: 'What is this?',
    wins: 0,
    losses: 0,
    updatedAt: 1,
    seen: [],
    ...overrides,
  }
}

beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:test') })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1 })
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 50, close: vi.fn() })))
  drawImageMock = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: drawImageMock,
    imageSmoothingEnabled: false,
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,PIX')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('FeedingChallengeOverlay', () => {
  it('closes on backdrop and returns focus to the opener', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const onClose = vi.fn()
    const { rerender } = render(<FeedingChallengeOverlay open onClose={onClose} api={makeApi()} identity={null} />)
    fireEvent.mouseDown(screen.getByTestId('feeding-overlay'))
    expect(onClose).toHaveBeenCalledTimes(1)
    rerender(<FeedingChallengeOverlay open={false} onClose={onClose} api={makeApi()} identity={null} />)
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('Escape closes the top layer only, and stands down while cropping', () => {
    const onClose = vi.fn()
    const { unmount } = render(
      <FeedingChallengeOverlay open onClose={onClose} api={makeApi({ matches: [makeMatch()] })} identity={null} />,
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    const file = new File(['full'], 'full.jpg', { type: 'image/jpeg' })
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })
    expect(screen.getByTestId('crop-modal')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('never shows the raw peer id in the header or the record', () => {
    const peerId = '7221afeed87379abcdef'
    const api = makeApi({ matches: [makeMatch({ peerId, role: 'guest', phase: 'awaiting_answer' })] })
    render(<FeedingChallengeOverlay open onClose={vi.fn()} api={api} identity={null} />)
    const dialog = screen.getByRole('dialog', { name: 'Feeding challenge' })
    const record = screen.getByLabelText('Feeding record')
    for (const node of [dialog, record]) {
      expect(node.textContent).not.toContain(peerId)
      expect(node.textContent).not.toContain(peerId.slice(0, 12))
      expect(node.textContent).not.toContain(peerId.slice(0, 14))
    }
    expect(record.textContent).toContain('R1')
  })
})

describe('FeedingChallengeHost', () => {
  it('invites with a hidden answer, then sends the crop only after acceptance', async () => {
    const api = makeApi()
    const { container, rerender } = render(<FeedingChallengeHost api={api} match={null} peerId="peer1" identity={null} />)
    const file = new File(['full'], 'full.jpg', { type: 'image/jpeg' })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
    fireEvent.click(screen.getByText('Apply crop'))
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'What is this?' } })
    fireEvent.change(screen.getByLabelText('Hidden answer'), { target: { value: 'secret answer' } })
    await waitFor(() => expect(screen.getByAltText('Selected picture')).toBeTruthy())
    fireEvent.click(screen.getByText('Send challenge'))
    await waitFor(() => expect(api.invite).toHaveBeenCalledWith('peer1', 'What is this?', 'secret answer'))
    expect(api.crop).not.toHaveBeenCalled()
    const { registerLocalObject } = await import('../../../utils/p2pSwarm')
    expect(registerLocalObject).toHaveBeenCalledTimes(2)

    rerender(<FeedingChallengeHost api={api} match={makeMatch({ phase: 'awaiting_crop' })} peerId="peer1" identity={null} />)
    await waitFor(() => expect(screen.getByText('Send picture')).toBeTruthy())
    fireEvent.click(screen.getByText('Send picture'))
    await waitFor(() => expect(api.crop).toHaveBeenCalledWith('m1', 'b'.repeat(64), 'a'.repeat(64)))
  })

  it('reviews the typed answer with one Approve / Reject pair and reveals after approval', async () => {
    const api = makeApi({ matches: [makeMatch({ phase: 'awaiting_review', attempts: 1, lastAnswer: 'a cat' })] })
    const { rerender } = render(
      <FeedingChallengeHost api={api} match={api.matches[0]} peerId="peer1" identity={null} />,
    )
    expect(screen.getByText('a cat')).toBeTruthy()
    fireEvent.click(screen.getByText('Approve'))
    await waitFor(() => expect(api.verdict).toHaveBeenCalledWith('m1', true))

    const revealed = makeMatch({ phase: 'revealed', attempts: 1, lastAnswer: 'a cat', lastVerdict: 'right', wins: 1, fullHash: 'f'.repeat(64) })
    rerender(<FeedingChallengeHost api={api} match={revealed} peerId="peer1" identity={null} />)
    expect(screen.getByAltText('Full picture').getAttribute('data-object-id')).toBe('f'.repeat(64))
    fireEvent.click(screen.getByText('Next round'))
    await waitFor(() => expect(api.advance).toHaveBeenCalledWith('m1'))
  })

  it('rejects once without ending the round', async () => {
    const api = makeApi()
    render(<FeedingChallengeHost api={api} match={makeMatch({ phase: 'awaiting_review', attempts: 1, lastAnswer: 'wrong' })} peerId="peer1" identity={null} />)
    fireEvent.click(screen.getByText('Reject'))
    await waitFor(() => expect(api.verdict).toHaveBeenCalledWith('m1', false))
  })
})

describe('FeedingChallengeGuest', () => {
  it('accepts an invite and never renders the hidden answer', async () => {
    const api = makeApi()
    render(<FeedingChallengeGuest api={api} match={makeMatch({ role: 'guest', answer: 'secret answer' })} identity={null} />)
    fireEvent.click(screen.getByText('Accept challenge'))
    await waitFor(() => expect(api.accept).toHaveBeenCalledWith('m1'))
    expect(screen.queryByText('secret answer')).toBeNull()
  })

  it('shows the crop and sends one typed answer per attempt', async () => {
    const api = makeApi()
    render(<FeedingChallengeGuest api={api} match={makeMatch({ role: 'guest', phase: 'awaiting_answer', cropHash: 'c'.repeat(64), fullHash: 'f'.repeat(64), answer: 'secret answer' })} identity={null} />)
    expect((await screen.findByAltText('Crop')).getAttribute('data-object-id')).toBe('c'.repeat(64))
    fireEvent.change(screen.getByLabelText('Your answer'), { target: { value: 'a cat' } })
    fireEvent.click(screen.getByText('Send answer'))
    await waitFor(() => expect(api.answer).toHaveBeenCalledWith('m1', 'a cat'))
    expect(screen.queryByText('secret answer')).toBeNull()
  })

  it('pixelates the full image locally after the first rejection, with a retry', async () => {
    const api = makeApi()
    render(
      <FeedingChallengeGuest
        api={api}
        match={makeMatch({ role: 'guest', phase: 'awaiting_answer', attempts: 1, lastVerdict: 'wrong', fullHash: 'f'.repeat(64), answer: 'secret answer' })}
        identity={null}
      />,
    )
    const pixel = await screen.findByAltText('Pixelized picture')
    expect(pixel.getAttribute('class')).toContain('object-contain')
    expect(screen.getByText('Try again')).toBeTruthy()
    expect(screen.queryByText('secret answer')).toBeNull()
    expect(screen.queryByAltText('Full picture')).toBeNull()
    // A handful of large blocks, downscaled locally before the nearest-neighbour upscale.
    expect(drawImageMock.mock.calls[0]).toEqual([expect.anything(), 0, 0, 6, 3])
  })

  it('caps the picture stage height so the answer action stays in the balloon', async () => {
    render(<FeedingChallengeGuest api={makeApi()} match={makeMatch({ role: 'guest', phase: 'awaiting_answer', cropHash: 'c'.repeat(64) })} identity={null} />)
    await screen.findByAltText('Crop')
    const stage = [...document.querySelectorAll('div')].find((el) => el.className.includes('max-h-[min(14rem,34dvh)]'))
    expect(stage).toBeTruthy()
  })

  it('reveals the full picture only after approval', async () => {
    const api = makeApi()
    render(<FeedingChallengeGuest api={api} match={makeMatch({ role: 'guest', phase: 'revealed', lastVerdict: 'right', attempts: 1, fullHash: 'f'.repeat(64) })} identity={null} />)
    expect((await screen.findByAltText('Full picture')).getAttribute('data-object-id')).toBe('f'.repeat(64))
    expect(screen.getByText('Correct')).toBeTruthy()
  })

  it('registers verified bytes locally before showing the crop', async () => {
    const { registerLocalObject } = await import('../../../utils/p2pSwarm')
    vi.mocked(registerLocalObject).mockClear()
    render(<FeedingChallengeGuest api={makeApi()} match={makeMatch({ role: 'guest', phase: 'awaiting_answer', cropHash: 'c'.repeat(64), fullHash: 'f'.repeat(64) })} identity={null} />)
    expect(await screen.findByAltText('Crop')).toBeTruthy()
    expect(registerLocalObject).toHaveBeenCalledWith('c'.repeat(64), expect.any(Blob))
    expect(registerLocalObject).toHaveBeenCalledWith('f'.repeat(64), expect.any(Blob))
  })

  it('shows No preview when the ladder refuses bytes that do not verify', async () => {
    const { resolveContentAddressedMedia } = await import('../../../utils/contentAddressedMedia')
    vi.mocked(resolveContentAddressedMedia).mockResolvedValueOnce(null)
    render(<FeedingChallengeGuest api={makeApi()} match={makeMatch({ role: 'guest', phase: 'awaiting_answer', cropHash: 'c'.repeat(64), fullHash: 'f'.repeat(64) })} identity={null} />)
    expect(await screen.findByText('No preview')).toBeTruthy()
    expect(screen.queryByAltText('Crop')).toBeNull()
  })
})

describe('FeedingChallengeScoreboard', () => {
  it('shows the global W/L tally and compact per-peer history', () => {
    const matches = [
      makeMatch({ id: 'm2', updatedAt: 2, round: 2, wins: 1, losses: 0, phase: 'finished' }),
      makeMatch({ updatedAt: 1, round: 1, wins: 0, losses: 1, phase: 'finished' }),
    ]
    render(<FeedingChallengeScoreboard matches={matches} tally={{ wins: 2, losses: 1 }} />)
    expect(screen.getByLabelText('Wins').textContent).toBe('2')
    expect(screen.getByLabelText('Losses').textContent).toBe('1')
    expect(screen.getByText('R2')).toBeTruthy()
    expect(screen.getByText('W1 L0')).toBeTruthy()
    expect(screen.getAllByText('Win').length).toBe(1)
  })
})
