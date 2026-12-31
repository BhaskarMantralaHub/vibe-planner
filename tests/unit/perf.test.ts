import { describe, it, expect, vi, afterEach } from 'vitest';
import { perfStart, perfEnd } from '@/lib/perf';

/** Controllable fake Performance API: time only moves when advance() is called. */
function fakePerformance() {
  const marks = new Map<string, number>();
  const entries: { name: string; entryType: string; duration: number }[] = [];
  let now = 1_000;
  return {
    advance(ms: number) {
      now += ms;
    },
    mark(name: string) {
      marks.set(name, now);
    },
    measure(name: string, startMark: string) {
      const start = marks.get(startMark);
      if (start === undefined) throw new Error(`no mark ${startMark}`);
      entries.push({ name, entryType: 'measure', duration: now - start });
    },
    getEntriesByName(name: string, type?: string) {
      return entries.filter(
        (e) => e.name === name && (type === undefined || e.entryType === type),
      );
    },
    clearMarks(name?: string) {
      if (name) marks.delete(name);
    },
    clearMeasures(name?: string) {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].entryType === 'measure' && (!name || entries[i].name === name)) {
          entries.splice(i, 1);
        }
      }
    },
  };
}

describe('perf instrumentation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('logs the measured duration with the [perf] prefix', () => {
    const fake = fakePerformance();
    vi.stubGlobal('performance', fake);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

    const token = perfStart('cricket:loadAll');
    fake.advance(812);
    perfEnd('cricket:loadAll', token);

    expect(debug).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledWith('[perf] cricket:loadAll 812ms');
  });

  it('passes detail through to the log line', () => {
    const fake = fakePerformance();
    vi.stubGlobal('performance', fake);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

    const token = perfStart('league-stats:raw-innings');
    fake.advance(120);
    perfEnd('league-stats:raw-innings', token, { battingRows: 495, bowlingRows: 288 });

    expect(debug).toHaveBeenCalledWith(
      '[perf] league-stats:raw-innings 120ms',
      { battingRows: 495, bowlingRows: 288 },
    );
  });

  it('two interleaved measurements with the same name stay independent', () => {
    // Regression: with a shared per-name start mark, the second start
    // overwrote the first, the first end measured from the second start
    // (under-reporting) and cleared the mark, and the second end logged
    // nothing. StrictMode double-effects and concurrent cold-open
    // loadAll callers hit exactly this overlap.
    const fake = fakePerformance();
    vi.stubGlobal('performance', fake);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

    const first = perfStart('cricket:loadAll'); // t = 1000
    fake.advance(100);
    const second = perfStart('cricket:loadAll'); // t = 1100
    fake.advance(50);
    perfEnd('cricket:loadAll', first); // 150ms from its own start
    fake.advance(25);
    perfEnd('cricket:loadAll', second); // 75ms from its own start

    expect(first).not.toBe(second);
    expect(debug).toHaveBeenCalledTimes(2);
    expect(debug).toHaveBeenNthCalledWith(1, '[perf] cricket:loadAll 150ms');
    expect(debug).toHaveBeenNthCalledWith(2, '[perf] cricket:loadAll 75ms');
  });

  it('perfEnd without a start mark stays silent and does not throw', () => {
    vi.stubGlobal('performance', fakePerformance());
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

    expect(() => perfEnd('never:started', 'never:started:start:999')).not.toThrow();
    expect(() => perfEnd('never:started', undefined)).not.toThrow();
    expect(debug).not.toHaveBeenCalled();
  });

  it('no-ops when the Performance API is unavailable', () => {
    vi.stubGlobal('performance', undefined);
    expect(() => {
      const token = perfStart('cricket:loadAll');
      expect(token).toBeUndefined();
      perfEnd('cricket:loadAll', token);
    }).not.toThrow();
  });
});
