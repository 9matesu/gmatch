// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PlayerRoster } from './PlayerRoster';

const storage: Record<string, string> = {};
vi.stubGlobal('localStorage', {
  getItem: (k: string) => storage[k] ?? null,
  setItem: (k: string, v: string) => { storage[k] = v; },
  removeItem: (k: string) => { delete storage[k]; },
  clear: () => { Object.keys(storage).forEach((k) => delete storage[k]); },
});

describe('PlayerRoster profile pictures', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('marks a cross-node peer as Other node, not Online', () => {
    const players = [
      {
        id: 'cross-1',
        display_name: 'Sleeves',
        pfp_url: null,
        tags: [],
        queueStatus: 'online' as const,
        crossNode: true,
      },
    ];
    render(<PlayerRoster players={players} selfId="self-id" spectateRequesting={null} />);
    expect(screen.getByText('Other node')).toBeTruthy();
    expect(screen.queryByText('Online')).toBeNull();
  });

  it('renders profile picture from player.pfp_url', () => {
    const players = [
      {
        id: 'user-1',
        display_name: 'Alice',
        pfp_url: 'https://example.com/alice.jpg',
        tags: [],
        queueStatus: 'online' as const,
      },
    ];
    const { container } = render(<PlayerRoster players={players} selfId="self-id" spectateRequesting={null} />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://example.com/alice.jpg');
  });

  it('renders profile picture from profilePics map when player.pfp_url is null', () => {
    const players = [
      {
        id: 'user-2',
        display_name: 'Bob',
        pfp_url: null,
        tags: [],
        queueStatus: 'online' as const,
      },
    ];
    const profilePics = { 'user-2': 'https://example.com/bob.jpg' };
    const { container } = render(
      <PlayerRoster players={players} selfId="self-id" spectateRequesting={null} profilePics={profilePics} />
    );
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://example.com/bob.jpg');
  });

  it('falls back to users list pfp_url when player.pfp_url is null', () => {
    const players = [
      {
        id: 'user-3',
        display_name: 'Charlie',
        pfp_url: null,
        tags: [],
        queueStatus: 'online' as const,
      },
    ];
    const users = [
      {
        id: 'user-3',
        display_name: 'Charlie',
        pfp_url: 'https://example.com/charlie.jpg',
      } as any,
    ];
    const { container } = render(<PlayerRoster players={players} selfId="self-id" spectateRequesting={null} users={users} />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://example.com/charlie.jpg');
  });

  it('falls back to localStorage orbit_pfp_url for self when player.pfp_url is null', () => {
    const players = [
      {
        id: 'self-id',
        display_name: 'Self',
        pfp_url: null,
        tags: [],
        queueStatus: 'online' as const,
      },
    ];
    localStorage.setItem('orbit_pfp_url', 'https://example.com/self.jpg');
    const { container } = render(<PlayerRoster players={players} selfId="self-id" spectateRequesting={null} />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://example.com/self.jpg');
  });
});

describe('PlayerRoster card strip', () => {
  const player = (over: Record<string, unknown> = {}) => ({
    id: 'peer-1',
    display_name: 'Peer One',
    pfp_url: null,
    tags: [],
    queueStatus: 'online' as const,
    ...over,
  });

  it('shows a peer\'s real cards as a compact rarity-coded strip', () => {
    const { container } = render(
      <PlayerRoster
        players={[player({ cards: [
          { id: 'card-1', name: 'Golden Trophy', rarity: 'gold', frame: 'gold-frame', value: 1500 },
        ], card_count: 1 })]}
        selfId="self-id"
        spectateRequesting={null}
      />,
    );
    const strip = container.querySelector('[data-testid="player-cards"]');
    expect(strip).not.toBeNull();
    const chip = container.querySelector('[data-testid="player-card"]');
    expect(chip?.getAttribute('title')).toContain('Golden Trophy');
    expect(chip?.className).toContain('text-rarity-gold');
  });

  it('includes the self row in the card strip', () => {
    const { container } = render(
      <PlayerRoster
        players={[player({ id: 'self-id', cards: [
          { id: 'card-self', name: 'Mine', rarity: 'common', frame: 'chrome', value: 4 },
        ], card_count: 1 })]}
        selfId="self-id"
        spectateRequesting={null}
      />,
    );
    expect(container.querySelector('[data-testid="player-card"]')?.getAttribute('title')).toContain('Mine');
  });

  it('renders no strip for a user with no cards', () => {
    const { queryByTestId } = render(
      <PlayerRoster
        players={[player({ cards: [], card_count: 0 }), player({ id: 'peer-2', display_name: 'Peer Two' })]}
        selfId="self-id"
        spectateRequesting={null}
      />,
    );
    expect(queryByTestId('player-cards')).toBeNull();
    expect(queryByTestId('player-card')).toBeNull();
    expect(screen.getByText('Peer One')).toBeTruthy();
  });

  it('caps the strip at three chips and shows the remaining count', () => {
    const { container } = render(
      <PlayerRoster
        players={[player({ cards: [
          { id: 'c1', name: 'One', rarity: 'common', frame: 'chrome', value: 1 },
          { id: 'c2', name: 'Two', rarity: 'copper', frame: 'chrome', value: 100 },
          { id: 'c3', name: 'Three', rarity: 'silver', frame: 'chrome', value: 500 },
        ], card_count: 7 })]}
        selfId="self-id"
        spectateRequesting={null}
      />,
    );
    expect(container.querySelectorAll('[data-testid="player-card"]')).toHaveLength(3);
    expect(container.querySelector('[data-testid="player-card-count"]')?.textContent).toContain('4');
  });
});
