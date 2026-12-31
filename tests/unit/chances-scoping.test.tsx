import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

/**
 * Step 2 scoping for ChancesView: plain server-side scoping of the innings
 * queries (no career view lives here, unlike League Stats). Two pins:
 *
 *   • a season whose league id is still null must issue NO innings query
 *     at all — its rows are the empty set by definition, and the old
 *     behaviour (download everything, filter to nothing) is precisely
 *     the waste this step removes;
 *   • a season with a league id fetches through the match embed, filtered
 *     by that league id, and the list renders from those rows.
 */

type QueryRecord = { table: string; select: string; filters: Record<string, unknown> };

let queries: QueryRecord[] = [];
let seasonId = 's1';

const MATCHES = [
  {
    id: 'm1', cricclubs_league_id: 93, match_date: '2026-10-03',
    team_a: 'MTCA Sunrisers Manteca', team_b: 'Opp A',
    winner_team: 'MTCA Sunrisers Manteca', result_text: 'Won by 5 wkts',
  },
];

function resolveQuery(rec: QueryRecord): Promise<{ data: unknown; error: null }> {
  switch (rec.table) {
    case 'cricclubs_matches':
      return Promise.resolve({ data: MATCHES, error: null });
    case 'cricket_players':
      return Promise.resolve({ data: [{ id: 'p1', name: 'Player One' }], error: null });
    case 'cricket_schedule_matches':
      return Promise.resolve({
        data: [{ id: 'sm1', season_id: seasonId, match_date: '2026-10-03', opponent: 'Opp A' }],
        error: null,
      });
    case 'cricket_availability':
      return Promise.resolve({
        data: [{ schedule_match_id: 'sm1', player_id: 'p1', status: 'available', picked: true }],
        error: null,
      });
    case 'cricket_season_players':
      return Promise.resolve({
        data: [{ season_id: seasonId, player_id: 'p1', left_at: null }],
        error: null,
      });
    case 'cricclubs_batting':
      return Promise.resolve({
        data: [{
          match_row_id: 'm1', player_id: 'p1', runs: 50, balls: 30,
          not_out: false, did_not_bat: false, batting_position: 3,
          // The embed payload PostgREST would attach — the helper strips it.
          cricclubs_matches: { cricclubs_league_id: 93 },
        }],
        error: null,
      });
    case 'cricclubs_bowling':
      return Promise.resolve({
        data: [{ match_row_id: 'm1', player_id: 'p1', overs: 4, runs: 20, wickets: 2 }],
        error: null,
      });
    default:
      return Promise.resolve({ data: [], error: null });
  }
}

function makeBuilder(table: string) {
  const rec: QueryRecord = { table, select: '', filters: {} };
  queries.push(rec);
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn((s: string) => { rec.select = s; return builder; });
  builder.eq = vi.fn((k: string, v: unknown) => { rec.filters[k] = v; return builder; });
  builder.order = vi.fn(() => builder);
  builder.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
    resolveQuery(rec).then(onF, onR);
  return builder;
}

let mockClient: { from: ReturnType<typeof vi.fn> };

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseClient: () => mockClient,
  isCloudMode: () => true,
}));

import ChancesView from '@/app/(tools)/cricket/chances/components/ChancesView';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import type { CricketSeason } from '@/types/cricket';

const season = (over: Partial<CricketSeason>): CricketSeason => ({
  id: 's1', user_id: 'u1', name: 'Fall 2026', year: 2026, season_type: 'fall',
  share_token: 'tok', fee_amount: 0, is_active: true, cricclubs_league_id: 93,
  opening_balance: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  ...over,
});

function setup(selected: CricketSeason) {
  queries = [];
  seasonId = selected.id;
  mockClient = { from: vi.fn((table: string) => makeBuilder(table)) };
  useAuthStore.setState({
    currentTeamId: 't1',
    userTeams: [{
      team_id: 't1', team_name: 'Sunrisers Manteca', team_slug: 'sunrisers',
      role: 'admin', approved: true, logo_url: null, primary_color: null,
    }],
    user: null,
  });
  useCricketStore.setState({
    seasons: [selected],
    selectedSeasonId: selected.id,
    loadSeasons: async () => {},
  });
}

describe('ChancesView — step 2 innings scoping', () => {
  beforeEach(() => {
    setup(season({}));
  });

  it('season with a league id: innings are fetched through the embed, scoped to the league', async () => {
    render(<ChancesView />);

    // The list renders from the scoped rows: Player One played the match.
    await screen.findByText('Player One');
    expect(screen.getByText(/Played 1/)).toBeTruthy();

    for (const table of ['cricclubs_batting', 'cricclubs_bowling'] as const) {
      const scoped = queries.filter(
        (q) => q.table === table && q.select.includes('cricclubs_matches!inner'),
      );
      expect(scoped, `${table} scoped query`).toHaveLength(1);
      expect(scoped[0]!.filters['cricclubs_matches.cricclubs_league_id']).toBe(93);
      // And no unscoped innings query was issued alongside it.
      expect(
        queries.filter((q) => q.table === table && !q.select.includes('!inner')),
      ).toHaveLength(0);
    }
  });

  it('season with a null league id: no innings query is issued at all', async () => {
    setup(season({ id: 'sNull', cricclubs_league_id: null }));
    render(<ChancesView />);

    // The page still finishes loading and lists the enrolled player —
    // with no scorecard rows, because this season provably has none.
    await screen.findByText('Player One');

    expect(queries.filter((q) => q.table === 'cricclubs_batting')).toHaveLength(0);
    expect(queries.filter((q) => q.table === 'cricclubs_bowling')).toHaveLength(0);
    // No query anywhere filtered on a null league id.
    for (const q of queries) {
      for (const v of Object.values(q.filters)) expect(v).not.toBeNull();
    }
  });
});
