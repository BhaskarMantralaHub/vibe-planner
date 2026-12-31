import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock Supabase as cloud mode ─────────────────────────────────────────────
// Same scaffolding as cricket-store-moments-ttl.test.ts.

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
import type { CricketScheduleMatch } from '@/types/cricket';
import { ADMIN_USER } from '../mocks/fixtures';

function makeMatch(overrides: Partial<CricketScheduleMatch>): CricketScheduleMatch {
  return {
    id: 'match-1',
    season_id: 'season-1',
    team_id: 'team-1',
    opponent: 'Avatars',
    match_date: '2027-01-10',
    match_time: '09:00',
    venue: 'Altamont Park',
    match_type: 'league',
    overs: 20,
    status: 'upcoming',
    notes: null,
    result: null,
    team_score: null,
    team_overs: null,
    opponent_score: null,
    opponent_overs: null,
    result_summary: null,
    is_home: true,
    umpire: null,
    cricclubs_fixture_id: null,
    created_by: null,
    deleted_at: null,
    deleted_by: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

const MATCHES: CricketScheduleMatch[] = [
  makeMatch({ id: 'match-1' }),
  makeMatch({ id: 'match-2', opponent: 'Hillview Eagles', match_date: '2027-01-24' }),
  makeMatch({ id: 'match-3', season_id: 'season-2', opponent: 'ICT', match_date: '2027-01-31' }),
];

/** A dashboard payload with every key loadAll reads, minus 'matches'. */
function dashboardWithoutMatches() {
  return {
    players: [], seasons: [], expenses: [], splits: [], settlements: [],
    fees: [], sponsorships: [], gallery: [], gallery_tags: [],
    gallery_comments: [], gallery_likes: [], comment_reactions: [],
    notifications: [], admin_user_ids: [], signed_up_emails: [],
    pending_members: [],
  };
}

function resetStore() {
  useCricketStore.setState({
    players: [],
    seasons: [],
    seasonPlayers: [],
    scheduleMatches: [],
    scheduleMatchesTeamId: null,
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
// loadAll — schedule seed from get_dashboard_data's 'matches' key
// (perf plan step 3, migration 013)
// ═══════════════════════════════════════════════════════════════════════════

describe('loadAll — schedule seed (step 3)', () => {
  it('writes the seed pair when the RPC response carries the matches key', async () => {
    mockClient.rpc = vi.fn().mockResolvedValue({
      data: { ...dashboardWithoutMatches(), matches: MATCHES },
      error: null,
    });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const state = useCricketStore.getState();
    expect(state.scheduleMatches).toEqual(MATCHES);
    expect(state.scheduleMatchesTeamId).toBe('team-1');
  });

  it('writes an empty seed when the key is present but the schedule is empty', async () => {
    // Key present = migration applied; an empty array is a real answer
    // (team has no fixtures yet), not the pre-migration absent case.
    mockClient.rpc = vi.fn().mockResolvedValue({
      data: { ...dashboardWithoutMatches(), matches: [] },
      error: null,
    });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const state = useCricketStore.getState();
    expect(state.scheduleMatches).toEqual([]);
    expect(state.scheduleMatchesTeamId).toBe('team-1');
  });

  it('leaves the pair untouched when the key is absent (migration not yet applied)', async () => {
    const sentinel = [makeMatch({ id: 'sentinel' })];
    useCricketStore.setState({ scheduleMatches: sentinel, scheduleMatchesTeamId: 'team-1' });
    mockClient.rpc = vi.fn().mockResolvedValue({
      data: dashboardWithoutMatches(),
      error: null,
    });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const state = useCricketStore.getState();
    expect(state.scheduleMatches).toEqual(sentinel);
    expect(state.scheduleMatchesTeamId).toBe('team-1');
  });

  it('leaves the pair untouched on the RPC fallback path', async () => {
    const sentinel = [makeMatch({ id: 'sentinel' })];
    useCricketStore.setState({ scheduleMatches: sentinel, scheduleMatchesTeamId: 'team-1' });
    mockClient.rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'function get_dashboard_data does not exist' },
    });

    await useCricketStore.getState().loadAll(ADMIN_USER.id);

    const state = useCricketStore.getState();
    expect(state.scheduleMatches).toEqual(sentinel);
    expect(state.scheduleMatchesTeamId).toBe('team-1');
  });

  it("keeps the writer's team stamp, so another team's consumers reject the seed", async () => {
    // team-1 loads with the key present → seed stamped 'team-1'.
    mockClient.rpc = vi.fn().mockResolvedValue({
      data: { ...dashboardWithoutMatches(), matches: MATCHES },
      error: null,
    });
    await useCricketStore.getState().loadAll(ADMIN_USER.id);
    expect(useCricketStore.getState().scheduleMatchesTeamId).toBe('team-1');

    // The user switches to team-2, whose dashboard response has no
    // 'matches' key. The pair must NOT be re-stamped or cleared: it still
    // holds team-1's rows under team-1's stamp, so a consumer comparing
    // the stamp against its current team ('team-2') will not use it.
    useAuthStore.setState({ currentTeamId: 'team-2' });
    mockClient.rpc = vi.fn().mockResolvedValue({
      data: dashboardWithoutMatches(),
      error: null,
    });
    await useCricketStore.getState().loadAll(ADMIN_USER.id, true);

    const state = useCricketStore.getState();
    expect(state.scheduleMatches).toEqual(MATCHES);
    expect(state.scheduleMatchesTeamId).toBe('team-1');
    expect(state.scheduleMatchesTeamId).not.toBe('team-2');
  });
});
