'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

const formatter = (decimals: number) =>
  new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

// Ease-out cubic — perceptually identical to motion's overdamped spring (60/100)
// for the values this component animates (single/double-digit counters).
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

export function NumberTicker({
  value,
  direction = 'up',
  delay = 0,
  className,
  decimalPlaces = 0,
  duration = 1000,
  replayOnEnter = false,
}: {
  value: number;
  direction?: 'up' | 'down';
  className?: string;
  delay?: number;
  decimalPlaces?: number;
  /** Animation duration in ms. Default 1000. */
  duration?: number;
  /** Replay the count-up every time the element scrolls back into view
   *  — scrolling down into view or back up into view — instead of
   *  firing once. Opt-in: callers keep the fire-once behaviour unless
   *  they pass this. */
  replayOnEnter?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [inView, setInView] = useState(false);
  // Mirrors inView so the observer only acts on genuine enter/leave
  // transitions: a repeat "intersecting" callback for the entry that is
  // already on screen must not restart a count-up mid-flight.
  const inViewRef = useRef(false);

  // Trigger when the element scrolls into view. Fire-once mode unobserves
  // after the first entry; replay mode stays observed and resets when
  // the element leaves, so the next entry replays the count-up.
  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (inViewRef.current) continue;
            inViewRef.current = true;
            setInView(true);
            if (!replayOnEnter) observer.unobserve(entry.target);
          } else if (replayOnEnter && inViewRef.current) {
            inViewRef.current = false;
            setInView(false);
          }
        }
      },
      { rootMargin: '0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [replayOnEnter]);

  // Drive the count-up via requestAnimationFrame.
  useEffect(() => {
    if (!inView || !ref.current) return;

    // Reduced motion: no count-up at all — the final value, immediately.
    // This component is JS-driven, so no CSS rule can stop it; the check
    // has to live here. The endpoint mirrors the animation's: 'down'
    // counts toward zero.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      ref.current.textContent = formatter(decimalPlaces).format(direction === 'down' ? 0 : value);
      return;
    }

    const from = direction === 'down' ? value : 0;
    const to = direction === 'down' ? 0 : value;
    const fmt = formatter(decimalPlaces);

    let startTime: number | null = null;
    let raf = 0;

    const tick = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const t = Math.min(elapsed / duration, 1);
      const eased = easeOutCubic(t);
      const current = from + (to - from) * eased;
      if (ref.current) {
        ref.current.textContent = fmt.format(Number(current.toFixed(decimalPlaces)));
      }
      if (t < 1) raf = requestAnimationFrame(tick);
    };

    const delayTimer = setTimeout(() => {
      raf = requestAnimationFrame(tick);
    }, delay * 1000);

    return () => {
      clearTimeout(delayTimer);
      cancelAnimationFrame(raf);
    };
  }, [inView, value, direction, delay, decimalPlaces, duration]);

  return (
    <span
      className={cn('inline-block tabular-nums tracking-wider', className)}
      ref={ref}
    />
  );
}
