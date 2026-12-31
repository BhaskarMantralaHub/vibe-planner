'use client';

import { useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import { getSupabaseClient } from '@/lib/supabase/client';
import { perfStart, perfEnd } from '@/lib/perf';
import {
  fetchInnings,
  inningsScopeForSeason,
} from '../../lib/inningsQueries';
import { Text, Skeleton, EmptyState } from '@/components/ui';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { ChevronDown, Hand } from 'lucide-react';
import { matchIdsForLeague } from '../../league-stats/lib/seasonAggregates';
import {
  buildPlayerMatchLines,
  computeChances,
  countPlayedMatches,
  isPlayedMatch,
  rankMovement,
  type AvailabilityRow,
  type ChanceBattingRow,
  type ChanceBowlingRow,
  type ChanceMatchInfo,
  type ChanceScheduleInfo,
} from '../lib/computeChances';

/**
 * Chances — opportunity metrics.
 *
 * A ranked list, lowest played % first, answering the captain's rotation question:
 * who keeps standing out while others play? The measure is played ÷
 * available (see computeChances). Numbers only, no tags or highlights —
 * the captain decides who is due.
 *
 * Data loading and season scoping deliberately mirror LeagueStatsView:
 * raw cricclubs rows are scoped SERVER-side by the selected season's
 * cricclubs_league_id (never by date) via lib/inningsQueries, roster
 * names from cricket_players. The client-side match-id filter below
 * stays as the derivation over whichever rows the current scope fetched
 * — a no-op over rows the server already scoped, and the mechanism that
 * empties the list for a season whose league id is still null.
 *
 * Availability (the weekly poll) lives in cricket_availability, scoped to
 * the season through cricket_schedule_matches. The table may not exist yet
 * (migration 011 not run) — that read is allowed to fail and simply means
 * "no poll rows", which the list renders as stood out "—".
 *
 * When a season is selected, everyone on its roster
 * (cricket_season_players, left_at null) is listed — players yet to play
 * sit at the bottom with "—" instead of a percentage.
 */

type MatchRow = {
  id: string;
  cricclubs_league_id: number | null;
  match_date: string | null;
  team_a: string;
  team_b: string;
  winner_team: string | null;
  result_text: string | null;
};
type ScheduleRow = {
  id: string;
  season_id: string | null;
  match_date: string | null;
  opponent: string;
};
type AvailabilityDbRow = AvailabilityRow & { schedule_match_id: string };
type SeasonPlayerRow = {
  season_id: string;
  player_id: string;
  left_at: string | null;
};

// Column lists for the raw innings tables (this page's narrower read of
// the same tables LeagueStatsView reads in full).
const BATTING_INNINGS_COLUMNS = 'match_row_id, player_id, runs, balls, not_out, did_not_bat, batting_position';
const BOWLING_INNINGS_COLUMNS = 'match_row_id, player_id, overs, runs, wickets';


/** "Oct 11" — same short form the player sheet's timeline uses. */
function formatLineDate(date: string | null): string {
  if (!date) return '—';
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export default function ChancesView() {
  const { currentTeamId, userTeams } = useAuthStore();
  const loadSeasons = useCricketStore((s) => s.loadSeasons);
  const seasons = useCricketStore((s) => s.seasons);
  const selectedSeasonId = useCricketStore((s) => s.selectedSeasonId);
  /** The season selection is only knowable once loadSeasons settles (it
   *  early-returns when seasons are already in the store). The innings
   *  effect waits for this flag: before it, an unresolved selection reads
   *  as "no season", and fetching the career scope first would download
   *  every innings row only to discard them for the scoped refetch — the
   *  exact download the server-side scoping exists to remove. */
  const [seasonsReady, setSeasonsReady] = useState(false);
  useEffect(() => {
    let live = true;
    loadSeasons().catch(() => {
      // Non-fatal — the selector just stays as "No seasons" until retry.
    }).finally(() => {
      if (live) setSeasonsReady(true);
    });
    return () => { live = false; };
  }, [loadSeasons]);

  // Keyed to the load it came from: an error from a previous team/reload
  // must not stick around (and suppress the skeleton) after a switch.
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  // Which (team, reload) pair the data on screen belongs to; anything else
  // is still loading. Derived rather than set in the effect, so the load
  // effect never writes state synchronously.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [matchesAll, setMatchesAll] = useState<MatchRow[]>([]);
  // Innings rows for the CURRENT scope, server-filtered (see the innings
  // effect below). The `All` in the name predates server-side scoping: in
  // a season scope these are one season's rows, not the team's history.
  const [battingAll, setBattingAll] = useState<ChanceBattingRow[]>([]);
  const [bowlingAll, setBowlingAll] = useState<ChanceBowlingRow[]>([]);
  /** Scope key (`team:reload:scope`) the innings rows above belong to —
   *  the `loadedFor` discipline extended with the season scope, because
   *  the innings tier re-fetches on a season switch while the core tier
   *  does not. */
  const [inningsFor, setInningsFor] = useState<string | null>(null);
  const [roster, setRoster] = useState<{ id: string; name: string }[]>([]);
  const [scheduleAll, setScheduleAll] = useState<ScheduleRow[]>([]);
  const [availabilityAll, setAvailabilityAll] = useState<AvailabilityDbRow[]>([]);
  const [seasonPlayersAll, setSeasonPlayersAll] = useState<SeasonPlayerRow[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => { setError(null); setReloadKey((k) => k + 1); };
  const loadKey = currentTeamId ? `${currentTeamId}:${reloadKey}` : null;
  const clientError = currentTeamId && !getSupabaseClient()
    ? 'Supabase client unavailable'
    : null;
  // `shownError` and `loading` are derived further down, next to the
  // innings scope: both tiers (core + innings) feed them now.

  // Core tier — everything except the innings rows. Season-agnostic, so it
  // loads once per (team, reload); the innings tier below is the one that
  // re-fires on a season switch.
  useEffect(() => {
    if (!currentTeamId) return;
    let cancelled = false;

    const supabase = getSupabaseClient();
    if (!supabase) return; // surfaced as `error` below, derived not set

    const perfToken = perfStart('chances:load');
    Promise.all([
      supabase
        .from('cricclubs_matches')
        .select('id, cricclubs_league_id, match_date, team_a, team_b, winner_team, result_text')
        .eq('team_id', currentTeamId),
      supabase
        .from('cricket_players')
        .select('id, name')
        .eq('team_id', currentTeamId)
        .eq('is_active', true),
      supabase
        .from('cricket_schedule_matches')
        .select('id, season_id, match_date, opponent')
        .eq('team_id', currentTeamId),
      // Allowed to fail: until migration 011 runs, this table does not
      // exist and PostgREST errors. That is "tracking not started", not a
      // page error — the list still renders from scorecard data alone.
      supabase
        .from('cricket_availability')
        .select('schedule_match_id, player_id, status, picked')
        .eq('team_id', currentTeamId),
      // Season roster: everyone enrolled for the season is listed, even
      // with no appearances yet (Inique / Mayank, Fall 2026). Allowed to
      // fail like availability — on error the list falls back to
      // opportunity-story-only rather than breaking the page.
      supabase
        .from('cricket_season_players')
        .select('season_id, player_id, left_at')
        .eq('team_id', currentTeamId),
    ]).then(([mch, ros, sch, avl, spl]) => {
      perfEnd('chances:load', perfToken, { matches: mch.data?.length ?? 0 });
      if (cancelled) return;
      const err = mch.error ?? ros.error ?? sch.error;
      if (err) {
        setError({ key: `${currentTeamId}:${reloadKey}`, message: err.message });
        return;
      }
      setMatchesAll((mch.data ?? []) as MatchRow[]);
      setRoster((ros.data ?? []) as { id: string; name: string }[]);
      setScheduleAll((sch.data ?? []) as ScheduleRow[]);
      setAvailabilityAll(avl.error ? [] : ((avl.data ?? []) as AvailabilityDbRow[]));
      setSeasonPlayersAll(spl.error ? [] : ((spl.data ?? []) as SeasonPlayerRow[]));
      setLoadedFor(`${currentTeamId}:${reloadKey}`);
    });

    return () => { cancelled = true; };
  }, [currentTeamId, reloadKey]);

  // Season scoping, same rules as LeagueStatsView: by cricclubs league id,
  // a season with no league id scopes to the EMPTY set (honest nothing, not
  // another season's numbers), and no season selected means career-wide.
  const season = seasons.find((s) => s.id === selectedSeasonId);
  const seasonMatchIds = useMemo(
    () => {
      if (!season) return null;
      return matchIdsForLeague(matchesAll, season.cricclubs_league_id ?? null) ?? new Set<string>();
    },
    [season, matchesAll],
  );

  /* The innings tier's scope, via the shared mapping — the same three
   * states as LeagueStatsView. `inningsKey` folds the scope into the load
   * key, so a season switch marks the innings tier stale (the page
   * skeletons) while the core tier's data stays valid. */
  const inningsScope = useMemo(() => inningsScopeForSeason(season), [season]);
  const inningsKey = loadKey === null
    ? null
    : inningsScope.kind === 'season'
      ? `${loadKey}|season:${inningsScope.leagueId}`
      : `${loadKey}|${inningsScope.kind}`;
  /** Innings rows for the current scope are on screen — or, for the empty
   *  scope, are defined to be none: no fetch ever runs for it, and the
   *  derivations below filter the previous scope's rows to the empty set. */
  const inningsReady = inningsScope.kind === 'empty' || inningsFor === inningsKey;
  const shownError = (error && (error.key === loadKey || error.key === inningsKey) ? error.message : null) ?? clientError;
  const loading = loadKey !== null && (loadedFor !== loadKey || !inningsReady) && !shownError;

  // Innings tier — the raw batting/bowling rows, scoped SERVER-side by the
  // selected season's league id (lib/inningsQueries). A separate effect
  // from the core load because the scope is only knowable once the season
  // selection settles, and because it re-fires when the selection changes.
  // The `empty` scope never reaches the network.
  useEffect(() => {
    if (!currentTeamId || !seasonsReady || !inningsKey) return;
    if (inningsScope.kind === 'empty') return;
    if (inningsFor === inningsKey) return;
    const supabase = getSupabaseClient();
    if (!supabase) return; // surfaced as `error` above, derived not set
    let cancelled = false;
    const key = inningsKey;
    const scope = inningsScope;
    const perfToken = perfStart('chances:innings');
    Promise.all([
      fetchInnings<ChanceBattingRow>(supabase, 'cricclubs_batting', BATTING_INNINGS_COLUMNS, currentTeamId, scope),
      fetchInnings<ChanceBowlingRow>(supabase, 'cricclubs_bowling', BOWLING_INNINGS_COLUMNS, currentTeamId, scope),
    ]).then(([bat, bowl]) => {
      perfEnd('chances:innings', perfToken, {
        scope: scope.kind,
        battingRows: bat.data?.length ?? 0,
        bowlingRows: bowl.data?.length ?? 0,
      });
      if (cancelled) return;
      const err = bat.error ?? bowl.error;
      if (err) {
        setError({ key, message: err.message });
        return;
      }
      setBattingAll(bat.data ?? []);
      setBowlingAll(bowl.data ?? []);
      setInningsFor(key);
    });
    return () => { cancelled = true; };
  }, [currentTeamId, seasonsReady, inningsKey, inningsScope, inningsFor]);

  // No-result/cancelled fixtures are rows in cricclubs_matches too, but
  // nobody got a chance in them (Dec 5 vs Asuras) — the summary counts
  // only matches that actually happened.
  const matchCount = countPlayedMatches(
    seasonMatchIds ? matchesAll.filter((m) => seasonMatchIds.has(m.id)) : matchesAll,
  );
  const batting = useMemo(
    () => (seasonMatchIds ? battingAll.filter((r) => seasonMatchIds.has(r.match_row_id)) : battingAll),
    [battingAll, seasonMatchIds],
  );
  const bowling = useMemo(
    () => (seasonMatchIds ? bowlingAll.filter((r) => seasonMatchIds.has(r.match_row_id)) : bowlingAll),
    [bowlingAll, seasonMatchIds],
  );
  // Poll rows scope through the schedule: only this season's fixtures count.
  const availability = useMemo<AvailabilityDbRow[]>(() => {
    if (!season) return availabilityAll;
    const ids = new Set(scheduleAll.filter((m) => m.season_id === season.id).map((m) => m.id));
    return availabilityAll.filter((r) => ids.has(r.schedule_match_id));
  }, [availabilityAll, scheduleAll, season]);

  // Season roster for the selected season: enrolled and not left
  // (left_at null — same convention as the store's season-squad reads).
  // Guests enrolled for the season count; an active player not enrolled
  // (Vivek, not playing Fall) does not get a row unless he played/stood
  // out. Career view (no season) passes null: opportunity-story-only.
  const seasonRosterIds = useMemo<ReadonlySet<string> | null>(() => {
    if (!season) return null;
    return new Set(
      seasonPlayersAll
        .filter((sp) => sp.season_id === season.id && sp.left_at === null)
        .map((sp) => sp.player_id),
    );
  }, [season, seasonPlayersAll]);

  const rows = useMemo(
    () => computeChances(roster, batting, bowling, availability, seasonRosterIds),
    [roster, batting, bowling, availability, seasonRosterIds],
  );

  // Scoped to the selected season, like the rows themselves — another
  // season's poll rows say nothing about this one's footer.
  const trackingStarted = availability.length > 0;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Rows glide to their new positions when the ranking re-sorts (season
  // switch, fresh scorecard) instead of snapping — same auto-animate the
  // Moments feed uses; it honours prefers-reduced-motion itself.
  const [listParent] = useAutoAnimate();

  // Opponent names for the expanded per-match lines. Cricclubs names our
  // team "MTCA <team name>" (same convention LeagueStatsView relies on);
  // the opponent is whichever side is not us, prefix stripped for display.
  const matchInfos = useMemo<ChanceMatchInfo[]>(() => {
    const myTeam = userTeams.find((t) => t.team_id === currentTeamId);
    const ours = myTeam ? `MTCA ${myTeam.team_name}` : 'MTCA Sunrisers Manteca';
    const scoped = seasonMatchIds
      ? matchesAll.filter((m) => seasonMatchIds.has(m.id))
      : matchesAll;
    return scoped.map((m) => ({
      id: m.id,
      date: m.match_date,
      opponent: (m.team_a === ours ? m.team_b : m.team_a).replace(/^MTCA\s+/i, ''),
      winner_team: m.winner_team,
      result_text: m.result_text,
    }));
  }, [matchesAll, seasonMatchIds, userTeams, currentTeamId]);
  const scheduleInfos = useMemo<ChanceScheduleInfo[]>(
    () => scheduleAll
      .filter((m) => !season || m.season_id === season.id)
      .map((m) => ({ id: m.id, date: m.match_date, opponent: m.opponent })),
    [scheduleAll, season],
  );
  const linesFor = (playerId: string) =>
    buildPlayerMatchLines(playerId, matchInfos, batting, bowling, scheduleInfos, availability);

  /* Ranking movement since the latest played match, for the plain-words
   * line on each row ("Fewer chances than last match"). Recomputed by
   * rerunning the same pure computation with the latest match taken out:
   * its scorecard rows dropped, and its availability rows dropped via the
   * schedule fixture on the same date against the same opponent (the join
   * the per-match lines already use). Only RANK changes are reported —
   * being absent never moves your own numbers, and a player whose rank is
   * unchanged (or who wasn't ranked before) gets no line. Delta > 0 means
   * the player moved TOWARD the top of the list (rank 1 = fewest chances),
   * i.e. fewer chances than last match. */
  const movement = useMemo(() => {
    const played = matchInfos.filter(isPlayedMatch);
    if (played.length < 2) return new Map<string, number>();
    const latest = played.reduce((a, b) => ((a.date ?? '') >= (b.date ?? '') ? a : b));
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    let latestScheduleIds = new Set(
      scheduleInfos
        .filter((s) => s.date === latest.date && norm(s.opponent) === norm(latest.opponent))
        .map((s) => s.id),
    );
    // Same fallback buildPlayerMatchLines uses: when the schedule's
    // opponent string differs from the scorecard's ("Smashers" vs
    // "Smashers XI"), a lone fixture on that date is unambiguous — use it,
    // or the latest match's stood-out rows would stay in the "previous"
    // run and the movement would be measured against the wrong baseline.
    if (latestScheduleIds.size === 0) {
      const sameDate = scheduleInfos.filter((s) => s.date === latest.date);
      if (sameDate.length === 1) latestScheduleIds = new Set([sameDate[0]!.id]);
    }
    const prevRows = computeChances(
      roster,
      batting.filter((r) => r.match_row_id !== latest.id),
      bowling.filter((r) => r.match_row_id !== latest.id),
      availability.filter((r) => !latestScheduleIds.has(r.schedule_match_id)),
      seasonRosterIds,
    );
    return rankMovement(rows, prevRows);
  }, [matchInfos, scheduleInfos, roster, batting, bowling, availability, seasonRosterIds, rows]);

  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-12 rounded-[14px]" />
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[72px] rounded-[20px]" />
        ))}
      </div>
    );
  }

  if (shownError) {
    return (
      <EmptyState
        icon={<Hand size={32} />}
        title="Couldn't load chances"
        description={shownError}
        action={{ label: 'Retry', onClick: reload }}
      />
    );
  }

  // No header here: the page shell owns the shared Matches-section header
  // (page name + season pill top-right, above the tab switcher), identical
  // on Matches, Stats and Chances so the pill never jumps between tabs.
  return (
    <div className="space-y-4">
      {rows.length === 0 ? (
        <EmptyState
          icon={<Hand size={32} />}
          title="No matches yet"
          description="Once scorecards land for this season, everyone's chances show up here, lowest played % first."
        />
      ) : (
        <>
          <Text as="p" size="sm" color="muted" tabular className="pl-1">
            {matchCount} {matchCount === 1 ? 'match' : 'matches'} · {rows.length}{' '}
            {rows.length === 1 ? 'player' : 'players'}
          </Text>

          <ol ref={listParent} className="flex flex-col gap-2">
            {rows.map((r, i) => {
              const expanded = expandedId === r.playerId;
              return (
                <li
                  key={r.playerId}
                  className="rounded-[20px]"
                  style={{
                    background: 'var(--card)',
                    boxShadow: 'var(--card-shadow)',
                  }}
                >
                  {/* The whole card is the tap target (bar included): a
                      button only as tall as name+subtitle left the card's
                      lower half dead on a phone. */}
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={`chances-lines-${r.playerId}`}
                    aria-label={`${r.name}, available ${r.available} of ${matchCount}, played ${r.played}, ${r.stoodOut === null ? 'stood out not tracked yet' : `stood out ${r.stoodOut} ${r.stoodOut === 1 ? 'time' : 'times'}`}, ${r.pct === null ? 'not available yet this season' : `${r.pct}% played`}. Tap for match by match.`}
                    onClick={() => setExpandedId(expanded ? null : r.playerId)}
                    className="block min-h-11 w-full cursor-pointer rounded-[20px] px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cricket)]"
                  >
                    <span className="flex items-center gap-3">
                      {/* Rank weight matches LeaderboardList: top 3
                          semibold ink, the rest medium dim. */}
                      <span
                        className={
                          'w-6 flex-shrink-0 text-center text-[15px] tabular-nums '
                          + (i < 3 ? 'font-semibold text-[var(--text)]' : 'font-medium text-[var(--dim)]')
                        }
                      >
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px] font-semibold leading-snug text-[var(--text)]">
                          {r.name}
                        </span>
                        {/* "Available 3 of 5 · Played 2 · Stood out 1" —
                            full labels, 0 shown too. At 13px that string
                            is ~270px, wider than the ~180px a 360px phone
                            leaves in this column, so it wraps to a second
                            line instead of truncating: the stood-out
                            count — the point of the page — must never be
                            the part that gets cut. "—" when the season
                            has no poll tracking yet. */}
                        <span className="block text-[13px] leading-snug text-[var(--muted)] tabular-nums">
                          Available {r.available} of {matchCount} · Played{' '}
                          {r.played} · Stood out{' '}
                          {r.stoodOut === null ? '—' : r.stoodOut}
                        </span>
                      </span>
                      <span className="flex-shrink-0 text-right">
                        {/* "—" for season-roster players not yet
                            available: 0/0 is neither 0% nor 100%. */}
                        <span className="block text-[22px] font-bold leading-none tracking-tight tabular-nums text-[var(--text)]">
                          {r.pct === null ? '—' : `${r.pct}%`}
                        </span>
                        <span className="mt-1 block text-[12px] leading-none text-[var(--muted)]">
                          played
                        </span>
                        {/* Ranking movement since the last match, in plain
                            words and a neutral colour — deliberately no
                            arrow and no green/red: moving up this list
                            means FEWER chances, so colour-coding it would
                            read backwards. */}
                        {movement.has(r.playerId) && (
                          <span className="mt-1.5 block max-w-[110px] text-[11px] leading-snug text-[var(--muted)]">
                            {movement.get(r.playerId)! > 0
                              ? 'Fewer chances than last match'
                              : 'More chances than last match'}
                          </span>
                        )}
                      </span>
                      <ChevronDown
                        size={18}
                        aria-hidden
                        className="flex-shrink-0 text-[var(--dim)] transition-transform duration-200"
                        style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
                      />
                    </span>
                    {/* Fairness bar: brand blue like the FeeTracker
                        progress bar (var(--cricket)), orange below 80%
                        so low-opportunity players stand out at a glance. */}
                    <span
                      className="ml-9 mt-2.5 block h-1.5 overflow-hidden rounded-full"
                      style={{ background: 'var(--fill)' }}
                      role="img"
                      aria-label={r.pct === null
                        ? `${r.name} has not been available yet this season`
                        : `${r.name} played ${r.pct}% of matches they were available for`}
                    >
                      {/* Empty (muted track only) when pct is null. The
                          width eases to its value on mount / season switch.
                          The duration is a motion TOKEN (--duration-slower),
                          which globals.css zeroes under
                          prefers-reduced-motion — a hard-coded duration-700
                          would keep animating there. */}
                      <span
                        className="block h-full rounded-full transition-[width] duration-[var(--duration-slower)] ease-out"
                        style={{
                          width: `${r.pct ?? 0}%`,
                          background: r.pct !== null && r.pct < 80
                            ? 'var(--orange)'
                            : 'var(--cricket)',
                        }}
                      />
                    </span>
                  </button>
                  {/* ml-4, not aligned under the name: the old 52px indent
                      plus a flex-shrink-0 summary left the opponent
                      ~49px at 360px —
                      "vs Centu…". The summary now stacks under the
                      opponent, so the opponent (the identifying info) gets
                      the full remaining width: ~228px at 360px, enough for
                      "vs Jolly-lo-Gymkhana". */}
                  {expanded && (
                    <ul
                      id={`chances-lines-${r.playerId}`}
                      className="mb-3 ml-4 mr-4 space-y-1.5 border-t border-[var(--border)] pt-3"
                    >
                      {linesFor(r.playerId).map((line) => (
                        <li
                          key={line.key}
                          className="flex items-baseline gap-2 rounded-lg px-2 py-1 text-[13px] leading-snug"
                          style={
                            line.status === 'stood-out'
                              ? { background: 'color-mix(in srgb, var(--orange) 14%, transparent)' }
                              : undefined
                          }
                        >
                          <span className="w-[52px] flex-shrink-0 font-medium tabular-nums text-[var(--muted)]">
                            {formatLineDate(line.date)}
                          </span>
                          <span className="min-w-0 flex-1">
                            {/* Not-played lines are muted throughout, no
                                highlight: the match happened, he just
                                wasn't in it. */}
                            <span
                              className={`block truncate ${line.status === 'unavailable' ? 'text-[var(--muted)]' : 'font-medium text-[var(--text)]'}`}
                            >
                              vs {line.opponent}
                            </span>
                            <span
                              className="block tabular-nums"
                              style={{
                                color: line.status === 'stood-out' ? 'var(--orange-text)' : 'var(--muted)',
                                fontWeight: line.status === 'stood-out' ? 600 : 400,
                              }}
                            >
                              {/* Short status; the footer defines
                                  "stood out". */}
                              {line.status === 'stood-out'
                                ? 'Stood out'
                                : line.status === 'unavailable'
                                  ? 'Unavailable'
                                  : (line.summary ?? 'Played')}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>

          <Text as="p" size="sm" color="muted" className="px-1 leading-relaxed">
            Stood out = available in the poll but not picked. Unavailable =
            didn&apos;t take the field that match.{' '}
            {trackingStarted
              ? 'Counts update after every match.'
              : 'Tracking starts Dec 13, 2026.'}
          </Text>
        </>
      )}
    </div>
  );
}
