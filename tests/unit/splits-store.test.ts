import { describe, it, expect, vi, beforeEach } from 'vitest';

/* ── Supabase mock ──────────────────────────────────────────────────── */
// Same chainable-builder pattern as umpiring-store.test.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockQuery: any = {};
const chainMethods = ['select', 'insert', 'update', 'delete', 'upsert', 'eq', 'is', 'in', 'order', 'limit'];
for (const m of chainMethods) mockQuery[m] = vi.fn().mockReturnValue(mockQuery);
mockQuery.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
mockQuery.then = vi.fn((resolve: any) => {
  resolve({ data: [], error: null });
  return Promise.resolve();
});

const mockSupabase = { from: vi.fn().mockReturnValue(mockQuery) };

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseClient: () => mockSupabase,
  isCloudMode: () => true,
}));

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: { getState: () => ({ currentTeamId: 'team-1' }) },
}));

vi.mock('sonner', () => ({
  toast: Object.assign(() => {}, {
    success: () => {},
    error: () => {},
    warning: () => {},
    loading: () => 1,
    dismiss: () => {},
  }),
}));

import { useSplitsStore } from '@/stores/splits-store';
import { useUIStore } from '@/stores/ui-store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fromCalls = () => (mockSupabase.from as any).mock.calls.length as number;

beforeEach(() => {
  mockSupabase.from = vi.fn().mockReturnValue(mockQuery);
  for (const m of chainMethods) mockQuery[m].mockClear();
  mockQuery.maybeSingle.mockClear();
  useSplitsStore.setState({
    splits: [],
    shares: [],
    settlements: [],
    loading: false,
    loadedSeasonIds: new Set<string>(),
    loadedAtBySeasonId: new Map<string, number>(),
  });
  useUIStore.setState({ inflightCount: 0 });
});

/* ══════════════════════════════════════════════════════════════════════
 * loadSplits — TTL guard (step 1 of the data-loading performance plan)
 * ════════════════════════════════════════════════════════════════════ */
describe('loadSplits — TTL guard', () => {
  it('skips the refetch while the season is fresh', async () => {
    await useSplitsStore.getState().loadSplits('season-1');
    const afterFirst = fromCalls();
    expect(afterFirst).toBeGreaterThan(0);
    expect(useSplitsStore.getState().loadedAtBySeasonId.has('season-1')).toBe(true);

    await useSplitsStore.getState().loadSplits('season-1');
    expect(fromCalls()).toBe(afterFirst);
  });

  it('still loads a different season', async () => {
    await useSplitsStore.getState().loadSplits('season-1');
    const afterFirst = fromCalls();

    await useSplitsStore.getState().loadSplits('season-2');
    expect(fromCalls()).toBeGreaterThan(afterFirst);
  });

  it('refetches once the season is stale', async () => {
    await useSplitsStore.getState().loadSplits('season-1');
    const afterFirst = fromCalls();

    useSplitsStore.setState({
      loadedAtBySeasonId: new Map([['season-1', Date.now() - 180_001]]),
    });
    await useSplitsStore.getState().loadSplits('season-1');
    expect(fromCalls()).toBeGreaterThan(afterFirst);
  });

  it('force bypasses the guard (the manual Refresh button)', async () => {
    await useSplitsStore.getState().loadSplits('season-1');
    const afterFirst = fromCalls();

    await useSplitsStore.getState().loadSplits('season-1', true);
    expect(fromCalls()).toBeGreaterThan(afterFirst);
  });
});
