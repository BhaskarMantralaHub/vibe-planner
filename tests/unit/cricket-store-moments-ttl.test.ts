import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock Supabase as cloud mode ─────────────────────────────────────────────
// Same scaffolding as cricket-store-cloud.test.ts.

function createChainableQuery(resolveData: unknown = null, resolveError: unknown = null) {
  const builder: Record<string, unknown> = {};
  const methods = [
    'select', 'insert', 'update', 'delete', 'upsert',
    'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike',
    'in', 'is', 'order', 'limit', 'range', 'maybeSingle',
  ];
  for (const m of methods) {
    builder[m] = vi.fn().mockReturnValue(builder);
  }
  builder.single = vi.fn().mockResolvedValue({ data: resolveData, error: resolveError });
  builder.then = vi.fn((resolve: (v: unknown) => void) => {
    resolve({ data: resolveData, error: resolveError });
    return Promise.resolve({ data: resolveData, error: resolveError });
  });
  return builder;
}

let mockClient: {
  from: ReturnType<typeof vi.fn>;
  rpc: ReturnType<typeof vi.fn>;
  storage: unknown;
  auth: unknown;
};

function freshMockClient() {
  return {
    from: vi.fn().mockReturnValue(createChainableQuery()),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    storage: { from: vi.fn() },
    auth: {},
  };
}

mockClient = freshMockClient();

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseClient: () => mockClient,
  isCloudMode: () => true,
}));

vi.mock('@/app/(tools)/cricket/lib/utils', () => ({
  computeSplitAmounts: vi.fn(() => []),
}));

import { useCricketStore } from '@/stores/cricket-store';
import { useAuthStore } from '@/stores/auth-store';
import { ADMIN_USER, GALLERY_POSTS } from '../mocks/fixtures';

function configureFrom(tableDataMap: Record<string, unknown>) {
  mockClient.from = vi.fn().mockImplementation((table: string) => {
    if (table in tableDataMap) {
      return createChainableQuery(tableDataMap[table]);
    }
    return createChainableQuery();
  });
}

function resetStore() {
  useCricketStore.setState({
    players: [],
    seasons: [],
    gallery: [],
    galleryTags: [],
    galleryComments: [],
    galleryLikes: [],
    commentReactions: [],
    notifications: [],
    loading: false,
    loadingMoreGallery: false,
    hasMoreGallery: false,
    galleryOffset: 0,
    selectedSeasonId: null,
    lastLoadedAt: null,
    lastLoadedTeamId: null,
    galleryLoadedAt: null,
    galleryLoadedTeamId: null,
  });
}

beforeEach(() => {
  mockClient = freshMockClient();
  resetStore();
  useAuthStore.setState({ currentTeamId: 'team-1' });
});

// ═══════════════════════════════════════════════════════════════════════════
// loadMoments — TTL guard (step 1 of the data-loading performance plan)
// ═══════════════════════════════════════════════════════════════════════════

describe('loadMoments — TTL guard', () => {
  it('fetches the gallery and stamps galleryLoadedAt on the first load', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });

    await useCricketStore.getState().loadMoments(ADMIN_USER.id);

    const state = useCricketStore.getState();
    expect(state.gallery).toEqual(GALLERY_POSTS);
    expect(state.loading).toBe(false);
    expect(state.galleryLoadedAt).not.toBeNull();
    expect(Date.now() - (state.galleryLoadedAt as number)).toBeLessThan(5_000);
    expect(state.galleryLoadedTeamId).toBe('team-1');
  });

  it('skips the refetch while the gallery is fresh', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);

    mockClient.from.mockClear();
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);

    // A skip is not a load: no table was touched at all.
    expect(mockClient.from).not.toHaveBeenCalled();
    expect(useCricketStore.getState().gallery).toEqual(GALLERY_POSTS);
  });

  it('refetches once the gallery is stale', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);

    // Age the gallery past the 3-minute TTL
    useCricketStore.setState({ galleryLoadedAt: Date.now() - 180_001 });
    mockClient.from.mockClear();
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);

    expect(mockClient.from).toHaveBeenCalled();
    expect(Date.now() - (useCricketStore.getState().galleryLoadedAt as number)).toBeLessThan(5_000);
  });

  it('refetches when the team changed, even if the gallery is fresh', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);
    expect(useCricketStore.getState().galleryLoadedTeamId).toBe('team-1');

    useAuthStore.setState({ currentTeamId: 'team-2' });
    mockClient.from.mockClear();
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);

    expect(mockClient.from).toHaveBeenCalled();
    expect(useCricketStore.getState().galleryLoadedTeamId).toBe('team-2');
  });

  /**
   * Regression: loadMoments used to set loading=true unconditionally, so
   * every tab refocus (which re-fires the auth listener and re-runs the
   * load) swapped the feed for a full-page spinner.
   */
  it('does not blank the page when revalidating data already on screen', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);
    expect(useCricketStore.getState().loading).toBe(false);

    // Age the gallery past the TTL so the revalidation really runs
    useCricketStore.setState({ galleryLoadedAt: Date.now() - 180_001 });

    const seen: boolean[] = [];
    const unsub = useCricketStore.subscribe((st) => seen.push(st.loading));
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);
    unsub();

    expect(seen).not.toContain(true);
    expect(useCricketStore.getState().gallery).toEqual(GALLERY_POSTS);
  });

  it('blanks the page on the first-ever load (nothing on screen yet)', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });

    const seen: boolean[] = [];
    const unsub = useCricketStore.subscribe((st) => seen.push(st.loading));
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);
    unsub();

    expect(seen).toContain(true);
    expect(useCricketStore.getState().loading).toBe(false);
  });

  /**
   * Defensive parity with loadAll: its TTL-skip path clears `loading`.
   * The store's initial `loading` is true, so a skip that left it alone
   * could strand a spinner if a future caller ever hits that state.
   */
  it('clears loading on the skip path, like loadAll does', async () => {
    useCricketStore.setState({
      galleryLoadedAt: Date.now(),
      galleryLoadedTeamId: 'team-1',
      loading: true,
    });

    await useCricketStore.getState().loadMoments(ADMIN_USER.id);

    expect(mockClient.from).not.toHaveBeenCalled();
    expect(useCricketStore.getState().loading).toBe(false);
  });

  /**
   * hasGalleryData must be team-scoped, matching loadAll's hasData: a
   * freshness stamp left by another team says nothing about whether THIS
   * team has gallery data on screen, so the first load for this team
   * still blanks.
   */
  it('blanks when lastLoadedAt belongs to another team', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });
    useCricketStore.setState({
      lastLoadedAt: Date.now(),
      lastLoadedTeamId: 'team-2',
    });

    const seen: boolean[] = [];
    const unsub = useCricketStore.subscribe((st) => seen.push(st.loading));
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);
    unsub();

    expect(seen).toContain(true);
    expect(useCricketStore.getState().galleryLoadedTeamId).toBe('team-1');
  });

  it('blanks when galleryLoadedAt belongs to another team', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });
    // Stale as well as foreign, so the load really runs; the point is
    // that the foreign stamp must not count as "data exists".
    useCricketStore.setState({
      galleryLoadedAt: Date.now() - 180_001,
      galleryLoadedTeamId: 'team-2',
    });

    const seen: boolean[] = [];
    const unsub = useCricketStore.subscribe((st) => seen.push(st.loading));
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);
    unsub();

    expect(seen).toContain(true);
    expect(useCricketStore.getState().galleryLoadedTeamId).toBe('team-1');
  });

  it('does not blank when lastLoadedAt is this team\'s (loadAll filled the gallery)', async () => {
    configureFrom({ cricket_gallery: GALLERY_POSTS });
    useCricketStore.setState({
      lastLoadedAt: Date.now(),
      lastLoadedTeamId: 'team-1',
    });

    const seen: boolean[] = [];
    const unsub = useCricketStore.subscribe((st) => seen.push(st.loading));
    await useCricketStore.getState().loadMoments(ADMIN_USER.id);
    unsub();

    expect(seen).not.toContain(true);
    expect(useCricketStore.getState().gallery).toEqual(GALLERY_POSTS);
  });
});
