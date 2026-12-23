import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { NumberTicker } from '@/components/ui/number-ticker';

/* The shared setup's IntersectionObserver never fires, so this file
 * installs a controllable one: each instance records its observed
 * targets and the test fires enter/leave entries by hand. Timers are
 * faked so the rAF count-up can be advanced deterministically. */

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

beforeEach(() => {
  ControllableObserver.instances = [];
  Object.defineProperty(window, 'IntersectionObserver', {
    writable: true,
    value: ControllableObserver,
  });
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

describe('NumberTicker', () => {
  it('counts up once when scrolled into view (default fire-once)', () => {
    const { container } = render(<NumberTicker value={7} duration={600} />);
    const span = container.querySelector('span')!;
    expect(span.textContent).toBe('');

    fireAll(true);
    advance(1000);
    expect(span.textContent).toBe('7');

    // Leaving and re-entering does not replay: the target was
    // unobserved after the first entry, and the figure stays put.
    fireAll(false);
    fireAll(true);
    advance(100);
    expect(span.textContent).toBe('7');
  });

  it('replayOnEnter replays the count-up on every entry, both directions', () => {
    const { container } = render(<NumberTicker value={7} duration={600} replayOnEnter />);
    const span = container.querySelector('span')!;

    // First entry (scrolling down): counts up to the final value.
    fireAll(true);
    advance(1000);
    expect(span.textContent).toBe('7');

    // Scroll away, then back up into view: the count-up starts over —
    // part-way through the replay the figure is mid-count, not final.
    fireAll(false);
    fireAll(true);
    advance(100);
    expect(span.textContent).not.toBe('7');
    expect(span.textContent).not.toBe('');
    advance(1000);
    expect(span.textContent).toBe('7');

    // And again on the next entry.
    fireAll(false);
    fireAll(true);
    advance(100);
    expect(span.textContent).not.toBe('7');
    advance(1000);
    expect(span.textContent).toBe('7');
  });

  it('replayOnEnter under reduced motion shows the final value, no animation', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    const { container } = render(<NumberTicker value={7} duration={600} replayOnEnter />);
    const span = container.querySelector('span')!;

    fireAll(true);
    expect(span.textContent).toBe('7');

    fireAll(false);
    fireAll(true);
    expect(span.textContent).toBe('7');
  });
});
