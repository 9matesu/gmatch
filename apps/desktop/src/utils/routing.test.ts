// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  ROUTE_VIEWS,
  hashForNavigation,
  hashForView,
  isRoutedView,
  resolveInitialView,
  viewFromHash,
} from './routing'

describe('view routing (hash <-> view)', () => {
  it('parses canonical hashes for every routed view', () => {
    for (const v of ROUTE_VIEWS) {
      expect(viewFromHash(hashForView(v))).toBe(v)
    }
  })

  it('accepts aliases and case-insensitive input', () => {
    expect(viewFromHash('#/home')).toBe('feed')
    expect(viewFromHash('#/DUELS')).toBe('games')
    expect(viewFromHash('#/idle')).toBe('grid')
    expect(viewFromHash('#/cards')).toBe('gallery')
    expect(viewFromHash('#/dm')).toBe('messages')
  })

  it('strips query params from the hash', () => {
    expect(viewFromHash('#/grid?x=1')).toBe('grid')
  })

  it('returns null for empty or unknown hashes', () => {
    expect(viewFromHash('')).toBeNull()
    expect(viewFromHash('#/')).toBeNull()
    expect(viewFromHash('#/nonsense')).toBeNull()
  })

  it('isRoutedView guards the union', () => {
    expect(isRoutedView('rooms')).toBe(true) // courier rooms (plan P3.4)
    expect(isRoutedView('settings')).toBe(false)
  })

  it('does not route the admin modal (it is opened from the HUD)', () => {
    // Regression: 'admin' used to be a route with no render branch, so
    // '#/admin' painted a blank stage and persisted into orbit_main_view.
    expect(isRoutedView('admin')).toBe(false)
    expect(viewFromHash('#/admin')).toBeNull()
  })

  it('every nav view has a canonical hash', () => {
    expect(hashForView('grid')).toBe('#/grid')
    expect(hashForView('watch')).toBe('#/watch')
  })

  it('resolveInitialView: hash wins, then the feed (never the last view)', () => {
    // Fresh boot: no hash -> feed (never servers/profile).
    expect(resolveInitialView('', null)).toBe('feed')
    // Unknown hash -> feed.
    expect(resolveInitialView('#/nonsense', null)).toBe('feed')
    // The last-visited view is IGNORED on purpose: the app's home is the
    // timeline, so a relaunch lands on the feed even when the last view was
    // the grid or the profile.
    expect(resolveInitialView('', 'grid')).toBe('feed')
    expect(resolveInitialView('', 'profile')).toBe('feed')
    // Unroutable saved value also falls back to feed.
    expect(resolveInitialView('', 'admin')).toBe('feed')
    // Hash beats the feed default.
    expect(resolveInitialView('#/grid', 'profile')).toBe('grid')
    // Legacy messages alias normalises to rooms in both slots.
    expect(resolveInitialView('#/dm', null)).toBe('rooms')
    expect(resolveInitialView('', 'messages')).toBe('feed')
  })
})

describe('internal navigation keeps browser history', () => {
  it('pushState adds an entry; Back returns to the previous view and Forward returns to #/grid', async () => {
    window.history.replaceState(null, '', '#/feed')
    // One internal nav = one history entry (never replaceState).
    window.history.pushState(null, '', hashForView('grid'))
    expect(viewFromHash(window.location.hash)).toBe('grid')

    window.history.back()
    await vi.waitFor(() => expect(viewFromHash(window.location.hash)).toBe('feed'))
    expect(window.location.hash).toBe('#/feed')

    window.history.forward()
    await vi.waitFor(() => expect(viewFromHash(window.location.hash)).toBe('grid'))
    expect(window.location.hash).toBe('#/grid')
  })

  it('a deep link survives a round trip through #/grid', async () => {
    const deep = '#/feed?post=p1&comment=c1'
    window.history.replaceState(null, '', deep)
    expect(viewFromHash(window.location.hash)).toBe('feed')

    window.history.pushState(null, '', hashForView('grid'))
    expect(viewFromHash(window.location.hash)).toBe('grid')

    window.history.back()
    await vi.waitFor(() => expect(window.location.hash).toBe(deep))
    // The view AND both params come back from history — no second router and
    // no fabricated deep-link state.
    expect(window.location.hash).toBe('#/feed?post=p1&comment=c1')
    expect(viewFromHash(window.location.hash)).toBe('feed')
  })

  it('hashForNavigation preserves a deep link only while staying on its view', () => {
    const deep = '#/feed?post=p1&comment=c1'
    expect(hashForNavigation('feed', deep)).toBe(deep)
    expect(hashForNavigation('grid', deep)).toBe('#/grid')
    expect(hashForNavigation('profile', '#/grid')).toBe('#/profile')
  })
})
