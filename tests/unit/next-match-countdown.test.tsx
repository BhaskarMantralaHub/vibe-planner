import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { NextMatchHero, type Match } from '@/app/(tools)/cricket/components/MatchSchedule';

/* The Home hero countdown sweep: with animateCountdownOnView the figures
 * count up (NumberTicker) once when the block first scrolls into view,
 * then hand back to the live RollingNumber digits. Without the opt-in
 * (the Matches page) the digits are RollingNumber from the start and
 * no ticker ever appears.
 *
 * The shared setup's IntersectionObserver never fires, so this file
 * installs a controllable one, mirroring number-ticker.test.tsx. */

class ControllableObserver {
  static instances: ControllableObserver[] = [];
  private callback: IntersectionObserverCallback;
  private targets = new Set<Element>();

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    ControllableObserver.instances.push(this);
  }

  observe = (el: Element) => { this.targets.add(el); };
  unobserve = (el: Element) => { this.targets.delete(el); };
  disconnect = () => { this.targets.clear(); };

  fire(isIntersecting: boolean) {
    const entries = [...this.targets].map(
      (target) => ({ isIntersecting, target }) as IntersectionObserverEntry,
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

const originalObserver = window.IntersectionObserver;
const originalMatchMedia = window.matchMedia;

function fireAll(isIntersecting: boolean) {
  act(() => {
    for (const instance of ControllableObserver.instances) instance.fire(isIntersecting);
  });
}

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms); });
}

function setReducedMotion(reduce: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }),
  });
}

/** A league fixture ten days out, so all three countdown blocks render. */
function futureMatch(): Match {
  const d = new Date();
  d.setDate(d.getDate() + 10);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return {
    id: 'm1',
    opponent: 'Avatars',
    match_date: iso,
    match_time: '08:30',
    venue: 'Altamont Park - BaseBall',
    match_type: 'league',
    overs: 20,
    status: 'upcoming',
  };
}

const heroProps = {
  isAdmin: false,
  onMenuOpen: () => {},
  openMenuId: null,
  menuBtnRef: { current: null },
};

/** NumberTicker spans carry tracking-wider; RollingNumber's carry whitespace-nowrap. */
const tickerCount = (c: HTMLElement) => c.querySelectorAll('span.tracking-wider').length;
const rollingCount = (c: HTMLElement) => c.querySelectorAll('span.whitespace-nowrap').length;

beforeEach(() => {
  ControllableObserver.instances = [];
  Object.defineProperty(window, 'IntersectionObserver', {
    writable: true,
    value: ControllableObserver,
  });
  setReducedMotion(false);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window, 'IntersectionObserver', {
    writable: true,
    value: originalObserver,
  });
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: originalMatchMedia,
  });
});

describe('NextMatchHero countdown', () => {
  it('renders plain rolling digits without the opt-in, and never sweeps', () => {
    const { container } = render(<NextMatchHero match={futureMatch()} {...heroProps} />);
    expect(rollingCount(container)).toBe(3);
    expect(tickerCount(container)).toBe(0);

    fireAll(true);
    advance(2000);
    expect(tickerCount(container)).toBe(0);
    expect(rollingCount(container)).toBe(3);
  });

  it('sweeps once on first entry, hands back to the rolling digits, and does not replay on re-entry', () => {
    const { container } = render(
      <NextMatchHero match={futureMatch()} {...heroProps} animateCountdownOnView />,
    );
    // Before the block scrolls into view: the plain rolling digits.
    expect(tickerCount(container)).toBe(0);
    expect(rollingCount(container)).toBe(3);

    // First entry: every countdown block swaps to its count-up ticker.
    fireAll(true);
    expect(tickerCount(container)).toBe(3);
    expect(rollingCount(container)).toBe(0);

    // The sweep finishes and hands the figures back to RollingNumber,
    // which owns the live minute tick from then on.
    advance(2000);
    expect(tickerCount(container)).toBe(0);
    expect(rollingCount(container)).toBe(3);

    // Scroll away and back (either direction): no second sweep — the
    // animation fires once per page load.
    fireAll(false);
    fireAll(true);
    expect(tickerCount(container)).toBe(0);
    expect(rollingCount(container)).toBe(3);
    advance(2000);
    expect(tickerCount(container)).toBe(0);
    expect(rollingCount(container)).toBe(3);
  });

  it('does not sweep under prefers-reduced-motion', () => {
    setReducedMotion(true);
    const { container } = render(
      <NextMatchHero match={futureMatch()} {...heroProps} animateCountdownOnView />,
    );
    fireAll(true);
    advance(2000);
    expect(tickerCount(container)).toBe(0);
    expect(rollingCount(container)).toBe(3);
  });
});
