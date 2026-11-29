// @vitest-environment jsdom
// The main-shell profile is ONE column (header + tabs + grids) until a post is
// opened. Clicking a post makes a second column appear and pushes the first
// narrower; closing removes it again. No empty column, no overlay, no second
// selection state — `activePost` from the existing hook drives the template.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { GMatchProfile } from './GMatchProfile';
import type { FeedPost } from '../feed/GMatchFeed';

vi.mock('../../hooks/useCropper', () => ({
  useCropper: () => ({ crop: vi.fn(), cropper: null }),
}));
vi.mock('../../utils/sounds', () => ({ playPress: vi.fn(), playWin: vi.fn() }));
vi.mock('../../utils/profile', () => ({ saveUserProfile: vi.fn() }));

/** A stateful stand-in so clicking a card actually opens the post and the X
 *  closes it — the hook decides WHERE `expandedNode` renders. */
vi.mock('../feed/useProfilePostLightbox', () => ({
  useProfilePostLightbox: () => {
    const [active, setActive] = useState<FeedPost | null>(null);
    return {
      activePost: active,
      openPost: (p: FeedPost) => setActive(p),
      closePost: () => setActive(null),
      expandedNode: active ? (
        <div data-testid="expanded-post">
          <button type="button" onClick={() => setActive(null)}>Close detail</button>
        </div>
      ) : null,
      modals: null,
      toggleLike: vi.fn(),
      toggleSave: vi.fn(),
      openShare: vi.fn(),
      openRepost: vi.fn(),
      likedOf: () => false,
      savedOf: () => false,
      likeCountOf: () => 0,
    };
  },
}));

const CLOSED = 'grid-cols-[minmax(0,1fr)]';
const OPEN = 'md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]';

const identity = { orbitId: 'me', publicKeyHex: 'pk' } as any;
const myUser = { id: 'me', display_name: 'Me' };
const posts = [{
  id: 'p-1', author_id: 'me', url: '', caption: 'first words',
  created_at: '2026-10-26T12:00:00.000Z', like_count: 0,
}] as unknown as FeedPost[];

function renderProfile() {
  return render(<GMatchProfile identity={identity} myUser={myUser} posts={posts} cards={[]} />);
}

describe('GMatchProfile detail makes room instead of overlaying', () => {
  beforeEach(() => { try { window.localStorage?.clear() } catch {} });

  it('closed: one column, header inside column 1, no detail pane at all', () => {
    renderProfile();
    const columns = screen.getByTestId('profile-columns');
    expect(columns.className).toContain(CLOSED);
    expect(columns.className).not.toContain(OPEN);
    // Header lives in column 1, above the browsing grid.
    expect(within(columns.firstElementChild as HTMLElement).getByRole('button', { name: 'Change profile photo' })).toBeInTheDocument();
    expect(screen.getByTestId('profile-post-grid')).toBeInTheDocument();
    expect(screen.queryByTestId('profile-detail-pane')).toBeNull();
    expect(screen.queryByTestId('expanded-post')).toBeNull();
  });

  it('open: a second column appears, pushes the first narrower and keeps the grid', () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    const columns = screen.getByTestId('profile-columns');
    expect(columns.className).toContain(OPEN);
    expect(columns.className).not.toContain(CLOSED);
    const pane = screen.getByTestId('profile-detail-pane');
    expect(pane).toContainElement(screen.getByTestId('expanded-post'));
    // The detail is the SECOND grid item at every width — no left-side detail
    // variant — and sticks to the scroll port while column 1 is long.
    expect(columns.lastElementChild).toBe(pane);
    expect(pane.className).toContain('md:sticky');
    expect(pane.className).toContain('md:top-0');
    expect(screen.getByTestId('profile-post-grid')).toBeInTheDocument();
    // Header is still in column 1 while the detail column is open.
    expect(within(columns.firstElementChild as HTMLElement).getByRole('button', { name: 'Change profile photo' })).toBeInTheDocument();
    // House motion keyframes only, gated for reduced motion.
    expect(pane.className).toContain('motion-safe:animate-orbit-fade-in');
    expect(pane.querySelector('aside')?.className).toContain('motion-safe:animate-orbit-slide-up');
  });

  it('close: the detail column unmounts and the grid returns to one column', () => {
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }));
    expect(screen.getByTestId('expanded-post')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close detail' }));
    expect(screen.queryByTestId('expanded-post')).toBeNull();
    expect(screen.queryByTestId('profile-detail-pane')).toBeNull();
    expect(screen.getByTestId('profile-columns').className).toContain(CLOSED);
    expect(screen.getByTestId('profile-post-grid')).toBeInTheDocument();
  });
});
