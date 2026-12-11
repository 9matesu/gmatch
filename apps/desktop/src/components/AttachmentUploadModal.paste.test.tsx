// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { generateIdentity } from '@orbit/crypto'
import { AttachmentUploadModal } from './AttachmentUploadModal'

// Stub the cropper so ingesting an image paste cannot open a real crop
// dialog — the assertion is that the file reaches the form state at all.
// vi.mock is hoisted above the component's import, so the mock still applies.
vi.mock('../hooks/useCropper', () => ({
  useCropper: () => ({
    crop: async (f: File) => ({ file: f }),
    cropper: null,
  }),
}))

/**
 * A pasted image must travel the SAME path as a browsed one. The composer hands
 * the file to this modal (rather than uploading it itself) precisely so there
 * is one upload path: crop, preview, validation and the zero-binary P2P
 * registration. These tests pin that pre-seeded files actually land in the
 * form state, instead of the modal opening empty.
 */

const identity = generateIdentity()
const noop = () => {}

function renderModal(props: Partial<Parameters<typeof AttachmentUploadModal>[0]> = {}) {
  return render(
    <AttachmentUploadModal
      isOpen
      onClose={noop}
      onSuccess={vi.fn()}
      identity={identity as never}
      {...props}
    />,
  )
}

const png = () => new File([new Uint8Array([1, 2, 3])], 'pasted.png', { type: 'image/png' })

describe('AttachmentUploadModal pre-seeded from a paste', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('ingests a pasted file onto the confirm step', async () => {
    renderModal({ initialFiles: [png()] })

    // The confirm step (and its Attach button) only appears once the paste
    // has been ingested — its presence is the observable proof.
    await waitFor(() => expect(screen.getByRole('button', { name: /^attach$/i })).not.toBeDisabled())
  })

  it('shows the shared picker (no dead Attach) with no file and no link', () => {
    renderModal()
    expect(screen.queryByRole('button', { name: /^attach$/i })).toBeNull()
  })

  it('lands a pasted link on the confirm step with its preview', async () => {
    renderModal({ initialUrl: 'https://cdn.example/a.jpg' })
    await waitFor(() => {
      expect(screen.getByAltText('Attachment preview').getAttribute('src')).toBe('https://cdn.example/a.jpg')
    })
    expect(screen.getByRole('button', { name: /^attach$/i })).toBeTruthy()
  })

  it('stays empty with neither a file nor a link', () => {
    renderModal()
    expect(screen.queryByDisplayValue(/cdn\.example/)).toBeNull()
  })
})
