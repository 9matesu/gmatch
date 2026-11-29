// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GMatchFeed } from './GMatchFeed';

// Mocks for sound / dependencies
vi.mock('../../utils/sounds', () => ({
  playPress: vi.fn(),
  playWin: vi.fn(),
  playMsgReceive: vi.fn(),
  playLikeOnce: vi.fn(),
}));

// Mock IntersectionObserver
global.IntersectionObserver = vi.fn().mockImplementation((cb) => ({
  observe: vi.fn((el) => {
    cb([{ isIntersecting: true, target: el }]);
  }),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
})) as any;

vi.mock('../../services/imageCache', () => ({
  resolveImage: vi.fn(async (u: string) => u),
  devFetchable: vi.fn(() => null),
  cachedImageFor: vi.fn(() => undefined),
  // local-first chain: a cache miss falls through to the probed remote frame.
  firstValidImage: vi.fn(async (sources: Array<() => Promise<string | null>>) => {
    for (const source of sources) {
      const url = await source();
      if (url) return url;
    }
    return null;
  }),
  probeImage: vi.fn(async (u: string) => u),
}));

describe('GMatchFeed timeline filtering and resilience', () => {
  const mockIdentity = {
    orbitId: 'my-user-id',
    sign: vi.fn(),
  } as any;

  const mockUsers = [
    { id: 'online-author', display_name: 'Online User', online: true },
    { id: 'offline-author', display_name: 'Offline User', online: false, last_seen: '2020-01-01T00:00:00Z' },
  ];

  it('shows a text-only post as a text card and drops only a row with no content', () => {
    const posts: any[] = [
      {
        id: 'text-post-1',
        author_id: 'online-author',
        author_name: 'Online User',
        created_at: new Date().toISOString(),
        caption: 'Text only, no media',
        url: '',
        media: [],
        like_count: 0,
        comment_count: 0,
      },
      {
        id: 'blank-row',
        author_id: 'online-author',
        author_name: 'Online User',
        created_at: new Date().toISOString(),
        caption: '',
        url: '',
        media: [],
        like_count: 0,
        comment_count: 0,
      },
      {
        id: 'valid-post-2',
        author_id: 'online-author',
        author_name: 'Online User',
        created_at: new Date().toISOString(),
        caption: 'Valid working post',
        url: 'https://example.com/valid.jpg',
        like_count: 0,
        comment_count: 0,
      },
    ];

    render(
      <GMatchFeed
        identity={mockIdentity}
        posts={posts}
        stories={[]}
        users={mockUsers}
        feedSort="latest"
      />
    );

    // Text is content: the text-only row is a real card forever, even with
    // zero media fields. The blank row — no words, no bytes — is the only one
    // dropped (no empty cards).
    expect(screen.getByText('Valid working post')).toBeInTheDocument();
    expect(screen.getByText('Text only, no media')).toBeInTheDocument();
    expect(screen.queryByText('(no caption)')).not.toBeInTheDocument();
  });

  it('keeps offline-author posts visible on the timeline so content remains shared', () => {
    const posts: any[] = [
      {
        id: 'offline-p2p-post',
        author_id: 'offline-author',
        author_name: 'Offline User',
        created_at: new Date().toISOString(),
        caption: 'Offline P2P post still attempted',
        url: '/api/objects/obj-123',
        like_count: 0,
        comment_count: 0,
      },
      {
        id: 'online-p2p-post',
        author_id: 'online-author',
        author_name: 'Online User',
        created_at: new Date().toISOString(),
        caption: 'Available online P2P post',
        url: '/api/objects/obj-456',
        like_count: 0,
        comment_count: 0,
      },
    ];

    render(
      <GMatchFeed
        identity={mockIdentity}
        posts={posts}
        stories={[]}
        users={mockUsers}
        feedSort="latest"
      />
    );

    expect(screen.getByText('Available online P2P post')).toBeInTheDocument();
    expect(screen.getByText('Offline P2P post still attempted')).toBeInTheDocument();
  });

  it('keeps a post on the timeline when its media fails to load (never silently removes it)', async () => {
    const posts: any[] = [
      {
        id: 'broken-img-post',
        author_id: 'online-author',
        author_name: 'Online User',
        created_at: new Date().toISOString(),
        caption: 'Broken image post stays visible',
        url: 'https://example.com/broken.jpg',
        like_count: 0,
        comment_count: 0,
      },
    ];

    const { container } = render(
      <GMatchFeed
        identity={mockIdentity}
        posts={posts}
        stories={[]}
        users={mockUsers}
        feedSort="latest"
      />
    );

    expect(screen.getByText('Broken image post stays visible')).toBeInTheDocument();

    const img = container.querySelector('img[src="https://example.com/broken.jpg"]');
    if (img) fireEvent.error(img);

    // The tile may show its unavailable placeholder, but the post itself — and
    // its caption/actions — must stay: a missing seeder is not a deleted post.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText('Broken image post stays visible')).toBeInTheDocument();
  });

  it('opens post lightbox on media click without triggering user profile navigation', async () => {
    const onSelectUser = vi.fn();
    const posts: any[] = [
      {
        id: 'post-click-1',
        author_id: 'online-author',
        author_name: 'Online User',
        created_at: new Date().toISOString(),
        caption: 'Clickable media post',
        url: 'https://example.com/photo.jpg',
        like_count: 5,
        comment_count: 2,
      },
    ];

    const { container } = render(
      <GMatchFeed
        identity={mockIdentity}
        posts={posts}
        stories={[]}
        users={mockUsers}
        feedSort="latest"
        onSelectUser={onSelectUser}
      />
    );

    // A provider URL is painted only after the cache lookup settles — wait for
    // that answer instead of asserting the old first-paint hotlink.
    await waitFor(() => {
      expect(container.querySelector('img[src="https://example.com/photo.jpg"]')).toBeTruthy();
    });
    const mediaContainer = container.querySelector('img[src="https://example.com/photo.jpg"]')?.closest('.cursor-pointer');
    expect(mediaContainer).toBeTruthy();
    fireEvent.click(mediaContainer!);

    expect(onSelectUser).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(document.body.textContent).toContain('Online User');
    });
  });
});
