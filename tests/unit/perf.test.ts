import { describe, it, expect, vi, afterEach } from 'vitest';
import { perfStart, perfEnd } from '@/lib/perf';

/** Controllable fake Performance API: time only moves when advance() is called. */
function fakePerformance() {
  const marks = new Map<string, number>();
  const measures: { name: string; duration: number }[] = [];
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
      measures.push({ name, duration: now - start });
    },
    getEntriesByName(name: string) {
      return measures.filter((m) => m.name === name);
    },
    clearMarks(name?: string) {
      if (name) marks.delete(name);
    },
    clearMeasures(name?: string) {
      for (let i = measures.length - 1; i >= 0; i--) {
        if (!name || measures[i].name === name) measures.splice(i, 1);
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

    perfStart('cricket:loadAll');
    fake.advance(812);
    perfEnd('cricket:loadAll');

    expect(debug).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledWith('[perf] cricket:loadAll 812ms');
  });

  it('passes detail through to the log line', () => {
    const fake = fakePerformance();
    vi.stubGlobal('performance', fake);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

    perfStart('league-stats:raw-innings');
    fake.advance(120);
    perfEnd('league-stats:raw-innings', { battingRows: 495, bowlingRows: 288 });

    expect(debug).toHaveBeenCalledWith(
      '[perf] league-stats:raw-innings 120ms',
      { battingRows: 495, bowlingRows: 288 },
    );
  });

  it('perfEnd without a start mark stays silent and does not throw', () => {
    vi.stubGlobal('performance', fakePerformance());
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

    expect(() => perfEnd('never:started')).not.toThrow();
    expect(debug).not.toHaveBeenCalled();
  });

  it('no-ops when the Performance API is unavailable', () => {
    vi.stubGlobal('performance', undefined);
    expect(() => {
      perfStart('cricket:loadAll');
      perfEnd('cricket:loadAll');
    }).not.toThrow();
  });
});
