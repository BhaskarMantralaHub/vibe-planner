import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

/**
 * Wiring test for step 2 of the performance plan (server-side innings
 * scoping in LeagueStatsView).
 *
 * The aggregation math has its own pure-function tests
 * (season-aggregates.test.ts); what nothing covered is the WIRING — which
 * collection feeds which consumer once the fetch split in two:
 *
 *   • first paint must be gated by the SCOPED tier (one season, fetched
 *     through the match embed), NOT by the unscoped career download;
 *   • the player sheet's season-by-season history must be computed from
 *     the UNSCOPED collection — feed it the scoped rows and the history
 *     collapses to the selected season (and, needing 2+ seasons to render
 *     at all, silently vanishes);
 *   • while the unscoped tier is still in flight, the history section
 *     must show its skeleton, never an absent section.
 *
 * The mock PostgREST client below makes the two tiers distinguishable:
 * the scoped query (recognisable by its embed filter) resolves at once
 * with the season's rows; the unscoped query hangs on a gate the test
 * releases manually.
 */

// ── Fixtures ──────────────────────────────────────────────────────────────

const MATCHES = [
  {
    id: 'm1', team_id: 't1', team_a: 'MTCA Sunrisers Manteca', team_b: 'Opp A',
    match_date: '2026-04-11', winner_team: 'MTCA Sunrisers Manteca',
    league_name: 'Spring League', division: null, cricclubs_league_id: 1,
    player_of_match: null,
  },
  {
    id: 'm2', team_id: 't1', team_a: 'MTCA Sunrisers Manteca', team_b: 'Opp B',
    match_date: '2026-10-03', winner_team: 'MTCA Sunrisers Manteca',
    league_name: 'Fall League', division: null, cricclubs_league_id: 2,
    player_of_match: null,
  },
];

const batRow = (match_row_id: string, runs: number) => ({
  match_row_id, team_id: 't1', player_id: 'p1', cricclubs_name: 'Player One',
  batting_team: 'MTCA Sunrisers Manteca', innings_number: 1, batting_position: 3,
  runs, balls: 30, fours: 4, sixes: 1, strike_rate: 166.7, dismissal: 'b Someone',
  not_out: false, did_not_bat: false,
});
const bowlRow = (match_row_id: string, wickets: number) => ({
  match_row_id, team_id: 't1', player_id: 'p1', cricclubs_name: 'Player One',
  bowling_team: 'MTCA Sunrisers Manteca', overs: 4, maidens: 0, runs: 20,
  wickets, economy: 5,
});

// Player One: 50 runs in Spring (league 1), 80 in Fall (league 2).
const BATTING = [batRow('m1', 50), batRow('m2', 80)];
const BOWLING = [bowlRow('m1', 2), bowlRow('m2', 3)];

const ROSTER = [
  { id: 'p1', name: 'Player One', photo_url: null, user_id: null, email: null, is_active: true },
];

// ── Mock PostgREST client ─────────────────────────────────────────────────

type QueryRecord = { table: string; select: string; filters: Record<string, unknown> };

let queries: QueryRecord[] = [];
let unscopedGate: { promise: Promise<void>; resolve: () => void };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

function resolveQuery(rec: QueryRecord): Promise<{ data: unknown; error: null }> {
  switch (rec.table) {
    case 'cricclubs_matches':
      return Promise.resolve({ data: MATCHES, error: null });
    case 'cricket_players':
      return Promise.resolve({ data: ROSTER, error: null });
    case 'cricclubs_batting':
    case 'cricclubs_bowling': {
      const rows = rec.table === 'cricclubs_batting' ? BATTING : BOWLING;
      const league = rec.filters['cricclubs_matches.cricclubs_league_id'];
      if (league != null) {
        // The scoped query: PostgREST would return only that league's
        // rows, each carrying the embed payload the helper must strip.
        const ids = new Set(MATCHES.filter((m) => m.cricclubs_league_id === league).map((m) => m.id));
        return Promise.resolve({
          data: rows
            .filter((r) => ids.has(r.match_row_id))
            .map((r) => ({ ...r, cricclubs_matches: { cricclubs_league_id: league } })),
          error: null,
        });
      }
      // The unscoped (background) query: gated, so the test controls
      // exactly when the career rows "land".
      return unscopedGate.promise.then(() => ({ data: rows, error: null }));
    }
    default:
      // cricclubs_batting_season / _bowling_season (career views — unused
      // while a season is selected) and the sheet's chance inputs.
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

import LeagueStatsView from '@/app/(tools)/cricket/league-stats/components/LeagueStatsView';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import type { CricketSeason } from '@/types/cricket';

const season = (over: Partial<CricketSeason>): CricketSeason => ({
  id: 's1', user_id: 'u1', name: 'Spring 2026', year: 2026, season_type: 'spring',
  share_token: 'tok', fee_amount: 0, is_active: true, cricclubs_league_id: 1,
  opening_balance: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  ...over,
});

/** Stat-tile reader, same convention as player-sheet-innings.test.tsx:
 *  the value is the label's previous sibling; RollingNumber's sr-only copy
 *  is the value of record. */
function tileValue(label: string): string {
  for (const node of screen.getAllByText(label, { selector: 'div' })) {
    if (!node.hasAttribute('data-stat-label')) continue;
    const value = node.previousElementSibling;
    if (value) {
      const srOnly = value.querySelector('.sr-only');
      return (srOnly?.textContent ?? value.textContent)?.trim() ?? '';
    }
  }
  throw new Error(`no stat tile labelled "${label}"`);
}

beforeEach(() => {
  queries = [];
  unscopedGate = deferred();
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
    seasons: [
      season({ id: 's1' }),
      season({ id: 's2', name: 'Fall 2026', season_type: 'fall', cricclubs_league_id: 2 }),
    ],
    selectedSeasonId: 's1',
    loadSeasons: async () => {},
  });
});

describe('LeagueStatsView — step 2 innings scoping', () => {
  it('paints from the scoped tier while the unscoped download is still in flight', async () => {
    render(<LeagueStatsView />);

    // The leaderboard paints even though the unscoped (career) innings
    // query has NOT resolved — paint was gated on the scoped tier only.
    await screen.findByText('Player One');

    // The scoped tier went out as ONE embed query per table, filtered by
    // the selected season's league id…
    const scopedBatting = queries.filter(
      (q) => q.table === 'cricclubs_batting' && q.select.includes('cricclubs_matches!inner'),
    );
    expect(scopedBatting).toHaveLength(1);
    expect(scopedBatting[0]!.filters['cricclubs_matches.cricclubs_league_id']).toBe(1);
    // …and the unscoped background query was issued too (it is the sheet
    // history's input), just not waited on.
    expect(
      queries.some((q) => q.table === 'cricclubs_batting' && !q.select.includes('!inner')),
    ).toBe(true);
  });

  it('feeds the sheet scoped figures, and its history the UNSCOPED rows', async () => {
    render(<LeagueStatsView />);
    await screen.findByText('Player One');

    // Open the player sheet from the leaderboard card.
    const card = screen.getByText('Player One').closest('button');
    expect(card).not.toBeNull();
    fireEvent.click(card!);

    // Scoped figures in the summary tiles: Spring only — 50 runs, not the
    // 130 the two seasons make together.
    await screen.findByTestId('season-history-loading');
    expect(tileValue('Runs')).toBe('50');

    // While the background tier is in flight the history section is a
    // skeleton — present, visibly waiting — and no season rows are shown.
    expect(screen.queryByText('Fall 2026')).toBeNull();

    // Land the unscoped rows. The history must now span BOTH seasons: had
    // the sheet been fed the scoped collection, Fall could not appear
    // (and with a single season the section would not render at all).
    // "Spring 2026" is expected twice over: the scope label above the
    // tiles, and the history table's own Spring row.
    await act(async () => { unscopedGate.resolve(); });
    await screen.findByText('Fall 2026');
    expect(screen.getAllByText('Spring 2026')).toHaveLength(2);
    expect(screen.queryByTestId('season-history-loading')).toBeNull();

    // The summary tiles stay scoped after the history lands.
    expect(tileValue('Runs')).toBe('50');
  });
});
