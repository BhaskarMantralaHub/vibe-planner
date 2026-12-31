/**
 * Server-side season scoping for the raw cricclubs innings tables
 * (`cricclubs_batting` / `cricclubs_bowling`).
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * League Stats and Chances used to download EVERY innings row for the team
 * on every mount and filter to the selected season client-side. That is the
 * one payload in the app that grows permanently with every match played, so
 * the filter belongs in the query, not in a memo.
 *
 * ── How the scoping works ──────────────────────────────────────────────────
 * `cricclubs_batting.match_row_id` / `cricclubs_bowling.match_row_id` are
 * real foreign keys to `cricclubs_matches(id)` (docs/cricket-schema.sql),
 * and a season IS a cricclubs league id (`cricket_seasons.cricclubs_league_id`
 * — never scope by date; MTCA issues a new league per season). A PostgREST
 * inner embed turns that FK into a join, so one round trip returns exactly
 * the season's rows:
 *
 *   .select('…, cricclubs_matches!inner(cricclubs_league_id)')
 *   .eq('cricclubs_matches.cricclubs_league_id', leagueId)
 *
 * The embed adds a `cricclubs_matches` key to every returned row; it is
 * stripped here so callers receive rows in exactly the shape the unscoped
 * query returns.
 *
 * ── Three states, not two ──────────────────────────────────────────────────
 *   • `career` — no season selected: the unscoped fetch, as before.
 *   • `season` — a season with a league id: the embed-scoped fetch.
 *   • `empty`  — a season whose league id is still null (MTCA has not
 *     published it): provably zero matches, so NO query is issued at all.
 *     Never query `cricclubs_league_id = null` — a wasted round trip and a
 *     SQL null-comparison trap. The caller treats the result as the empty
 *     set, honestly, rather than falling back to another season's rows.
 */

import { getSupabaseClient } from '@/lib/supabase/client';

type SupabaseClient = NonNullable<ReturnType<typeof getSupabaseClient>>;

export type InningsScope =
  | { kind: 'career' }
  | { kind: 'season'; leagueId: number }
  | { kind: 'empty' };

/** Map a selected season (or its absence) to the fetch it implies. */
export function inningsScopeForSeason(
  season: { cricclubs_league_id: number | null } | null | undefined,
): InningsScope {
  if (!season) return { kind: 'career' };
  if (season.cricclubs_league_id == null) return { kind: 'empty' };
  return { kind: 'season', leagueId: season.cricclubs_league_id };
}

export interface InningsResult<Row> {
  data: Row[] | null;
  error: { message: string } | null;
}

/**
 * Fetch innings rows for one table under a scope. Mirrors the supabase
 * `{ data, error }` shape so call sites stay idiomatic. The `empty` scope
 * resolves immediately with no rows and never touches the network.
 */
export async function fetchInnings<Row>(
  supabase: SupabaseClient,
  table: 'cricclubs_batting' | 'cricclubs_bowling',
  columns: string,
  teamId: string,
  scope: InningsScope,
): Promise<InningsResult<Row>> {
  if (scope.kind === 'empty') return { data: [], error: null };

  let query = supabase
    .from(table)
    .select(
      scope.kind === 'season'
        ? `${columns}, cricclubs_matches!inner(cricclubs_league_id)`
        : columns,
    )
    .eq('team_id', teamId);
  if (scope.kind === 'season') {
    query = query.eq('cricclubs_matches.cricclubs_league_id', scope.leagueId);
  }

  const { data, error } = await query;
  if (error) return { data: null, error };

  const rows = (data ?? []).map((row: unknown) => {
    if (row && typeof row === 'object' && 'cricclubs_matches' in row) {
      // Drop the join payload — callers asked for innings columns only.
      const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
      delete copy.cricclubs_matches;
      return copy as Row;
    }
    return row as Row;
  });
  return { data: rows, error: null };
}
