// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useGlobalOverlayEscape } from './useGlobalOverlayEscape'
import { Modal } from '../ui/kit'

/** The view that stays mounted under every overlay. */
function Underlay() {
  return (
    <div data-gmatch-underlay data-testid="underlay">
      <button type="button">Underlying action</button>
    </div>
  )
}

function Adhoc({ open, label, onClose }: { open: boolean; label: string; onClose: () => void }) {
  useGlobalOverlayEscape(open, onClose)
  return open ? <div role="dialog" aria-label={label}>{label} body</div> : null
}

function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" data-testid="trigger" onClick={() => setOpen(true)}>Open</button>
      <Underlay />
      <Adhoc open={open} label="Notifications" onClose={() => setOpen(false)} />
    </>
  )
}

describe('useGlobalOverlayEscape', () => {
  it('Escape closes the ad-hoc overlay and returns focus to its trigger', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const trigger = screen.getByTestId('trigger')
    await user.click(trigger)
    expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull()
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('a kit overlay owns Escape: one keypress closes only that top layer', async () => {
    const user = userEvent.setup()
    function Stack() {
      const [kitOpen, setKitOpen] = useState(false)
      const [adhocOpen, setAdhocOpen] = useState(false)
      return (
        <>
          <button type="button" data-testid="open-adhoc" onClick={() => setAdhocOpen(true)}>Adhoc</button>
          <button type="button" data-testid="open-kit" onClick={() => setKitOpen(true)}>Kit</button>
          <Underlay />
          <Adhoc open={adhocOpen} label="Notifications" onClose={() => setAdhocOpen(false)} />
          {kitOpen && (
            <Modal title="Kit dialog" onClose={() => setKitOpen(false)}>
              <span>kit body</span>
            </Modal>
          )}
        </>
      )
    }
    render(<Stack />)
    await user.click(screen.getByTestId('open-adhoc'))
    await user.click(screen.getByTestId('open-kit'))
    const kitDialog = screen.getByRole('dialog', { name: 'Kit dialog' })
    expect(within(kitDialog).getByRole('button', { name: 'Close dialog' })).toBeTruthy()

    // Realistic: the event originates inside the top (kit) layer. The kit's
    // capture owner stops it before the global document listener sees it.
    fireEvent.keyDown(within(kitDialog).getByRole('button', { name: 'Close dialog' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Kit dialog' })).toBeNull()
    // The layer below is still open — not a second close from one Escape.
    expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).toBeNull()
  })
})
