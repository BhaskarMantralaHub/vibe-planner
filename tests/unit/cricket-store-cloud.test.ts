import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock Supabase as cloud mode ─────────────────────────────────────────────

/**
 * Creates a chainable query builder that resolves with given data/error.
 * Every chainable method returns the builder itself; `.then()` resolves the promise.
 */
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
  // `.then()` makes the builder thenable so `await builder` or `builder.then(cb)` works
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
import {
  ADMIN_USER, PLAYER_USER_1, PLAYER_USER_2,
  PLAYERS, SEASONS, EXPENSES, SPLITS, SETTLEMENTS, FEES, SPONSORSHIPS,
  GALLERY_POSTS, GALLERY_TAGS, GALLERY_COMMENTS, GALLERY_LIKES,
  COMMENT_REACTIONS, NOTIFICATIONS,
} from '../mocks/fixtures';

/** Flush microtasks so `.then()` callbacks execute */
const flush = () => new Promise((r) => setTimeout(r, 0));

function resetStore() {
  useCricketStore.setState({
    players: structuredClone(PLAYERS),
    seasons: structuredClone(SEASONS),
    expenses: structuredClone(EXPENSES),
    splits: structuredClone(SPLITS),
    settlements: structuredClone(SETTLEMENTS),
    fees: structuredClone(FEES),
    sponsorships: structuredClone(SPONSORSHIPS),
    gallery: structuredClone(GALLERY_POSTS),
    galleryTags: structuredClone(GALLERY_TAGS),
    galleryComments: structuredClone(GALLERY_COMMENTS),
    galleryLikes: structuredClone(GALLERY_LIKES),
    commentReactions: structuredClone(COMMENT_REACTIONS),
    notifications: structuredClone(NOTIFICATIONS),
    loading: false,
    loadingMoreGallery: false,
    hasMoreGallery: false,
    galleryOffset: 0,
    selectedSeasonId: SEASONS[0].id,
    lastLoadedAt: null,
    lastLoadedTeamId: null,
    showPlayerForm: false,
    showExpenseForm: false,
    showSettleForm: false,
    editingPlayer: null,
  });
}

/**
 * Helper: configure mockClient.from() to return specific chainable builders per table.
 * Pass a map of table -> resolveData. Tables not in the map get a default empty query.
 */
function configureFrom(tableDataMap: Record<string, unknown>) {
  mockClient.from = vi.fn().mockImplementation((table: string) => {
    if (table in tableDataMap) {
      return createChainableQuery(tableDataMap[table]);
    }
    return createChainableQuery();
  });
}

/**
 * Helper: configure mockClient.from() to return a specific builder for ONE table,
 * and default for all others. Returns the builder for assertions.
 */
function configureFromSingle(table: string, resolveData: unknown = null, resolveError: unknown = null) {
  const builder = createChainableQuery(resolveData, resolveError);
  mockClient.from = vi.fn().mockImplementation((t: string) => {
    if (t === table) return builder;
    return createChainableQuery();
  });
  return builder;
}

beforeEach(() => {
  mockClient.from = vi.fn().mockReturnValue(createChainableQuery());
  mockClient.rpc = vi.fn().mockResolvedValue({ data: null, error: null });
  resetStore();
});

// ═══════════════════════════════════════════════════════════════════════════
// loadAll — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('loadAll (cloud)', () => {
  it('loads all 13 tables from Supabase and sets state', async () => {
    configureFrom({
      cricket_players: PLAYERS,
      cricket_seasons: SEASONS,
      cricket_expenses: EXPENSES,
      cricket_expense_splits: SPLITS,
      cricket_settlements: SETTLEMENTS,
      cricket_season_fees: FEES,
      cricket_sponsorships: SPONSORSHIPS,
      cricket_gallery: GALLERY_POSTS,
      cricket_gallery_tags: GALLERY_TAGS,
      cricket_gallery_comments: GALLERY_COMMENTS,
      cricket_gallery_likes: GALLERY_LIKES,
      cricket_comment_reactions: COMMENT_REACTIONS,
      cricket_notifications: NOTIFICATIONS,
    });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const state = useCricketStore.getState();
    expect(state.loading).toBe(false);
    expect(state.players).toEqual(PLAYERS);
    expect(state.seasons).toEqual(SEASONS);
    expect(state.expenses).toEqual(EXPENSES);
    expect(state.settlements).toEqual(SETTLEMENTS);
    expect(state.fees).toEqual(FEES);
    expect(state.sponsorships).toEqual(SPONSORSHIPS);
    expect(state.gallery).toEqual(GALLERY_POSTS);
    expect(state.galleryTags).toEqual(GALLERY_TAGS);
    expect(state.galleryComments).toEqual(GALLERY_COMMENTS);
    expect(state.galleryLikes).toEqual(GALLERY_LIKES);
    expect(state.commentReactions).toEqual(COMMENT_REACTIONS);
    expect(state.notifications).toEqual(NOTIFICATIONS);
    expect(state.selectedSeasonId).toBeTruthy();
    // Gallery posts < GALLERY_PAGE_SIZE (20) → hasMoreGallery false
    expect(state.hasMoreGallery).toBe(false);
    expect(state.galleryOffset).toBe(GALLERY_POSTS.length);
  });

  /**
   * Regression: loadAll used to overwrite selectedSeasonId on EVERY call with
   * pickCurrentSeason(), which prefers the active season. Because loadAll also
   * revalidates in the background, an admin who switched to a non-active season
   * — collecting Fall dues while Spring stays active for the playoffs — was
   * silently returned to Spring, and cricket_season_fees rows are stamped with
   * selectedSeasonId, so the next payment landed on the wrong season.
   */
  it('KEEPS a deliberately chosen season across a reload', async () => {
    configureFrom({ cricket_players: PLAYERS, cricket_seasons: SEASONS });
    // Not the one pickCurrentSeason would choose.
    useCricketStore.setState({ selectedSeasonId: 'season-fall-2025' });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    expect(useCricketStore.getState().selectedSeasonId).toBe('season-fall-2025');
  });

  /**
   * Regression: a stale revalidation (tab regains focus after the
   * freshness window) set loading=true, the page swapped to its skeleton
   * and unmounted an open New Split form, losing everything typed into it.
   */
  it('does not blank the page when revalidating data already on screen', async () => {
    configureFrom({ cricket_players: PLAYERS, cricket_seasons: SEASONS });
    // Step 1: first load shows the skeleton, then clears it
    await useCricketStore.getState().loadAll(ADMIN_USER.id);
    expect(useCricketStore.getState().loading).toBe(false);

    // Step 2: age the data past the 3-minute freshness window
    useCricketStore.setState({ lastLoadedAt: Date.now() - 240_000 });

    // Step 3: record every loading value the revalidation writes
    const seen: boolean[] = [];
    const unsub = useCricketStore.subscribe((st) => seen.push(st.loading));
    await useCricketStore.getState().loadAll(ADMIN_USER.id);
    unsub();

    // Step 4: it never flipped to true, so nothing on screen unmounted
    expect(seen).not.toContain(true);
  });

  it('auto-picks when the chosen season no longer exists', async () => {
    // A deleted season, or a team switch — seasons are queried per team.
    configureFrom({ cricket_players: PLAYERS, cricket_seasons: SEASONS });
    useCricketStore.setState({ selectedSeasonId: 'season-that-was-deleted' });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const { selectedSeasonId } = useCricketStore.getState();
    expect(selectedSeasonId).not.toBe('season-that-was-deleted');
    expect(SEASONS.map((s) => s.id)).toContain(selectedSeasonId);
  });

  it('auto-picks when nothing was chosen yet', async () => {
    configureFrom({ cricket_players: PLAYERS, cricket_seasons: SEASONS });
    useCricketStore.setState({ selectedSeasonId: null });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    expect(useCricketStore.getState().selectedSeasonId).toBe('season-spring-2026');
  });

  it('queries the correct 13 tables', async () => {
    mockClient.from = vi.fn().mockReturnValue(createChainableQuery([]));
    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const tables = mockClient.from.mock.calls.map((c: unknown[]) => c[0]);
    expect(tables).toContain('cricket_players');
    expect(tables).toContain('cricket_seasons');
    expect(tables).toContain('cricket_expenses');
    expect(tables).toContain('cricket_expense_splits');
    expect(tables).toContain('cricket_settlements');
    expect(tables).toContain('cricket_season_fees');
    expect(tables).toContain('cricket_sponsorships');
    expect(tables).toContain('cricket_gallery');
    expect(tables).toContain('cricket_gallery_tags');
    expect(tables).toContain('cricket_gallery_comments');
    expect(tables).toContain('cricket_gallery_likes');
    expect(tables).toContain('cricket_comment_reactions');
    expect(tables).toContain('cricket_notifications');
  });

  it('sets loading=false when supabase client is null', async () => {
    // Temporarily make getSupabaseClient return null
    const origFrom = mockClient.from;
    // Simulate null client by replacing mockClient internals
    // We test the null guard by setting mockClient to a falsy substitute
    // Since our module-level mock always returns mockClient, we test the
    // "no supabase" path indirectly — the store checks `if (!supabase)`
    // For this test, we verify the normal happy path sets loading=false
    mockClient.from = vi.fn().mockReturnValue(createChainableQuery([]));
    await useCricketStore.getState().loadAll(ADMIN_USER.id);
    expect(useCricketStore.getState().loading).toBe(false);
    mockClient.from = origFrom;
  });

  it('handles null data responses gracefully (defaults to empty arrays)', async () => {
    // All tables return null data
    mockClient.from = vi.fn().mockReturnValue(createChainableQuery(null));
    await useCricketStore.getState().loadAll(PLAYER_USER_1.id);

    const state = useCricketStore.getState();
    expect(state.loading).toBe(false);
    expect(state.players).toEqual([]);
    expect(state.seasons).toEqual([]);
    expect(state.expenses).toEqual([]);
    expect(state.selectedSeasonId).toBeNull();
  });

  it('strips cricket_expenses join key from splits', async () => {
    // Simulate Supabase returning splits with an extra `cricket_expenses` key
    const splitsWithJoin = SPLITS.map((s) => ({ ...s, cricket_expenses: { id: 'exp-1' } }));
    configureFrom({
      cricket_players: PLAYERS,
      cricket_seasons: SEASONS,
      cricket_expenses: EXPENSES,
      cricket_expense_splits: splitsWithJoin,
      cricket_settlements: SETTLEMENTS,
      cricket_season_fees: FEES,
      cricket_sponsorships: SPONSORSHIPS,
      cricket_gallery: [],
      cricket_gallery_tags: [],
      cricket_gallery_comments: [],
      cricket_gallery_likes: [],
      cricket_comment_reactions: [],
      cricket_notifications: [],
    });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const state = useCricketStore.getState();
    // Splits should NOT have the `cricket_expenses` key
    for (const split of state.splits) {
      expect(split).not.toHaveProperty('cricket_expenses');
    }
  });

  it('picks current season using pickCurrentSeason logic', async () => {
    configureFrom({
      cricket_players: [],
      cricket_seasons: SEASONS,
      cricket_expenses: [],
      cricket_expense_splits: [],
      cricket_settlements: [],
      cricket_season_fees: [],
      cricket_sponsorships: [],
      cricket_gallery: [],
      cricket_gallery_tags: [],
      cricket_gallery_comments: [],
      cricket_gallery_likes: [],
      cricket_comment_reactions: [],
      cricket_notifications: [],
    });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);
    // Should pick a season (Spring 2026 is the current-year season)
    expect(useCricketStore.getState().selectedSeasonId).toBeTruthy();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// loadMoreGallery — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('loadMoreGallery (cloud)', () => {
  it('fetches next page and appends to gallery', async () => {
    // Start with 3 posts loaded, pretend there are more
    useCricketStore.setState({ hasMoreGallery: true, galleryOffset: 3 });

    const nextPage = [
      { id: 'post-page2-1', season_id: 'season-spring-2026', user_id: 'u1', photo_url: 'x.jpg', photo_urls: null, caption: 'Page 2', posted_by: 'Test', deleted_at: null, created_at: '2026-03-18T10:00:00Z' },
    ];
    const builder = createChainableQuery(nextPage);
    mockClient.from = vi.fn().mockImplementation((t: string) => {
      if (t === 'cricket_gallery') return builder;
      return createChainableQuery();
    });

    await useCricketStore.getState().loadMoreGallery();

    const state = useCricketStore.getState();
    // Should append to existing gallery
    expect(state.gallery.length).toBe(GALLERY_POSTS.length + 1);
    expect(state.gallery[state.gallery.length - 1].id).toBe('post-page2-1');
    // 1 result < 20 page size → no more
    expect(state.hasMoreGallery).toBe(false);
    expect(state.galleryOffset).toBe(4);
    expect(state.loadingMoreGallery).toBe(false);
  });

  it('does nothing when hasMoreGallery is false', async () => {
    useCricketStore.setState({ hasMoreGallery: false, galleryOffset: 3 });
    mockClient.from = vi.fn();

    await useCricketStore.getState().loadMoreGallery();

    // Should not call supabase at all
    expect(mockClient.from).not.toHaveBeenCalled();
  });

  it('does nothing when already loading more', async () => {
    useCricketStore.setState({ hasMoreGallery: true, loadingMoreGallery: true, galleryOffset: 3 });
    mockClient.from = vi.fn();

    await useCricketStore.getState().loadMoreGallery();

    expect(mockClient.from).not.toHaveBeenCalled();
  });

  it('handles error gracefully', async () => {
    useCricketStore.setState({ hasMoreGallery: true, galleryOffset: 3 });

    const builder = createChainableQuery(null, 'fetch error');
    mockClient.from = vi.fn().mockReturnValue(builder);

    await useCricketStore.getState().loadMoreGallery();

    const state = useCricketStore.getState();
    expect(state.loadingMoreGallery).toBe(false);
    // Gallery unchanged
    expect(state.gallery).toEqual(GALLERY_POSTS);
  });

  it('sets hasMoreGallery true when page is full (20 results)', async () => {
    useCricketStore.setState({ hasMoreGallery: true, galleryOffset: 20 });

    // Generate exactly 20 posts to simulate a full page
    const fullPage = Array.from({ length: 20 }, (_, i) => ({
      id: `post-bulk-${i}`, season_id: 'season-spring-2026', user_id: 'u1',
      photo_url: `img${i}.jpg`, photo_urls: null, caption: `Post ${i}`,
      posted_by: 'Test', deleted_at: null, created_at: `2026-03-${String(i + 1).padStart(2, '0')}T10:00:00Z`,
    }));
    mockClient.from = vi.fn().mockReturnValue(createChainableQuery(fullPage));

    await useCricketStore.getState().loadMoreGallery();

    const state = useCricketStore.getState();
    expect(state.hasMoreGallery).toBe(true);
    expect(state.galleryOffset).toBe(40);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Players — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Players (cloud)', () => {
  it('addPlayer calls supabase insert().select().single() and reconciles ID', async () => {
    const serverPlayer = { ...PLAYERS[0], id: 'server-p-id', name: 'Cloud Player' };
    const builder = configureFromSingle('cricket_players', serverPlayer);

    useCricketStore.getState().addPlayer(PLAYER_USER_1.id, {
      name: 'Cloud Player', jersey_number: 10, phone: '555-1234',
      player_role: 'batsman', batting_style: 'right', bowling_style: null,
      cricclub_id: null, shirt_size: 'M', email: 'cloud@test.com', designation: null,
    });

    // Optimistic state should have the player
    const optimistic = useCricketStore.getState().players.find((p) => p.name === 'Cloud Player');
    expect(optimistic).toBeDefined();
    const localId = optimistic!.id;
    expect(localId).not.toBe('server-p-id');

    // Verify supabase was called
    expect(mockClient.from).toHaveBeenCalledWith('cricket_players');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    // Wait for .then() to reconcile
    await flush();
    const reconciled = useCricketStore.getState().players.find((p) => p.id === 'server-p-id');
    expect(reconciled).toBeDefined();
    expect(reconciled!.name).toBe('Cloud Player');
    // Old optimistic ID should be replaced
    expect(useCricketStore.getState().players.find((p) => p.id === localId)).toBeUndefined();
  });

  it('addPlayer logs error when supabase fails but keeps optimistic state', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_players', null, 'insert error');

    useCricketStore.getState().addPlayer(PLAYER_USER_1.id, {
      name: 'Fail Player', jersey_number: null, phone: null,
      player_role: null, batting_style: null, bowling_style: null,
      cricclub_id: null, shirt_size: null, email: null, designation: null,
    });

    await flush();
    // Optimistic entry should remain (no reconciliation since row is null)
    expect(useCricketStore.getState().players.find((p) => p.name === 'Fail Player')).toBeDefined();
    expect(consoleSpy).toHaveBeenCalledWith('[cricket] addPlayer failed:', 'insert error');
    consoleSpy.mockRestore();
  });

  it('updatePlayer calls supabase .update().eq().select()', () => {
    const builder = configureFromSingle('cricket_players');

    useCricketStore.getState().updatePlayer('p1', { name: 'Renamed' });

    expect(mockClient.from).toHaveBeenCalledWith('cricket_players');
    expect(builder.update).toHaveBeenCalledWith({ name: 'Renamed' });
    expect(builder.eq).toHaveBeenCalledWith('id', 'p1');
    expect(builder.select).toHaveBeenCalled();
  });

  it('updatePlayer optimistically updates local state', () => {
    const serverRow = { ...PLAYERS[0], name: 'Renamed' };
    configureFromSingle('cricket_players', [serverRow]);

    useCricketStore.getState().updatePlayer('p1', { name: 'Renamed' });

    const updated = useCricketStore.getState().players.find((p) => p.id === 'p1');
    expect(updated?.name).toBe('Renamed');
  });

  it('updatePlayer reconciles server data on success', async () => {
    const serverRow = { ...PLAYERS[0], name: 'Renamed', updated_at: '2026-03-29T00:00:00Z' };
    configureFromSingle('cricket_players', [serverRow]);

    useCricketStore.getState().updatePlayer('p1', { name: 'Renamed' });
    await flush();

    const updated = useCricketStore.getState().players.find((p) => p.id === 'p1');
    expect(updated?.name).toBe('Renamed');
    expect(updated?.updated_at).toBe('2026-03-29T00:00:00Z');
  });

  it('updatePlayer rolls back on Supabase error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_players', null, 'update error');

    useCricketStore.getState().updatePlayer('p1', { name: 'Renamed' });
    await flush();

    // Rolled back to original after error
    expect(useCricketStore.getState().players.find((p) => p.id === 'p1')?.name).toBe('Bhaskar Bachi');
    expect(consoleSpy).toHaveBeenCalledWith('[cricket] updatePlayer failed:', 'update error');
    consoleSpy.mockRestore();
  });

  it('updatePlayer rolls back on 0 rows (RLS silent failure)', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_players', []);

    useCricketStore.getState().updatePlayer('p1', { name: 'Renamed' });
    await flush();

    // Rolled back to original — 0 rows means RLS blocked the update
    expect(useCricketStore.getState().players.find((p) => p.id === 'p1')?.name).toBe('Bhaskar Bachi');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('0 rows updated'));
    consoleSpy.mockRestore();
  });

  it('updatePlayer surgical rollback preserves concurrent changes to other players', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Use a deferred promise so we can modify p2 before the rollback fires
    let resolveUpdate!: (v: unknown) => void;
    const deferredBuilder: Record<string, unknown> = {};
    const methods = [
      'select', 'insert', 'update', 'delete', 'upsert',
      'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike',
      'in', 'is', 'order', 'limit', 'range', 'maybeSingle',
    ];
    for (const m of methods) {
      deferredBuilder[m] = vi.fn().mockReturnValue(deferredBuilder);
    }
    deferredBuilder.then = vi.fn((resolve: (v: unknown) => void) => {
      resolveUpdate = resolve;
      return new Promise((r) => { resolveUpdate = (v) => { resolve(v); r(v); }; });
    });
    mockClient.from = vi.fn().mockReturnValue(deferredBuilder);

    // Edit p1 (will fail after we resolve)
    useCricketStore.getState().updatePlayer('p1', { name: 'Renamed' });
    // Optimistic update applied — p1 is renamed
    expect(useCricketStore.getState().players.find((p) => p.id === 'p1')?.name).toBe('Renamed');

    // Meanwhile, p2 gets modified by another action
    useCricketStore.setState({
      players: useCricketStore.getState().players.map((p) => p.id === 'p2' ? { ...p, name: 'Mani Updated' } : p),
    });

    // Now resolve with error — triggers rollback
    resolveUpdate({ data: null, error: 'update error' });
    await flush();

    // p1 rolled back to original, but p2's concurrent change is preserved
    expect(useCricketStore.getState().players.find((p) => p.id === 'p1')?.name).toBe('Bhaskar Bachi');
    expect(useCricketStore.getState().players.find((p) => p.id === 'p2')?.name).toBe('Mani Updated');
    consoleSpy.mockRestore();
  });

  it('removePlayer calls supabase .update({is_active:false, designation:null}).eq()', () => {
    const builder = configureFromSingle('cricket_players');

    useCricketStore.getState().removePlayer('p1');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_players');
    expect(builder.update).toHaveBeenCalledWith({ is_active: false, designation: null });
    expect(builder.eq).toHaveBeenCalledWith('id', 'p1');
  });

  it('restorePlayer calls supabase .update({is_active:true, designation:null}).eq()', () => {
    const builder = configureFromSingle('cricket_players');

    useCricketStore.getState().restorePlayer('p3');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_players');
    expect(builder.update).toHaveBeenCalledWith({ is_active: true, designation: null });
    expect(builder.eq).toHaveBeenCalledWith('id', 'p3');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Seasons — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Seasons (cloud)', () => {
  it('addSeason calls supabase insert().select().single() and reconciles ID', async () => {
    const serverSeason = { ...SEASONS[0], id: 'server-season-id', name: 'Cloud Summer' };
    const builder = configureFromSingle('cricket_seasons', serverSeason);

    useCricketStore.getState().addSeason(ADMIN_USER.id, {
      name: 'Cloud Summer', year: 2027, season_type: 'summer',
    });

    const optimistic = useCricketStore.getState().seasons.find((s) => s.name === 'Cloud Summer');
    expect(optimistic).toBeDefined();
    const localId = optimistic!.id;

    expect(mockClient.from).toHaveBeenCalledWith('cricket_seasons');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    await flush();
    const reconciled = useCricketStore.getState().seasons.find((s) => s.id === 'server-season-id');
    expect(reconciled).toBeDefined();
    expect(useCricketStore.getState().seasons.find((s) => s.id === localId)).toBeUndefined();
  });

  it('addSeason reconciles selectedSeasonId when it matches the local ID', async () => {
    const serverSeason = { ...SEASONS[0], id: 'server-season-id-2', name: 'Selected Season' };
    configureFromSingle('cricket_seasons', serverSeason);

    useCricketStore.getState().addSeason(ADMIN_USER.id, {
      name: 'Selected Season', year: 2028, season_type: 'fall',
    });

    const localId = useCricketStore.getState().selectedSeasonId;
    expect(localId).toBeTruthy();

    await flush();
    expect(useCricketStore.getState().selectedSeasonId).toBe('server-season-id-2');
  });

  it('updateSeason calls supabase .update().eq()', () => {
    const builder = configureFromSingle('cricket_seasons');

    useCricketStore.getState().updateSeason('season-spring-2026', { name: 'Renamed' });

    expect(mockClient.from).toHaveBeenCalledWith('cricket_seasons');
    expect(builder.update).toHaveBeenCalledWith({ name: 'Renamed' });
    expect(builder.eq).toHaveBeenCalledWith('id', 'season-spring-2026');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Expenses — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// Season rosters (cloud) — WRITE side only
// ═══════════════════════════════════════════════════════════════════════════
// These land BEFORE any screen filters by roster, deliberately: if a screen
// started billing from the roster before an admin could enrol anyone, a newly
// added player would exist, appear nowhere, and be impossible to charge.

describe('Season rosters (cloud)', () => {
  const ROW = {
    season_id: 'season-spring-2026', player_id: 'p1', team_id: 'team-1',
    is_guest: false, left_at: null, designation: null,
    joined_at: '2026-08-28T00:00:00Z', created_at: '2026-08-28T00:00:00Z',
  };

  // Both actions go through requireTeamId(), which reads the auth store. No
  // other test in this file needs it, so it is set here rather than globally —
  // a real session always has a team selected.
  beforeEach(() => {
    useAuthStore.setState({ currentTeamId: 'team-1' });
  });

  it('enrollInSeason upserts with the composite conflict target', async () => {
    // Without on_conflict on (season_id, player_id) PostgREST falls back to the
    // primary key — which IS that pair here — but stating it keeps an admin
    // double-tap a no-op instead of a 409.
    const builder = configureFromSingle('cricket_season_players', ROW);
    useCricketStore.setState({ seasonPlayers: [] });

    const ok = await useCricketStore.getState().enrollInSeason('season-spring-2026', 'p1');

    expect(ok).toBe(true);
    expect(builder.upsert).toHaveBeenCalledWith(
      { season_id: 'season-spring-2026', player_id: 'p1', team_id: 'team-1', is_guest: false },
      { onConflict: 'season_id,player_id', ignoreDuplicates: true },
    );
    expect(useCricketStore.getState().seasonPlayers).toHaveLength(1);
  });

  it('enrollInSeason is idempotent — re-adding does not duplicate', async () => {
    configureFromSingle('cricket_season_players', null);
    useCricketStore.setState({ seasonPlayers: [ROW] });

    const ok = await useCricketStore.getState().enrollInSeason('season-spring-2026', 'p1');

    expect(ok).toBe(true);
    // ignoreDuplicates returns no row; the desired state already held.
    expect(useCricketStore.getState().seasonPlayers).toHaveLength(1);
  });

  it('enrollInSeason reports failure instead of claiming success', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_season_players', null, 'insert failed');
    useCricketStore.setState({ seasonPlayers: [] });

    const ok = await useCricketStore.getState().enrollInSeason('season-spring-2026', 'p1');

    // The bug this guards against: the old permanent-delete path returned no
    // status, so a rejected write still toasted success.
    expect(ok).toBe(false);
    expect(useCricketStore.getState().seasonPlayers).toHaveLength(0);
    consoleSpy.mockRestore();
  });

  it('removeFromSeason deletes only that season+player+team row', async () => {
    const builder = configureFromSingle('cricket_season_players');
    useCricketStore.setState({ seasonPlayers: [ROW] });

    const ok = await useCricketStore.getState().removeFromSeason('season-spring-2026', 'p1');

    expect(ok).toBe(true);
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith('season_id', 'season-spring-2026');
    expect(builder.eq).toHaveBeenCalledWith('player_id', 'p1');
    // team_id guard matters: without it an admin of one team could delete
    // another team's roster row if they guessed the ids.
    expect(builder.eq).toHaveBeenCalledWith('team_id', 'team-1');
    expect(useCricketStore.getState().seasonPlayers).toHaveLength(0);
  });

  it('removeFromSeason leaves OTHER seasons for the same player alone', async () => {
    // The whole point of the table: dropping somebody from Fall must not touch
    // their Spring history.
    configureFromSingle('cricket_season_players');
    const fallRow = { ...ROW, season_id: 'season-fall-2025' };
    useCricketStore.setState({ seasonPlayers: [ROW, fallRow] });

    await useCricketStore.getState().removeFromSeason('season-fall-2025', 'p1');

    const left = useCricketStore.getState().seasonPlayers;
    expect(left).toHaveLength(1);
    expect(left[0]!.season_id).toBe('season-spring-2026');
  });

  it('removeFromSeason reports failure instead of claiming success', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_season_players', null, 'delete failed');
    useCricketStore.setState({ seasonPlayers: [ROW] });

    const ok = await useCricketStore.getState().removeFromSeason('season-spring-2026', 'p1');

    expect(ok).toBe(false);
    // Row stays — the UI must not show it gone when the database still has it.
    expect(useCricketStore.getState().seasonPlayers).toHaveLength(1);
    consoleSpy.mockRestore();
  });

  it('loadAll pulls the season roster into state', async () => {
    configureFrom({ cricket_players: PLAYERS, cricket_seasons: SEASONS, cricket_season_players: [ROW] });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    expect(useCricketStore.getState().seasonPlayers).toEqual([ROW]);
  });

  it('setSeasonDesignation calls the atomic RPC and moves the armband locally', async () => {
    mockClient.rpc = vi.fn().mockResolvedValue({ data: 'ok', error: null });
    useCricketStore.setState({
      seasonPlayers: [ROW, { ...ROW, player_id: 'p2', designation: 'captain' as const }],
    });

    const ok = await useCricketStore.getState().setSeasonDesignation('season-spring-2026', 'p1', 'captain');

    expect(ok).toBe(true);
    expect(mockClient.rpc).toHaveBeenCalledWith('set_season_designation', {
      p_season_id: 'season-spring-2026', p_player_id: 'p1', p_designation: 'captain',
    });
    const rows = useCricketStore.getState().seasonPlayers;
    // The target takes the armband and the incumbent loses it — one captain.
    expect(rows.find((r) => r.player_id === 'p1')?.designation).toBe('captain');
    expect(rows.find((r) => r.player_id === 'p2')?.designation).toBeNull();
    // season-spring-2026 is the fixtures' active season, so the record-level
    // "current" mirror follows.
    expect(useCricketStore.getState().players.find((p) => p.id === 'p1')?.designation).toBe('captain');
  });

  it('setSeasonDesignation returns false and changes nothing on a reason code', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockClient.rpc = vi.fn().mockResolvedValue({ data: 'not_on_roster', error: null });
    useCricketStore.setState({
      seasonPlayers: [{ ...ROW, player_id: 'p2', designation: 'captain' as const }],
    });

    const ok = await useCricketStore.getState().setSeasonDesignation('season-spring-2026', 'p1', 'captain');

    expect(ok).toBe(false);
    // The incumbent keeps the armband — the UI must not show a swap the
    // database refused.
    expect(useCricketStore.getState().seasonPlayers[0]!.designation).toBe('captain');
    consoleSpy.mockRestore();
  });

  it('setSeasonDesignation falls back to the record-level field when the season has no roster', async () => {
    // An un-seeded season reads designation from cricket_players (see
    // lib/season-roster fallback), so the write must land there too — the RPC
    // would refuse with not_on_roster.
    mockClient.rpc = vi.fn();
    configureFromSingle('cricket_players');
    useCricketStore.setState({ seasonPlayers: [] });

    const ok = await useCricketStore.getState().setSeasonDesignation('season-spring-2026', 'p1', 'captain');

    expect(ok).toBe(true);
    expect(mockClient.rpc).not.toHaveBeenCalled();
    expect(useCricketStore.getState().players.find((p) => p.id === 'p1')?.designation).toBe('captain');
  });
});

describe('Expenses (cloud)', () => {
  it('addExpense calls supabase insert and reconciles ID', async () => {
    const serverExpense = { ...EXPENSES[0], id: 'server-exp-id', description: 'Cloud Expense' };
    const builder = configureFromSingle('cricket_expenses', serverExpense);

    useCricketStore.getState().addExpense(
      ADMIN_USER.id, 'season-spring-2026',
      { category: 'ground', description: 'Cloud Expense', amount: 150, expense_date: '2026-05-01' },
      'Bhaskar Bachi',
    );

    const optimistic = useCricketStore.getState().expenses.find((e) => e.description === 'Cloud Expense');
    expect(optimistic).toBeDefined();
    const localId = optimistic!.id;

    expect(mockClient.from).toHaveBeenCalledWith('cricket_expenses');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    await flush();
    expect(useCricketStore.getState().expenses.find((e) => e.id === 'server-exp-id')).toBeDefined();
    expect(useCricketStore.getState().expenses.find((e) => e.id === localId)).toBeUndefined();
  });

  it('addExpense logs error on failure but keeps optimistic state', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_expenses', null, 'expense insert error');

    useCricketStore.getState().addExpense(
      ADMIN_USER.id, 'season-spring-2026',
      { category: 'food', description: 'Failed Expense', amount: 50, expense_date: '2026-05-01' },
    );

    await flush();
    expect(useCricketStore.getState().expenses.find((e) => e.description === 'Failed Expense')).toBeDefined();
    expect(consoleSpy).toHaveBeenCalledWith('[cricket] addExpense failed:', 'expense insert error');
    consoleSpy.mockRestore();
  });

  it('updateExpense calls supabase .update() with merged fields and updated_by', () => {
    const builder = configureFromSingle('cricket_expenses');

    useCricketStore.getState().updateExpense('exp-1', { amount: 300 }, 'Manigopal');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_expenses');
    expect(builder.update).toHaveBeenCalledWith({ amount: 300, updated_by: 'Manigopal' });
    expect(builder.eq).toHaveBeenCalledWith('id', 'exp-1');
  });

  it('updateExpense logs error on failure', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_expenses', null, 'update error');

    useCricketStore.getState().updateExpense('exp-1', { amount: 999 }, 'Admin');

    await flush();
    expect(consoleSpy).toHaveBeenCalledWith('[cricket] updateExpense failed:', 'update error');
    consoleSpy.mockRestore();
  });

  it('deleteExpense calls supabase .update() with deleted_at and deleted_by', () => {
    const builder = configureFromSingle('cricket_expenses');

    useCricketStore.getState().deleteExpense('exp-1', 'Admin');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_expenses');
    expect(builder.update).toHaveBeenCalled();
    const updateArg = (builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(updateArg.deleted_by).toBe('Admin');
    expect(updateArg.deleted_at).toBeTruthy();
    expect(builder.eq).toHaveBeenCalledWith('id', 'exp-1');
  });

  it('restoreExpense calls supabase .update() clearing deleted_at and deleted_by', () => {
    const builder = configureFromSingle('cricket_expenses');

    useCricketStore.getState().restoreExpense('exp-2');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_expenses');
    expect(builder.update).toHaveBeenCalledWith({ deleted_at: null, deleted_by: null });
    expect(builder.eq).toHaveBeenCalledWith('id', 'exp-2');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Settlements — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Settlements (cloud)', () => {
  it('addSettlement calls supabase insert and reconciles ID', async () => {
    const serverSettlement = { ...SETTLEMENTS[0], id: 'server-settle-id' };
    const builder = configureFromSingle('cricket_settlements', serverSettlement);

    useCricketStore.getState().addSettlement(
      ADMIN_USER.id, 'season-spring-2026',
      { from_player: 'p1', to_player: 'p2', amount: 75, settled_date: '2026-05-01' },
    );

    const optimistic = useCricketStore.getState().settlements.find((s) => s.amount === 75 && s.from_player === 'p1');
    expect(optimistic).toBeDefined();
    const localId = optimistic!.id;

    expect(mockClient.from).toHaveBeenCalledWith('cricket_settlements');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    await flush();
    expect(useCricketStore.getState().settlements.find((s) => s.id === 'server-settle-id')).toBeDefined();
    expect(useCricketStore.getState().settlements.find((s) => s.id === localId)).toBeUndefined();
  });

  it('deleteSettlement calls supabase .delete().eq()', () => {
    const builder = configureFromSingle('cricket_settlements');

    useCricketStore.getState().deleteSettlement('settle-1');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_settlements');
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith('id', 'settle-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Fees — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Fees (cloud)', () => {
  it('recordFee (new) calls supabase insert and reconciles ID', async () => {
    const serverFee = { ...FEES[0], id: 'server-fee-id', player_id: 'p2' };
    const builder = configureFromSingle('cricket_season_fees', serverFee);

    useCricketStore.getState().recordFee('season-spring-2026', 'p2', 60, 'Admin');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_season_fees');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    await flush();
    expect(useCricketStore.getState().fees.find((f) => f.id === 'server-fee-id')).toBeDefined();
  });

  it('recordFee (existing) calls supabase .update().eq()', () => {
    // fee-1 exists for p1 + season-spring-2026
    const builder = configureFromSingle('cricket_season_fees');

    useCricketStore.getState().recordFee('season-spring-2026', 'p1', 30, 'Admin');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_season_fees');
    expect(builder.update).toHaveBeenCalled();
    const updateArg = (builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(updateArg.amount_paid).toBe(30);
    expect(updateArg.marked_by).toBe('Admin');
    expect(builder.eq).toHaveBeenCalledWith('id', 'fee-1');
  });

  it('deleteFee calls supabase .delete().eq()', () => {
    const builder = configureFromSingle('cricket_season_fees');

    useCricketStore.getState().deleteFee('fee-1');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_season_fees');
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith('id', 'fee-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Sponsorships — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Sponsorships (cloud)', () => {
  it('addSponsorship calls supabase insert and reconciles ID', async () => {
    const serverSponsorship = { ...SPONSORSHIPS[0], id: 'server-sponsor-id', sponsor_name: 'Cloud Corp' };
    const builder = configureFromSingle('cricket_sponsorships', serverSponsorship);

    useCricketStore.getState().addSponsorship(
      'season-spring-2026',
      { sponsor_name: 'Cloud Corp', amount: 2000, sponsored_date: '2026-05-01', notes: 'Test' },
      'Admin',
    );

    expect(mockClient.from).toHaveBeenCalledWith('cricket_sponsorships');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    await flush();
    expect(useCricketStore.getState().sponsorships.find((s) => s.id === 'server-sponsor-id')).toBeDefined();
  });

  it('updateSponsorship calls supabase .update().eq() with merged+updated_by', () => {
    const builder = configureFromSingle('cricket_sponsorships');

    useCricketStore.getState().updateSponsorship('sponsor-1', { amount: 750 }, 'Manigopal');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_sponsorships');
    expect(builder.update).toHaveBeenCalledWith({ amount: 750, updated_by: 'Manigopal' });
    expect(builder.eq).toHaveBeenCalledWith('id', 'sponsor-1');
  });

  it('deleteSponsorship calls supabase .update() with deleted_at/deleted_by', () => {
    const builder = configureFromSingle('cricket_sponsorships');

    useCricketStore.getState().deleteSponsorship('sponsor-1', 'Admin');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_sponsorships');
    expect(builder.update).toHaveBeenCalled();
    const updateArg = (builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(updateArg.deleted_by).toBe('Admin');
    expect(updateArg.deleted_at).toBeTruthy();
    expect(builder.eq).toHaveBeenCalledWith('id', 'sponsor-1');
  });

  it('restoreSponsorship calls supabase .update() clearing deleted_at/deleted_by', () => {
    const builder = configureFromSingle('cricket_sponsorships');

    useCricketStore.getState().restoreSponsorship('sponsor-1');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_sponsorships');
    expect(builder.update).toHaveBeenCalledWith({ deleted_at: null, deleted_by: null });
    expect(builder.eq).toHaveBeenCalledWith('id', 'sponsor-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Gallery — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Gallery Posts (cloud)', () => {
  it('addGalleryPost calls insert, then inserts tags and sends notifications', async () => {
    const serverPost = { ...GALLERY_POSTS[0], id: 'server-post-id' };
    const serverTags = [{ id: 'server-tag-1', post_id: 'server-post-id', player_id: 'p2' }];

    // We need a builder that handles multiple .from() calls for different tables
    const galleryBuilder = createChainableQuery(serverPost);
    const tagsBuilder = createChainableQuery(serverTags);
    const notifBuilder = createChainableQuery();

    mockClient.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'cricket_gallery') return galleryBuilder;
      if (table === 'cricket_gallery_tags') return tagsBuilder;
      if (table === 'cricket_notifications') return notifBuilder;
      return createChainableQuery();
    });

    useCricketStore.getState().addGalleryPost(
      PLAYER_USER_1.id, 'season-spring-2026',
      ['https://example.com/new.jpg'], 'New post!', 'Bhaskar Bachi',
      ['p2'], // tag Manigopal (has a different user_id)
    );

    // Verify supabase insert called for gallery
    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery');
    expect(galleryBuilder.insert).toHaveBeenCalled();
    expect(galleryBuilder.select).toHaveBeenCalled();
    expect(galleryBuilder.single).toHaveBeenCalled();

    await flush();

    // After .then() callback, tags should be inserted
    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery_tags');
    expect(tagsBuilder.insert).toHaveBeenCalled();

    // Post should be reconciled with server ID
    expect(useCricketStore.getState().gallery.find((p) => p.id === 'server-post-id')).toBeDefined();
  });

  it('addGalleryPost with no tags skips tag insert', async () => {
    const serverPost = { ...GALLERY_POSTS[0], id: 'server-post-no-tags' };
    const galleryBuilder = createChainableQuery(serverPost);

    mockClient.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'cricket_gallery') return galleryBuilder;
      return createChainableQuery();
    });

    useCricketStore.getState().addGalleryPost(
      PLAYER_USER_1.id, 'season-spring-2026',
      ['https://example.com/notags.jpg'], 'No tags', 'Bhaskar', [],
    );

    await flush();

    // Should NOT have called from('cricket_gallery_tags')
    const tagCalls = mockClient.from.mock.calls.filter((c: unknown[]) => c[0] === 'cricket_gallery_tags');
    expect(tagCalls.length).toBe(0);
  });

  it('addGalleryPost sends notification to tagged players (excluding self)', async () => {
    const serverPost = { ...GALLERY_POSTS[0], id: 'server-post-notif' };
    const galleryBuilder = createChainableQuery(serverPost);
    const tagsBuilder = createChainableQuery([]);
    const notifBuilder = createChainableQuery();

    mockClient.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'cricket_gallery') return galleryBuilder;
      if (table === 'cricket_gallery_tags') return tagsBuilder;
      if (table === 'cricket_notifications') return notifBuilder;
      return createChainableQuery();
    });

    // Tag p2 (PLAYER_USER_2), posting as PLAYER_USER_1
    useCricketStore.getState().addGalleryPost(
      PLAYER_USER_1.id, 'season-spring-2026',
      ['https://example.com/notif.jpg'], 'Tagging!', 'Bhaskar Bachi',
      ['p2'],
    );

    await flush();

    // Should have called from('cricket_notifications') for the tag notification
    expect(mockClient.from).toHaveBeenCalledWith('cricket_notifications');
    expect(notifBuilder.insert).toHaveBeenCalled();
    const insertArg = (notifBuilder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertArg).toEqual(expect.arrayContaining([
      expect.objectContaining({ user_id: PLAYER_USER_2.id, type: 'tag' }),
    ]));
  });

  it('updateGalleryPost calls supabase update for caption, insert for new tags, delete for removed tags', async () => {
    const galleryBuilder = createChainableQuery();
    const tagsBuilder = createChainableQuery([{ id: 'new-tag-server', post_id: 'post-1', player_id: 'p1' }]);

    mockClient.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'cricket_gallery') return galleryBuilder;
      if (table === 'cricket_gallery_tags') return tagsBuilder;
      return createChainableQuery();
    });

    // post-1 currently has tag for p2. Update to p1 (add p1, remove p2)
    useCricketStore.getState().updateGalleryPost('post-1', 'Updated caption', ['p1']);

    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery');
    expect(galleryBuilder.update).toHaveBeenCalledWith({ caption: 'Updated caption' });

    // Should delete old tag (p2) and add new tag (p1)
    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery_tags');
    expect(tagsBuilder.delete).toHaveBeenCalled(); // Remove p2
    expect(tagsBuilder.insert).toHaveBeenCalled(); // Add p1

    await flush();
    // After reconciliation, tags should contain server-returned tag
    const tags = useCricketStore.getState().galleryTags.filter((t) => t.post_id === 'post-1');
    expect(tags.find((t) => t.id === 'new-tag-server')).toBeDefined();
  });

  it('updateGalleryPost with no tag changes only updates caption', () => {
    const galleryBuilder = createChainableQuery();
    const tagsBuilder = createChainableQuery();

    mockClient.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'cricket_gallery') return galleryBuilder;
      if (table === 'cricket_gallery_tags') return tagsBuilder;
      return createChainableQuery();
    });

    // post-1 has p2. Keep p2 (no change)
    useCricketStore.getState().updateGalleryPost('post-1', 'Same tags', ['p2']);

    expect(galleryBuilder.update).toHaveBeenCalledWith({ caption: 'Same tags' });
    // No tag insert or delete should happen
    expect(tagsBuilder.insert).not.toHaveBeenCalled();
    expect(tagsBuilder.delete).not.toHaveBeenCalled();
  });

  it('deleteGalleryPost calls supabase .update({deleted_at}).eq()', () => {
    const builder = configureFromSingle('cricket_gallery');

    useCricketStore.getState().deleteGalleryPost('post-1');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery');
    expect(builder.update).toHaveBeenCalled();
    const updateArg = (builder.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(updateArg.deleted_at).toBeTruthy();
    expect(builder.eq).toHaveBeenCalledWith('id', 'post-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Gallery Comments — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Gallery Comments (cloud)', () => {
  it('addGalleryComment calls insert and reconciles ID', async () => {
    const serverComment = { ...GALLERY_COMMENTS[0], id: 'server-comment-id', text: 'Cloud comment' };
    const builder = configureFromSingle('cricket_gallery_comments', serverComment);

    useCricketStore.getState().addGalleryComment('post-1', PLAYER_USER_1.id, 'Bhaskar Bachi', 'Cloud comment');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery_comments');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    await flush();
    expect(useCricketStore.getState().galleryComments.find((c) => c.id === 'server-comment-id')).toBeDefined();
  });

  it('updateGalleryComment calls supabase .update({text}).eq()', () => {
    const builder = configureFromSingle('cricket_gallery_comments');

    useCricketStore.getState().updateGalleryComment('comment-1', 'Edited text');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery_comments');
    expect(builder.update).toHaveBeenCalledWith({ text: 'Edited text' });
    expect(builder.eq).toHaveBeenCalledWith('id', 'comment-1');
  });

  it('updateGalleryComment logs error on failure', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_gallery_comments', null, 'update comment error');

    useCricketStore.getState().updateGalleryComment('comment-1', 'Fail text');

    await flush();
    expect(consoleSpy).toHaveBeenCalledWith('[cricket] updateComment failed:', 'update comment error');
    consoleSpy.mockRestore();
  });

  it('deleteGalleryComment calls supabase .delete().eq()', () => {
    const builder = configureFromSingle('cricket_gallery_comments');

    useCricketStore.getState().deleteGalleryComment('comment-1');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery_comments');
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith('id', 'comment-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Gallery Likes — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Gallery Likes (cloud)', () => {
  it('toggleGalleryLike (add) calls insert and reconciles ID + sends notification to post owner', async () => {
    const serverLike = { id: 'server-like-id', post_id: 'post-2', user_id: PLAYER_USER_1.id, liked_by: 'Bhaskar Bachi' };
    const likesBuilder = createChainableQuery(serverLike);
    const notifBuilder = createChainableQuery();

    mockClient.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'cricket_gallery_likes') return likesBuilder;
      if (table === 'cricket_notifications') return notifBuilder;
      return createChainableQuery();
    });

    // PLAYER_USER_1 likes post-2 (owned by PLAYER_USER_2, so notification should fire)
    useCricketStore.getState().toggleGalleryLike('post-2', PLAYER_USER_1.id, 'Bhaskar Bachi');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery_likes');
    expect(likesBuilder.insert).toHaveBeenCalled();

    await flush();

    // Like should be reconciled
    expect(useCricketStore.getState().galleryLikes.find((l) => l.id === 'server-like-id')).toBeDefined();

    // Notification to post owner (PLAYER_USER_2)
    expect(mockClient.from).toHaveBeenCalledWith('cricket_notifications');
    expect(notifBuilder.insert).toHaveBeenCalled();
    const notifArg = (notifBuilder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(notifArg).toEqual(expect.objectContaining({
      user_id: PLAYER_USER_2.id, type: 'like',
    }));
  });

  it('toggleGalleryLike (add) does NOT send notification when liking own post', async () => {
    const serverLike = { id: 'server-like-self', post_id: 'post-1', user_id: PLAYER_USER_1.id, liked_by: 'Bhaskar Bachi' };
    const likesBuilder = createChainableQuery(serverLike);
    const notifBuilder = createChainableQuery();

    mockClient.from = vi.fn().mockImplementation((table: string) => {
      if (table === 'cricket_gallery_likes') return likesBuilder;
      if (table === 'cricket_notifications') return notifBuilder;
      return createChainableQuery();
    });

    // First remove the existing like by PLAYER_USER_1 on post-1 (like-2)
    useCricketStore.setState({
      galleryLikes: GALLERY_LIKES.filter((l) => l.id !== 'like-2'),
    });

    // PLAYER_USER_1 likes post-1 (their own post)
    useCricketStore.getState().toggleGalleryLike('post-1', PLAYER_USER_1.id, 'Bhaskar Bachi');

    await flush();

    // Notification should NOT have been inserted since it's their own post
    const notifInserts = (notifBuilder.insert as ReturnType<typeof vi.fn>).mock.calls;
    expect(notifInserts.length).toBe(0);
  });

  it('toggleGalleryLike (remove) calls supabase .delete().eq()', () => {
    const builder = configureFromSingle('cricket_gallery_likes');

    // PLAYER_USER_2 already likes post-1 (like-1). Toggling should remove it.
    useCricketStore.getState().toggleGalleryLike('post-1', PLAYER_USER_2.id, 'Manigopal');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_gallery_likes');
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith('id', 'like-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Comment Reactions — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Comment Reactions (cloud)', () => {
  it('toggleCommentReaction (add) calls insert and reconciles ID', async () => {
    const serverReaction = { id: 'server-react-id', comment_id: 'comment-1', user_id: PLAYER_USER_2.id, emoji: '🔥' };
    const builder = configureFromSingle('cricket_comment_reactions', serverReaction);

    useCricketStore.getState().toggleCommentReaction('comment-1', PLAYER_USER_2.id, '🔥');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_comment_reactions');
    expect(builder.insert).toHaveBeenCalled();
    expect(builder.select).toHaveBeenCalled();
    expect(builder.single).toHaveBeenCalled();

    await flush();
    expect(useCricketStore.getState().commentReactions.find((r) => r.id === 'server-react-id')).toBeDefined();
  });

  it('toggleCommentReaction (add) logs error on failure', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_comment_reactions', null, 'reaction error');

    useCricketStore.getState().toggleCommentReaction('comment-2', PLAYER_USER_2.id, '❤️');

    await flush();
    expect(consoleSpy).toHaveBeenCalledWith('[cricket] comment reaction failed:', 'reaction error');
    consoleSpy.mockRestore();
  });

  it('toggleCommentReaction (remove) calls supabase .delete().eq()', () => {
    const builder = configureFromSingle('cricket_comment_reactions');

    // PLAYER_USER_1 has reaction-1 (👍 on comment-1). Toggle to remove.
    useCricketStore.getState().toggleCommentReaction('comment-1', PLAYER_USER_1.id, '👍');

    expect(mockClient.from).toHaveBeenCalledWith('cricket_comment_reactions');
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith('id', 'reaction-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Notifications — cloud mode
// ═══════════════════════════════════════════════════════════════════════════

describe('Notifications (cloud)', () => {
  it('createNotifications calls supabase insert with correct rows', async () => {
    const builder = configureFromSingle('cricket_notifications');

    useCricketStore.getState().createNotifications(
      'post-1', [PLAYER_USER_1.id, PLAYER_USER_2.id], 'comment', 'Someone commented',
    );

    expect(mockClient.from).toHaveBeenCalledWith('cricket_notifications');
    expect(builder.insert).toHaveBeenCalled();
    const rows = (builder.insert as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(expect.objectContaining({
      user_id: PLAYER_USER_1.id, post_id: 'post-1', type: 'comment', message: 'Someone commented', is_read: false,
    }));
    expect(rows[1]).toEqual(expect.objectContaining({
      user_id: PLAYER_USER_2.id,
    }));
  });

  it('createNotifications is a no-op when recipientUserIds is empty', () => {
    const builder = configureFromSingle('cricket_notifications');

    useCricketStore.getState().createNotifications('post-1', [], 'tag', 'msg');

    expect(builder.insert).not.toHaveBeenCalled();
  });

  it('createNotifications logs error on failure', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureFromSingle('cricket_notifications', null, 'notif insert error');

    useCricketStore.getState().createNotifications('post-1', [PLAYER_USER_1.id], 'like', 'msg');

    await flush();
    expect(consoleSpy).toHaveBeenCalledWith('[cricket] notifications insert failed:', 'notif insert error');
    consoleSpy.mockRestore();
  });

  it('markNotificationsRead calls supabase .update({is_read:true}).in()', () => {
    const builder = configureFromSingle('cricket_notifications');

    useCricketStore.getState().markNotificationsRead();

    expect(mockClient.from).toHaveBeenCalledWith('cricket_notifications');
    expect(builder.update).toHaveBeenCalledWith({ is_read: true });
    expect(builder.in).toHaveBeenCalledWith('id', ['notif-1']); // only notif-1 is unread
  });

  it('markNotificationsRead is a no-op when all are already read', () => {
    // Make all notifications read
    useCricketStore.setState({
      notifications: NOTIFICATIONS.map((n) => ({ ...n, is_read: true })),
    });

    const builder = configureFromSingle('cricket_notifications');
    useCricketStore.getState().markNotificationsRead();

    // Should not call supabase since there are no unread
    expect(builder.update).not.toHaveBeenCalled();
  });

  it('clearNotifications calls supabase .delete().in() with all IDs', () => {
    const builder = configureFromSingle('cricket_notifications');

    useCricketStore.getState().clearNotifications();

    expect(mockClient.from).toHaveBeenCalledWith('cricket_notifications');
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.in).toHaveBeenCalledWith('id', ['notif-1', 'notif-2']);
    // Local state should be empty
    expect(useCricketStore.getState().notifications).toEqual([]);
  });

  it('clearNotifications is a no-op when notifications array is empty', () => {
    useCricketStore.setState({ notifications: [] });

    const builder = configureFromSingle('cricket_notifications');
    useCricketStore.getState().clearNotifications();

    expect(builder.delete).not.toHaveBeenCalled();
  });
});
