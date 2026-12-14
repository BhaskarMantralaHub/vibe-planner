// Thin Supabase client wrapper for the scraper.
// Uses service_role to bypass RLS — only safe inside the GitHub Action
// (or with a key explicitly placed in .env.local for local testing).
//
// Node 20 has no global WebSocket and supabase-js eagerly constructs a
// RealtimeClient during createClient() — which throws without one. The
// scraper never uses Realtime, but the constructor still probes for it.
// Polyfill `globalThis.WebSocket` with `ws` when missing; Node 22+ already
// has the global, so this is a no-op on the GitHub Action runner.
import WebSocketImpl from 'ws';
if (typeof (globalThis as { WebSocket?: unknown }).WebSocket === 'undefined') {
  (globalThis as { WebSocket: unknown }).WebSocket = WebSocketImpl;
}

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const makeServiceRoleClient = (): SupabaseClient => {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new Error('SUPABASE_URL is not set');
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { 'X-Client-Info': 'cricclubs-sync' } },
  });
};

// ── Roster helpers ──────────────────────────────────────────────────────

export type RosterRow = {
  id: string;
  name: string;
  cricclub_id: string | null;
};

// Loads active players for a team and returns case-insensitive name → id and
// cricclub_id → id maps. Both are populated from the same query.
export const loadRoster = async (
  client: SupabaseClient,
  teamId: string,
): Promise<{ byName: Map<string, string>; byCricclubId: Map<string, string> }> => {
  const { data, error } = await client
    .from('cricket_players')
    .select('id, name, cricclub_id')
    .eq('team_id', teamId)
    .eq('is_active', true);
  if (error) throw new Error(`loadRoster failed: ${error.message}`);

  const byName = new Map<string, string>();
  const byCricclubId = new Map<string, string>();
  for (const row of (data ?? []) as RosterRow[]) {
    const key = row.name.trim().toLowerCase();
    if (key) byName.set(key, row.id);
    if (row.cricclub_id) byCricclubId.set(row.cricclub_id, row.id);
  }
  return { byName, byCricclubId };
};

// CricClubs display names that differ from the roster name for the same
// player (key: cricclubs name, value: roster name, both lowercased).
// Without these, exact-name matching leaves rows unlinked (Kittu) or
// creates duplicates after a CricClubs rename (Naresh, Dec 2026).
export const CRICCLUBS_NAME_ALIASES: Record<string, string> = {
  'venkat radha krishna': 'venkat gudala (kittu)',
  'naresh chowdari muthaluru': 'naresh muthaluru',
};

// Resolves a cricclubs scorecard name to a cricket_players.id, or null
// if the player isn't on our roster (e.g., opposition player).
export const resolvePlayerId = (
  cricclubsName: string,
  byName: Map<string, string>,
): string | null => {
  const key = cricclubsName.trim().toLowerCase();
  return byName.get(key) ?? byName.get(CRICCLUBS_NAME_ALIASES[key] ?? '') ?? null;
};

// Names involved in an alias (either side). Stale-row cleanup only runs
// for these players, so ordinary syncs issue no extra deletes.
const ALIASED_NAMES = new Set<string>([
  ...Object.keys(CRICCLUBS_NAME_ALIASES),
  ...Object.values(CRICCLUBS_NAME_ALIASES),
]);

export type RenamableRow = {
  match_row_id: string;
  innings_number: number;
  cricclubs_name: string;
  player_id: string | null;
} & Record<string, unknown>;

// When a player's CricClubs name changes, re-syncing an old match would
// insert a second row under the new name (the upsert key includes
// cricclubs_name), double-counting stats. Remove the stale row for the
// same player in the same innings before upserting the renamed one.
export const deleteStaleRenamedRows = async (
  client: SupabaseClient,
  table: 'cricclubs_batting' | 'cricclubs_bowling',
  teamColumn: 'batting_team' | 'bowling_team',
  rows: RenamableRow[],
): Promise<void> => {
  for (const row of rows) {
    if (!row.player_id) continue;
    if (!ALIASED_NAMES.has(row.cricclubs_name.trim().toLowerCase())) continue;
    const { error } = await client
      .from(table)
      .delete()
      .eq('match_row_id', row.match_row_id)
      .eq('innings_number', row.innings_number)
      .eq(teamColumn, row[teamColumn] as string)
      .eq('player_id', row.player_id)
      .neq('cricclubs_name', row.cricclubs_name);
    if (error) {
      throw new Error(`delete stale renamed ${table} row failed: ${error.message}`);
    }
  }
};
