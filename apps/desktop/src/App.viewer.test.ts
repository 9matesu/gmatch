// The shell viewer bug: `gmatch-open-image` (and a spectate match) hand the
// root viewer a ONE-element item array. Closing only the item id left that
// array behind, so the next open showed an old, unrelated picture. Two pure
// owners now pin the rule: one close path clears BOTH pieces of state, and the
// render guard refuses a spectate array that does not name the open item.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  autoReplicateOwnPosts: vi.fn(async () => true),
  sharedSocialOperationLog: vi.fn(() => ({})),
  flushPostOutbox: vi.fn(async () => ({ registered: 0, replicated: 0 })),
  rearmMissingReplicated: vi.fn(async () => undefined),
  resumePendingTransfers: vi.fn(async () => undefined),
  requestSwarmObject: vi.fn(async () => new Blob()),
}))
vi.mock('./services/socialPostImport', () => ({ autoReplicateOwnPosts: m.autoReplicateOwnPosts }))
vi.mock('./services/socialOperationLog', () => ({ sharedSocialOperationLog: m.sharedSocialOperationLog }))
vi.mock('./services/postOutbox', () => ({
  outboxStatesByGroup: vi.fn(() => ({})),
  flushPostOutbox: m.flushPostOutbox,
  rearmMissingReplicated: m.rearmMissingReplicated,
}))
vi.mock('./utils/pendingTransfers', () => ({ resumePendingTransfers: m.resumePendingTransfers }))
vi.mock('./utils/p2pSwarm', () => ({
  PEER_ONLINE_EVENT: 'gmatch-peer-online',
  requestSwarmObject: m.requestSwarmObject,
}))

import { clearViewerState, viewerItemsFor } from './App'

type Item = { id: string }
const all: Item[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

describe('shell viewer state (one close path)', () => {
  it('clearViewerState clears the open item AND its one-shot array', () => {
    const setItem = vi.fn()
    const setSpectate = vi.fn()
    clearViewerState(setItem, setSpectate)
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(setItem).toHaveBeenCalledWith(null)
    expect(setSpectate).toHaveBeenCalledTimes(1)
    expect(setSpectate).toHaveBeenCalledWith(null)
  })

  it('keeps a spectate array only while it names the open item', () => {
    const spectate: Item[] = [{ id: 'post-1' }]
    expect(viewerItemsFor('post-1', spectate, all)).toBe(spectate)
  })

  it('a stale one-item array cannot reopen with a different picture', () => {
    const stale: Item[] = [{ id: 'old-post' }]
    expect(viewerItemsFor('new-post', stale, all)).toBe(all)
  })

  it('an empty or closed viewer never uses a spectate array', () => {
    const spectate: Item[] = [{ id: 'old-post' }]
    expect(viewerItemsFor(null, spectate, all)).toBe(all)
    expect(viewerItemsFor('a', [], all)).toBe(all)
    expect(viewerItemsFor('a', null, all)).toBe(all)
  })
})

describe('every close site routes through the single owner', () => {
  const app = readFileSync(resolve(__dirname, 'App.tsx'), 'utf8')
  const modals = readFileSync(resolve(__dirname, 'components/GlobalModals.tsx'), 'utf8')

  it('App clears both states in exactly one place', () => {
    // clearViewerState is that place; no close site reaches around it.
    expect(app.match(/setExpandedItemId\(null\)/g)).toHaveLength(1)
    expect(app.match(/setSpectateViewerItems\(null\)/g)).toHaveLength(1)
    expect(app).toContain('() => clearViewerState(setExpandedItemId, setSpectateViewerItems)')
  })

  it('App guards the render with viewerItemsFor and threads closeViewer everywhere', () => {
    expect(app).toContain('items={viewerItemsFor(expandedItemId, spectateViewerItems, allViewerItems)}')
    expect(app).toContain('onClose={closeViewer}')
    expect(app).toContain('onCloseViewer={closeViewer}')
    // Child views get the wrapping setter: a null from any of them is a close.
    expect(app).not.toContain('setExpandedItemId={setExpandedItemId}')
    expect(app.match(/setExpandedItemId=\{setViewerItem\}/g)?.length).toBeGreaterThanOrEqual(4)
  })

  it('GlobalModals closes through the shell owner, not the raw setter', () => {
    expect(modals).toContain('onCloseViewer: () => void')
    expect(modals).toContain('onCloseViewer();')
    expect(modals).not.toContain('setExpandedItemId')
  })
})
