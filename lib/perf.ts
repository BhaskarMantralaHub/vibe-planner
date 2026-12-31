/**
 * Permanent, lightweight performance instrumentation — step 0 of the
 * data-loading performance plan (steps 1–4 of that plan are judged
 * against the baseline these marks produce, so this stays in the code).
 *
 * Usage:
 *   const perfToken = perfStart('cricket:loadAll');
 *   …async work…
 *   perfEnd('cricket:loadAll', perfToken, { rows: 42 });
 *
 * perfEnd turns the mark pair into a performance.measure (visible in
 * DevTools → Performance) and logs one greppable line:
 *   [perf] cricket:loadAll 812ms { rows: 42 }
 *
 * The token matters: overlapping measurements with the SAME name (React
 * StrictMode double-invoked effects, concurrent loadAll callers on a
 * cold open) must not share a mark. A shared mark gets overwritten by
 * the second start, so the first end measures from the second start
 * (silently under-reporting) and clears the mark out from under the
 * second measurement, which then never logs at all. Each perfStart
 * therefore returns a unique token; perfEnd measures and clears by
 * token only, never by the shared name.
 *
 * Everything is defensive: it no-ops where the Performance API is
 * missing and can never throw into app code.
 */

let seq = 0;

function perfAvailable(): boolean {
  return (
    typeof performance !== 'undefined' &&
    typeof performance.mark === 'function' &&
    typeof performance.measure === 'function'
  );
}

/**
 * Starts a measurement and returns its unique token, or undefined when
 * the Performance API is unavailable (perfEnd treats an undefined token
 * as a no-op, so callers never need to branch).
 */
export function perfStart(name: string): string | undefined {
  if (!perfAvailable()) return undefined;
  const token = `${name}:start:${++seq}`;
  try {
    performance.mark(token);
  } catch {
    // Instrumentation must never break the app.
    return undefined;
  }
  return token;
}

export function perfEnd(
  name: string,
  token: string | undefined,
  detail?: Record<string, unknown>,
): void {
  if (!perfAvailable() || !token) return;
  try {
    performance.measure(token, token);
    const entries = performance.getEntriesByName(token, 'measure');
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
      performance.clearMarks(token);
      performance.clearMeasures(token);
    } catch {
      // Clearing is best-effort.
    }
  }
}
