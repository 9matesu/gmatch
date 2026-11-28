// @vitest-environment jsdom
// A peer's pfp must resolve through the ONE verified content ladder (Avatar),
// not a bespoke ObjectImage + initial-letter overlay that never showed a
// cross-node picture in Electron. Avatar owns its own geometric fallback, so
// this surface hands it the ref and never renders a blank frame.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GMatchProfile } from './GMatchProfile';

vi.mock('../../hooks/useCropper', () => ({
  useCropper: () => ({ crop: vi.fn().mockResolvedValue({ dataUrl: 'data:image/jpeg;base64,cropped', file: null }), cropper: null }),
}));
vi.mock('../../utils/sounds', () => ({ playPress: vi.fn(), playWin: vi.fn() }));
vi.mock('../../utils/profile', () => ({ saveUserProfile: vi.fn().mockResolvedValue({ ok: true, status: 200 }) }));

/** Avatar is the single resolver; pin what the profile hands it. */
vi.mock('../Avatar', () => ({
  Avatar: ({ id, imageUrl, fill }: any) => (
    <div data-testid="avatar" data-id={id || ''} data-url={imageUrl || ''} data-fill={String(fill)} />
  ),
}));

const identity = { orbitId: 'user_123', publicKeyHex: 'pk', privateKeyHex: 'sk' } as any;
const myUser = { id: 'user_123', display_name: 'Alice', pfp_url: '/api/objects/pfp-1' };

function renderProfile(overrides: Partial<React.ComponentProps<typeof GMatchProfile>> = {}) {
  return render(
    <GMatchProfile
      identity={identity}
      myUser={myUser}
      profilePic="/api/objects/pfp-1"
      posts={[]}
      cards={[]
      }
      {...overrides}
    />,
  );
}

describe('GMatchProfile avatar', () => {
  it('hands the profile photo to Avatar with the owning id and fill', () => {
    renderProfile();
    const avatar = screen.getByTestId('avatar');
    expect(avatar).toHaveAttribute('data-url', '/api/objects/pfp-1');
    expect(avatar).toHaveAttribute('data-id', 'user_123');
    expect(avatar).toHaveAttribute('data-fill', 'true');
  });

  it('never renders a blank frame or an initial-letter stand-in', () => {
    renderProfile();
    expect(screen.getByTestId('avatar')).toBeInTheDocument();
    // The old pfpDead overlay rendered "A" on a stuck signed fetch. No second
    // resolver means that display mark is gone for good.
    expect(screen.queryByText('A')).toBeNull();
  });

  it('still uses Avatar (its own fallback) when the profile has no photo', () => {
    renderProfile({ profilePic: '', myUser: { ...myUser, pfp_url: '' } });
    expect(screen.getByTestId('avatar')).toHaveAttribute('data-url', '');
  });
});
