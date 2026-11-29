// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Brand } from './Brand';
import { LOGO } from './tokens';

describe('Brand', () => {
  it('renders one mark + wordmark lockup from the token asset', () => {
    const { container } = render(<Brand />);
    const mark = container.querySelector('img');
    expect(mark, 'a mark must render').not.toBeNull();
    expect(mark?.getAttribute('src')).toBe(LOGO.markSrc);
    expect(mark?.className).toContain('w-(--logo-mark-size)');
    expect(screen.getByText('gMatch')).toBeInTheDocument();
    expect(container.firstElementChild?.className).toContain('gap-(--logo-gap)');
  });

  it('keeps the compact and hero variants on the same lockup contract', () => {
    const { container: compact } = render(<Brand size="compact" />);
    expect(compact.querySelector('img')?.className).toContain('w-(--logo-mark-size-sm)');
    expect(screen.getByText('gMatch')).toBeInTheDocument();

    const { container: hero } = render(<Brand size="hero" />);
    expect(hero.querySelector('img')?.className).toContain('w-(--logo-mark-size-hero)');
  });

  it('tints the shipped dark mark for dark chrome, restoring it in the light theme', () => {
    const { container } = render(<Brand />);
    const mark = container.querySelector('img');
    expect(mark?.className).toContain('object-contain');
    expect(mark?.className).toContain('invert');
    expect(mark?.className).toContain('[html.theme-light_&]:invert-0');
  });

  it('announces the mark alone by the brand name, never a bare image', () => {
    const { container } = render(<Brand markOnly />);
    expect(screen.getByRole('img', { name: 'gMatch' })).toBeInTheDocument();
    expect(screen.queryByText('gMatch')).toBeNull();
    // No wordmark: no gap or 5rem floor to push the mark off a compact tile.
    expect(container.firstElementChild?.className).not.toContain('gap-(--logo-gap)');
    expect(container.firstElementChild?.className).not.toContain('min-w-(--logo-min-width)');
  });
});
