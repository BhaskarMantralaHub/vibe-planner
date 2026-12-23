import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import SeasonRecord from '@/app/(tools)/cricket/components/SeasonRecord';

/* The shared test setup mocks IntersectionObserver as never
 * intersecting, so an animated figure keeps its (still empty) ticker
 * span — exactly what distinguishes the animated path from the static
 * one in these assertions. */

describe('SeasonRecord number animation (Home opt-in)', () => {
  it('renders the figures as plain text by default', () => {
    const { container } = render(
      <SeasonRecord wins={6} losses={1} played={7} form={['won']} showForm />,
    );
    expect(container.textContent).toContain('6');
    expect(container.textContent).toContain('1');
    expect(container.textContent).toContain('7 played');
  });

  it('animateNumbers swaps the figures for scroll-triggered tickers', () => {
    const { container } = render(
      <SeasonRecord wins={6} losses={1} played={7} form={['won']} showForm animateNumbers />,
    );
    // The words and the form chips render as ever; the digits live in
    // ticker spans that stay empty until the block scrolls into view.
    expect(container.textContent).toContain('won');
    expect(container.textContent).toContain('lost');
    expect(container.textContent).not.toContain('6');
    expect(container.textContent).not.toContain('7 played');
  });
});
