'use client';

import { useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import { getSupabaseClient } from '@/lib/supabase/client';
import { Text, Skeleton, EmptyState } from '@/components/ui';
import { ChevronDown, Hand } from 'lucide-react';
import SeasonSelector from '../../components/SeasonSelector';
import { matchIdsForLeague } from '../../league-stats/lib/seasonAggregates';
import {
  buildPlayerMatchLines,
  computeChances,
  type AvailabilityRow,
  type ChanceBattingRow,
  type ChanceBowlingRow,
  type ChanceMatchInfo,
  type ChanceScheduleInfo,
} from '../lib/computeChances';

/**
 * Chances — opportunity metrics ("Design D: Due a chance").
 *
 * A ranked list, most-due first, answering the captain's rotation question:
 * who keeps standing out while others play? The measure is played ÷
 * available (see computeChances); the bar and the top-3 highlight exist so
 * the answer is visible before a single number is read.
 *
 * Data loading and season scoping deliberately mirror LeagueStatsView:
 * raw cricclubs rows filtered client-side by the selected season's
 * cricclubs_league_id (never by date), roster names from cricket_players.
 *
 * Availability (the weekly poll) lives in cricket_availability, scoped to
 * the season through cricket_schedule_matches. The table may not exist yet
 * (migration 011 not run) — that read is allowed to fail and simply means
 * "no poll rows", which the list renders as stood out "—".
 */

type MatchRow = {
  id: string;
  cricclubs_league_id: number | null;
  match_date: string | null;
  team_a: string;
  team_b: string;
};
type ScheduleRow = {
  id: string;
  season_id: string | null;
  match_date: string | null;
  opponent: string;
};
type AvailabilityDbRow = AvailabilityRow & { schedule_match_id: string };

const DUE_COUNT = 3;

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
  useEffect(() => {
    loadSeasons().catch(() => {
      // Non-fatal — the selector just stays as "No seasons" until retry.
    });
  }, [loadSeasons]);

  const [error, setError] = useState<string | null>(null);
  // Which (team, reload) pair the data on screen belongs to; anything else
  // is still loading. Derived rather than set in the effect, so the load
  // effect never writes state synchronously.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [matchesAll, setMatchesAll] = useState<MatchRow[]>([]);
  const [battingAll, setBattingAll] = useState<ChanceBattingRow[]>([]);
  const [bowlingAll, setBowlingAll] = useState<ChanceBowlingRow[]>([]);
  const [roster, setRoster] = useState<{ id: string; name: string }[]>([]);
  const [scheduleAll, setScheduleAll] = useState<ScheduleRow[]>([]);
  const [availabilityAll, setAvailabilityAll] = useState<AvailabilityDbRow[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => { setError(null); setReloadKey((k) => k + 1); };
  const loadKey = currentTeamId ? `${currentTeamId}:${reloadKey}` : null;
  const clientError = currentTeamId && !getSupabaseClient()
    ? 'Supabase client unavailable'
    : null;
  const shownError = error ?? clientError;
  const loading = loadKey !== null && loadedFor !== loadKey && !shownError;

  useEffect(() => {
    if (!currentTeamId) return;
    let cancelled = false;

    const supabase = getSupabaseClient();
    if (!supabase) return; // surfaced as `error` below, derived not set

    Promise.all([
      supabase
        .from('cricclubs_matches')
        .select('id, cricclubs_league_id, match_date, team_a, team_b')
        .eq('team_id', currentTeamId),
      supabase
        .from('cricclubs_batting')
        .select('match_row_id, player_id, runs, balls, not_out, did_not_bat')
        .eq('team_id', currentTeamId),
      supabase
        .from('cricclubs_bowling')
        .select('match_row_id, player_id, overs, runs, wickets')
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
    ]).then(([mch, bat, bowl, ros, sch, avl]) => {
      if (cancelled) return;
      const err = mch.error ?? bat.error ?? bowl.error ?? ros.error ?? sch.error;
      if (err) {
        setError(err.message);
        return;
      }
      setMatchesAll((mch.data ?? []) as MatchRow[]);
      setBattingAll((bat.data ?? []) as ChanceBattingRow[]);
      setBowlingAll((bowl.data ?? []) as ChanceBowlingRow[]);
      setRoster((ros.data ?? []) as { id: string; name: string }[]);
      setScheduleAll((sch.data ?? []) as ScheduleRow[]);
      setAvailabilityAll(avl.error ? [] : ((avl.data ?? []) as AvailabilityDbRow[]));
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

  const matchCount = seasonMatchIds ? seasonMatchIds.size : matchesAll.length;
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

  const rows = useMemo(
    () => computeChances(roster, batting, bowling, availability),
    [roster, batting, bowling, availability],
  );
  const dueCount = Math.min(DUE_COUNT, rows.length);
  const trackingStarted = availabilityAll.length > 0;
  const [expandedId, setExpandedId] = useState<string | null>(null);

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

  return (
    <div className="space-y-4">
      {/* Same editorial header as Matches: title is the page's name, season
          pill on the right. */}
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Text as="h1" size="2xl" weight="bold" tracking="tight">Chances</Text>
          <Text as="p" size="xs" color="muted" className="mt-0.5">
            Who got a chance to play, bat and bowl
          </Text>
        </div>
        <div className="flex-shrink-0">
          <SeasonSelector />
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<Hand size={32} />}
          title="No matches yet"
          description="Once scorecards land for this season, everyone's chances show up here, most due first."
        />
      ) : (
        <>
          <Text as="p" size="sm" color="muted" tabular className="pl-1">
            {matchCount} {matchCount === 1 ? 'match' : 'matches'} · {rows.length}{' '}
            {rows.length === 1 ? 'player' : 'players'} · {dueCount} due a chance
          </Text>

          <ol className="flex flex-col gap-2">
            {rows.map((r, i) => {
              const due = i < DUE_COUNT;
              const expanded = expandedId === r.playerId;
              return (
                <li
                  key={r.playerId}
                  className="rounded-[20px] px-4 py-3"
                  style={{
                    background: due
                      ? 'color-mix(in srgb, var(--orange) 10%, var(--card))'
                      : 'var(--card)',
                    boxShadow: 'var(--card-shadow)',
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={`${r.name}, played ${r.pct}% of matches they were available for. Tap for match by match.`}
                    onClick={() => setExpandedId(expanded ? null : r.playerId)}
                    className="flex w-full cursor-pointer items-center gap-3 text-left"
                  >
                    <span
                      className={
                        'w-6 flex-shrink-0 text-center text-[15px] tabular-nums '
                        + (due ? 'font-semibold text-[var(--text)]' : 'font-medium text-[var(--dim)]')
                      }
                    >
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[16px] font-semibold leading-snug text-[var(--text)]">
                          {r.name}
                        </span>
                        {due && (
                          <span
                            className="flex-shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none"
                            style={{
                              background: 'color-mix(in srgb, var(--orange) 18%, transparent)',
                              color: 'var(--orange)',
                            }}
                          >
                            Due a chance
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[13px] leading-snug text-[var(--muted)] tabular-nums">
                        Played {r.played} of {r.available} available · {r.pct}% · stood out{' '}
                        {r.stoodOut === null
                          ? '—'
                          : `${r.stoodOut} ${r.stoodOut === 1 ? 'time' : 'times'}`}
                      </span>
                    </span>
                    <span className="flex-shrink-0 text-right">
                      <span className="block text-[22px] font-bold leading-none tracking-tight tabular-nums text-[var(--text)]">
                        {r.pct}%
                      </span>
                      <span className="mt-1 block text-[12px] leading-none text-[var(--muted)]">
                        played
                      </span>
                    </span>
                    <ChevronDown
                      size={18}
                      aria-hidden
                      className="flex-shrink-0 text-[var(--dim)] transition-transform duration-200"
                      style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
                    />
                  </button>
                  {/* Fairness bar: orange when low, green when high. Colour is
                      backed by the % figure beside it, never alone. */}
                  <div
                    className="ml-9 mt-2.5 h-1.5 overflow-hidden rounded-full"
                    style={{ background: 'var(--fill)' }}
                    role="img"
                    aria-label={`${r.name} played ${r.pct}% of matches they were available for`}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${r.pct}%`,
                        background: r.pct >= 80 ? 'var(--green)' : 'var(--orange)',
                      }}
                    />
                  </div>
                  {expanded && (
                    <ul className="ml-9 mt-3 space-y-1.5 border-t border-[var(--border)] pt-3">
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
                          <span className="w-[52px] flex-shrink-0 tabular-nums text-[var(--muted)]">
                            {formatLineDate(line.date)}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-medium text-[var(--text)]">
                            vs {line.opponent}
                          </span>
                          <span
                            className="flex-shrink-0 tabular-nums"
                            style={{
                              color: line.status === 'stood-out' ? 'var(--orange)' : 'var(--muted)',
                              fontWeight: line.status === 'stood-out' ? 600 : 400,
                            }}
                          >
                            {line.status === 'stood-out'
                              ? 'Stood out — available, not picked'
                              : line.status === 'did-not-bat'
                                ? 'Did not bat'
                                : (line.summary ?? 'Played')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>

          <Text as="p" size="xs" color="muted" className="px-1 leading-relaxed">
            Stood out = available in the poll but not picked.{' '}
            {trackingStarted
              ? 'Counts update after every match.'
              : 'Tracking starts Dec 13, 2026.'}
          </Text>
        </>
      )}
    </div>
  );
}
