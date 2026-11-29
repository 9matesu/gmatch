// @vitest-environment jsdom
// A bare content address (64-hex sha256 / 40-hex legacy btih) is a CONTENT
// address, not a node path. It must take the ObjectImage ladder with the hash
// passed through, never CachedImg (which would mount `<base>/<hash>` — a doomed
// URL) — and the availability callbacks keep the reversible hide honest.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { GMatchFeed } from './GMatchFeed';

vi.mock('../../utils/sounds', () => ({
  playPress: vi.fn(), playWin: vi.fn(), playMsgReceive: vi.fn(), playLikeOnce: vi.fn(),
}));

vi.mock('../../services/imageCache', () => ({
  resolveImage: vi.fn(async (u: string) => u),
  devFetchable: vi.fn(() => null),
  cachedImageFor: vi.fn(() => undefined),
  firstValidImage: vi.fn(async () => null),
  probeImage: vi.fn(async () => null),
}));

vi.mock('../ObjectImage', () => ({
  ObjectImage: (props: any) => (
    <div data-testid="object-image" data-hash={props.contentHash} data-url={props.contentUrl}>
      <button type="button" data-testid="unavailable" onClick={(e) => { e.stopPropagation(); props.onMediaUnavailable?.(); }} />
      <button type="button" data-testid="loaded" onClick={(e) => { e.stopPropagation(); props.onLoad?.(); }} />
    </div>
  ),
}));

vi.mock('../../ui/CachedImg', () => ({
  default: (props: any) => <img data-testid="cached-img" src={props.src} alt="" />,
}));

global.IntersectionObserver = vi.fn().mockImplementation((cb) => ({
  observe: vi.fn((el) => cb([{ isIntersecting: true, target: el }])),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
})) as any;

const HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const LEGACY = '68079ad0993de49691e5a4448c39d4889e7e00d6';
const identity = { orbitId: 'me', sign: vi.fn() } as any;

const post = (over: any = {}) => ({
  id: 'bare-hash-post',
  author_id: 'me',
  author_name: 'Me',
  created_at: new Date().toISOString(),
  caption: 'a picture addressed by content',
  url: HASH,
  mime_type: 'image/jpeg',
  like_count: 0,
  comment_count: 0,
  ...over,
});

const renderFeed = (posts: any[]) => render(
  <GMatchFeed identity={identity} posts={posts} stories={[]} users={[]} feedSort="latest" />,
);

describe('GMatchFeed bare content addresses', () => {
  it('routes a bare sha256 to ObjectImage with the hash, not a doomed cached URL', () => {
    const { container } = renderFeed([post()]);
    const img = screen.getByTestId('object-image');
    expect(img.getAttribute('data-hash')).toBe(HASH);
    expect(img.getAttribute('data-url')).toBe(HASH);
    expect(container.querySelector('[data-testid="cached-img"]')).toBeNull();
  });

  it('routes a legacy 40-hex btih through the same ladder', () => {
    renderFeed([post({ url: LEGACY })]);
    expect(screen.getByTestId('object-image').getAttribute('data-hash')).toBe(LEGACY);
  });

  it('routes a bare hash carousel item to ObjectImage too', () => {
    renderFeed([post({
      media: [
        { id: 'a', url: HASH, mime_type: 'image/png' },
        { id: 'b', url: '/api/objects/working', mime_type: 'image/png' },
      ],
    })]);
    expect(screen.getByTestId('object-image').getAttribute('data-hash')).toBe(HASH);
  });

  it('wires the availability callbacks: a miss collapses, local bytes promote back', () => {
    const { container } = renderFeed([post()]);
    const article = container.querySelector('article') as HTMLElement;
    expect(article.className).not.toContain('h-0');

    fireEvent.click(screen.getByTestId('unavailable'));
    expect(article.className).toContain('h-0');
    expect(screen.queryByText('a picture addressed by content')).toBeNull();

    fireEvent.click(screen.getByTestId('loaded'));
    expect(article.className).not.toContain('h-0');
    expect(screen.getByText('a picture addressed by content')).toBeTruthy();
  });
});
