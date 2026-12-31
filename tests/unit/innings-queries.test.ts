import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMockSupabaseClient, mockTableData } from '../mocks/supabase';
import {
  fetchInnings,
  inningsScopeForSeason,
  POSTGREST_MAX_ROWS,
} from '@/app/(tools)/cricket/lib/inningsQueries';
import { Sentry } from '@/lib/sentry';
import type { getSupabaseClient } from '@/lib/supabase/client';

// No repo test mocks Sentry yet; mock the lib/sentry module (the repo's
// Sentry home) so the truncation alert can be asserted without a DSN.
vi.mock('@/lib/sentry', () => ({
  Sentry: { captureMessage: vi.fn() },
}));
const captureMessage = Sentry.captureMessage as ReturnType<typeof vi.fn>;

/**
 * The innings scoping mechanism (step 2 of the performance plan): the
 * season filter must be in the QUERY, not in a client-side memo. These
 * tests pin the query shape per scope — most importantly that the
 * null-league scope issues no query at all, and that the PostgREST embed
 * payload never leaks into the rows callers receive.
 */

type Client = NonNullable<ReturnType<typeof getSupabaseClient>>;
const asClient = (c: unknown): Client => c as Client;

const COLUMNS = 'match_row_id, player_id, runs';

describe('inningsScopeForSeason', () => {
  it('maps no season to the career scope', () => {
    expect(inningsScopeForSeason(undefined)).toEqual({ kind: 'career' });
    expect(inningsScopeForSeason(null)).toEqual({ kind: 'career' });
  });

  it('maps a season with a league id to the season scope', () => {
    expect(inningsScopeForSeason({ cricclubs_league_id: 93 })).toEqual({
      kind: 'season',
      leagueId: 93,
    });
  });

  it('maps a season with a null league id to the empty scope', () => {
    expect(inningsScopeForSeason({ cricclubs_league_id: null })).toEqual({ kind: 'empty' });
  });
});

describe('fetchInnings', () => {
  it('career scope: plain columns, team filter only, rows untouched', async () => {
    const client = createMockSupabaseClient();
    const rows = [{ match_row_id: 'm1', player_id: 'p1', runs: 50 }];
    const builder = mockTableData(client, 'cricclubs_batting', rows);

    const res = await fetchInnings(asClient(client), 'cricclubs_batting', COLUMNS, 't1', { kind: 'career' });

    expect(res.error).toBeNull();
    expect(res.data).toEqual(rows);
    expect(builder.select).toHaveBeenCalledWith(COLUMNS);
    expect(builder.eq).toHaveBeenCalledTimes(1);
    expect(builder.eq).toHaveBeenCalledWith('team_id', 't1');
  });

  it('season scope: inner-embeds the match and filters on its league id, in one query', async () => {
    const client = createMockSupabaseClient();
    const builder = mockTableData(client, 'cricclubs_bowling', []);

    await fetchInnings(asClient(client), 'cricclubs_bowling', COLUMNS, 't1', { kind: 'season', leagueId: 93 });

    expect(builder.select).toHaveBeenCalledWith(
      `${COLUMNS}, cricclubs_matches!inner(cricclubs_league_id)`,
    );
    expect(builder.eq).toHaveBeenCalledWith('team_id', 't1');
    expect(builder.eq).toHaveBeenCalledWith('cricclubs_matches.cricclubs_league_id', 93);
  });

  it('season scope: strips the embed payload from returned rows', async () => {
    const client = createMockSupabaseClient();
    // PostgREST returns the joined row alongside the innings columns.
    mockTableData(client, 'cricclubs_batting', [
      { match_row_id: 'm1', player_id: 'p1', runs: 50, cricclubs_matches: { cricclubs_league_id: 93 } },
    ]);

    const res = await fetchInnings(asClient(client), 'cricclubs_batting', COLUMNS, 't1', { kind: 'season', leagueId: 93 });

    expect(res.data).toEqual([{ match_row_id: 'm1', player_id: 'p1', runs: 50 }]);
    expect(res.data![0]).not.toHaveProperty('cricclubs_matches');
  });

  it('empty scope: resolves with no rows and never touches the network', async () => {
    const client = createMockSupabaseClient();

    const res = await fetchInnings(asClient(client), 'cricclubs_batting', COLUMNS, 't1', { kind: 'empty' });

    expect(res).toEqual({ data: [], error: null });
    expect(client.from).not.toHaveBeenCalled();
  });

  it('propagates a query error in the supabase shape', async () => {
    const client = createMockSupabaseClient();
    mockTableData(client, 'cricclubs_batting', null, { message: 'boom' });

    const res = await fetchInnings(asClient(client), 'cricclubs_batting', COLUMNS, 't1', { kind: 'career' });

    expect(res.data).toBeNull();
    expect(res.error).toEqual({ message: 'boom' });
  });

  it('never issues a null league filter', async () => {
    // The trap the empty scope exists to avoid: `.eq(league, null)` is a
    // wasted round trip and a SQL null-comparison hazard. The only way to
    // reach the network with a league filter is a real league id.
    const client = createMockSupabaseClient();
    const builder = mockTableData(client, 'cricclubs_batting', []);

    await fetchInnings(asClient(client), 'cricclubs_batting', COLUMNS, 't1', { kind: 'season', leagueId: 7 });

    for (const call of (builder.eq as ReturnType<typeof vi.fn>).mock.calls) {
      expect(call[1]).not.toBeNull();
    }
  });
});

describe('fetchInnings — PostgREST truncation alert', () => {
  // PostgREST truncates silently at the cap, so exactly-at-cap is the
  // only detectable signature. Career batting (~495 rows today) reaches
  // it first; the alert is what stops the career figures going quietly
  // wrong when it does.
  const manyRows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ match_row_id: `m${i}`, player_id: 'p1', runs: 1 }));

  beforeEach(() => {
    captureMessage.mockClear();
  });

  it('reports to Sentry when a batting fetch returns exactly the cap', async () => {
    const client = createMockSupabaseClient();
    mockTableData(client, 'cricclubs_batting', manyRows(POSTGREST_MAX_ROWS));

    const res = await fetchInnings(asClient(client), 'cricclubs_batting', COLUMNS, 't1', { kind: 'career' });

    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage.mock.calls[0]![0]).toContain('cricclubs_batting');
    expect(captureMessage.mock.calls[0]![0]).toContain('truncated');
    // Reporting only — the rows are returned untouched.
    expect(res.error).toBeNull();
    expect(res.data).toHaveLength(POSTGREST_MAX_ROWS);
  });

  it('reports per table — a capped bowling fetch names cricclubs_bowling', async () => {
    const client = createMockSupabaseClient();
    mockTableData(client, 'cricclubs_bowling', manyRows(POSTGREST_MAX_ROWS));

    await fetchInnings(asClient(client), 'cricclubs_bowling', COLUMNS, 't1', { kind: 'career' });

    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage.mock.calls[0]![0]).toContain('cricclubs_bowling');
  });

  it('stays silent below the cap', async () => {
    const client = createMockSupabaseClient();
    mockTableData(client, 'cricclubs_batting', manyRows(POSTGREST_MAX_ROWS - 1));

    const res = await fetchInnings(asClient(client), 'cricclubs_batting', COLUMNS, 't1', { kind: 'career' });

    expect(captureMessage).not.toHaveBeenCalled();
    expect(res.data).toHaveLength(POSTGREST_MAX_ROWS - 1);
  });
});
