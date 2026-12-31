/**
 * Permanent, lightweight performance instrumentation — step 0 of the
 * data-loading performance plan (steps 1–4 of that plan are judged
 * against the baseline these marks produce, so this stays in the code).
 *
 * Usage:
 *   perfStart('cricket:loadAll');
 *   …async work…
 *   perfEnd('cricket:loadAll', { rows: 42 });
 *
 * perfEnd turns the mark pair into a performance.measure (visible in
 * DevTools → Performance) and logs one greppable line:
 *   [perf] cricket:loadAll 812ms { rows: 42 }
 *
 * Everything is defensive: it no-ops where the Performance API is
 * missing and can never throw into app code.
 */

const START_SUFFIX = ':start';

function perfAvailable(): boolean {
  return (
    typeof performance !== 'undefined' &&
    typeof performance.mark === 'function' &&
    typeof performance.measure === 'function'
  );
}

export function perfStart(name: string): void {
  if (!perfAvailable()) return;
  try {
    performance.mark(`${name}${START_SUFFIX}`);
  } catch {
    // Instrumentation must never break the app.
  }
}

export function perfEnd(name: string, detail?: Record<string, unknown>): void {
  if (!perfAvailable()) return;
  const startMark = `${name}${START_SUFFIX}`;
  try {
    performance.measure(name, startMark);
    const entries = performance.getEntriesByName(name, 'measure');
    const last = entries[entries.length - 1];
    if (last) {
      console.debug(
        `[perf] ${name} ${Math.round(last.duration)}ms`,
        ...(detail ? [detail] : []),
      );
    }
  } catch {
    // No matching start mark (or an unsupported environment) — stay silent.
  } finally {
    try {
      performance.clearMarks(startMark);
      performance.clearMeasures(name);
    } catch {
      // Clearing is best-effort.
    }
  }
}
