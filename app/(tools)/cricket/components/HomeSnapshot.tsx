'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, EllipsisVertical } from 'lucide-react';
import { Text, Skeleton, ActionSheet, type CardMenuItem } from '@/components/ui';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import { getSupabaseClient, isCloudMode } from '@/lib/supabase/client';
import { useUmpiringStore, isLiveDuty, todayPT } from '@/stores/umpiring-store';
import UmpireIcon from '@/components/icons/UmpireIcon';
import SeasonRecord, { seasonRecordFromCompleted } from './SeasonRecord';
import {
  NextMatchHero,
  CompletedMatchCard,
  partitionScheduleMatches,
  useMatchMenu,
  type Match,
  type CricclubsMeta,
} from './MatchSchedule';
import { useSeasonEditable } from '../lib/use-season-editable';
import { buildDutyMenuItems, dutyMatchContext } from '../lib/duty-menu';
import { whatsappShareUrl } from '@/lib/duty-share';
import { getTeamName } from '../lib/constants';
import { toast } from 'sonner';
import DutyAssignSheet from './DutyAssignSheet';
import { computeMatchPerformers, type MatchPerformer } from '../lib/match-performers';
import { buildMatchRecap } from '../lib/match-recap';
import { myCricketPlayer } from '../lib/my-player';
import { PoolFundHero } from './ExpenseList';
import GalleryPostCard from './GalleryPost';
import PlayerAvatar from '../league-stats/components/PlayerAvatar';
import LeaderboardList, { type LeaderboardEntry } from '../league-stats/components/LeaderboardList';
import {
  aggregateBatting,
  aggregateBowling,
  matchIdsForLeague,
} from '../league-stats/lib/seasonAggregates';
import {
  compareBattingRows,
  compareBowlingRows,
  compareCatchesRows,
  computeBestBowlingFigures,
  computeMatchesPlayed,
  type BattingSeasonRow,
  type BowlingSeasonRow,
} from '../league-stats/lib/computeStats';
import { buildAwardNameIndex, countAwardsForScope } from '../league-stats/lib/playerOfMatch';
import {
  computeCatches,
  type BattingMatchRow,
  type BowlingMatchRow,
  type MatchRow,
  type RosterRow,
} from '../league-stats/components/LeagueStatsView';
import type { CricketUmpiringDuty, GalleryPost } from '@/types/cricket';

/**
 * Home — the snapshot. The whole season at a glance: record, next match,
 * last match, the team's upcoming umpiring duties, the season's top
 * performers, the money, and the latest Moment, each block linking
 * through to its full page. It replaced the four summary tiles and the
 * "For you" strip (whose two rows grew into the Next match and Umpiring
 * blocks below).
 *
 * Every figure comes from the same loaders and computations as the page
 * it snapshots — partitionScheduleMatches + seasonRecordFromCompleted
 * for the matches, computeMatchPerformers for the last match's Top
 * performers, the umpiring store for duties, seasonAggregates +
 * computeCatches + the shared comparators for the leaders, and the
 * dashboard's computeSeasonPool figures for Money (passed in as props),
 * which the block renders through the Expenses page's own PoolFundHero
 * rather than a snapshot-only summary. The Latest
 * Moment is the Moments feed's real GalleryPostCard, not a lookalike.
 * Nothing here re-derives a number its own way.
 *
 * The Next match hero carries the Matches page's ⋮ menu (useMatchMenu,
 * shared — same items and actions), and the headline figures count up
 * once when they first scroll into view: each shared component takes
 * an opt-in prop (SeasonRecord animateNumbers, PoolFundHero
 * animateOnView, LeaderboardList animateValues) that only Home
 * passes, so Matches, Expenses and Stats render statically exactly as
 * before. The hero's countdown joins in through
 * animateCountdownOnView: its figures sweep once on first entry, then
 * hand back to the live rolling tick.
 *
 * The Umpiring block is dressed as the action item it is — a tinted
 * card with an accent bar and a "Duty" chip, not another plain stat
 * card — and carries its own ⋮ menu (lib/duty-menu): the same items
 * and gates UmpiringBoard offers for a duty, wired to the same store
 * actions and the board's own assign sheet.
 *
 * A block with nothing to show renders nothing at all — the ForYouStrip
 * rule. Home never shows an empty card.
 */

/* ── Small presentation helpers (the same shapes neighbouring
 *    components use; the formatting, not the figures) ── */

const fmtDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric',
  });

const fmtTime = (t: string | null) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return '';
  const d = new Date();
  d.setHours(h, m ?? 0, 0, 0);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
};

const fmt1 = (v: number | null): string => (v == null ? '—' : v.toFixed(1));
const fmt2 = (v: number | null): string => (v == null ? '—' : v.toFixed(2));
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const detail = (...parts: Array<string | null>) => parts.filter(Boolean).join(' · ');

/* ── Section header — the mockup's pattern: the block's name, and the
 *    page it belongs to as a quiet blue link on the right. ── */
function SectionHead({ title, href, linkLabel }: { title: string; href: string; linkLabel: string }) {
  return (
    <div className="mb-2.5 mt-6 flex items-baseline justify-between px-0.5">
      <Text as="h2" size="lg" weight="bold" tracking="tight">{title}</Text>
      <Link
        href={href}
        className="flex min-h-8 items-center gap-0.5 py-1 pl-2 text-sm font-medium text-[var(--cricket)]"
      >
        {linkLabel}
        <ChevronRight size={15} aria-hidden />
      </Link>
    </div>
  );
}

const cardSurface = {
  background: 'var(--card)',
  boxShadow: 'var(--card-shadow)',
} as const;

/* ══ Matches data ════════════════════════════════════════════════════
 * The same three reads MatchSchedule makes — the season's schedule rows,
 * the cricclubs meta lookup (scorecard / toss / PoM), and the scorecard
 * rows behind Top performers — narrowed to what Home shows: the next
 * fixture, the last result, and the record over the completed list. */
function useHomeMatches() {
  const { currentTeamId, userTeams } = useAuthStore();
  const selectedSeasonId = useCricketStore((s) => s.selectedSeasonId);
  const [matches, setMatches] = useState<Match[]>([]);
  const [ready, setReady] = useState(false);
  /* Which season the rows currently in `matches` belong to — written by
   * the fetch below and by the seed effect, read by the seed effect to
   * decide whether the seed may apply. List LENGTH was the old proxy and
   * it answers the wrong question on a season switch: the list is
   * non-empty then, but it holds the PREVIOUS season's rows. */
  const rowsSeasonRef = useRef<string | null>(null);
  const [cricclubsLookup, setCricclubsLookup] = useState<Map<string, CricclubsMeta>>(new Map());
  const [performersByMatchId, setPerformersByMatchId] = useState<Map<string, MatchPerformer[]>>(new Map());

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    (async () => {
      if (!isCloudMode()) {
        try {
          const raw = localStorage.getItem('cricket_schedule_matches');
          if (!cancelled) {
            rowsSeasonRef.current = selectedSeasonId;
            setMatches(raw ? (JSON.parse(raw) as Match[]) : []);
          }
        } catch {
          if (!cancelled) setMatches([]);
        }
        if (!cancelled) setReady(true);
        return;
      }
      if (!selectedSeasonId) { if (!cancelled) setReady(true); return; }
      const supabase = getSupabaseClient();
      if (!supabase) { if (!cancelled) setReady(true); return; }
      const { data, error } = await supabase
        .from('cricket_schedule_matches')
        .select('*')
        .eq('season_id', selectedSeasonId)
        .order('match_date', { ascending: true });
      if (cancelled) return;
      if (!error && data) {
        rowsSeasonRef.current = selectedSeasonId;
        setMatches(data as Match[]);
      }
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [selectedSeasonId]);

  /* ── Seed from the dashboard RPC (perf plan step 3) ──
   * Once migration 013 is applied, get_dashboard_data carries the team's
   * schedule rows and loadAll stores them as a first-paint seed. When the
   * seed is stamped with THIS team, paint the selected season's rows from
   * it (and lift the ready gate) instead of waiting on the fetch above —
   * which still runs on every mount and replaces them with fresh rows, so
   * time/venue freshness is exactly as good as before the seed existed.
   * Before the migration, loadAll never writes the seed and this effect
   * is a no-op.
   *
   * Whether the seed may apply is decided by rowsSeasonRef — the season
   * the rows currently on screen belong to — never by list length. First
   * mount: the ref is unset, so the seed applies. Season switch: the ref
   * still names the OLD season, so the seed applies the NEW season's rows
   * and lifts the gate with the correct rows already in place. Once the
   * fetch (or the hero's ⋮ menu) has put the selected season's rows in
   * place, the ref matches and a later seed refresh must not overwrite
   * them — and must not touch the gate either: on a switch the fetch
   * effect has just re-closed it, and lifting it over the previous
   * season's rows would flash a wrong W/L record and next-match hero
   * under the new season's pill. The gate lifts only in the branch where
   * the seed was actually applied. */
  const seededMatches = useCricketStore((s) => s.scheduleMatches);
  const seededTeamId = useCricketStore((s) => s.scheduleMatchesTeamId);
  useEffect(() => {
    if (!isCloudMode() || !selectedSeasonId) return;
    if (!currentTeamId || seededTeamId !== currentTeamId || seededMatches.length === 0) return;
    if (rowsSeasonRef.current === selectedSeasonId) return;
    const rows = seededMatches.filter((m) => m.season_id === selectedSeasonId);
    if (rows.length === 0) return;
    rowsSeasonRef.current = selectedSeasonId;
    setMatches(rows as Match[]);
    setReady(true);
  }, [seededMatches, seededTeamId, selectedSeasonId, currentTeamId]);

  // Cricclubs metadata, keyed exactly as MatchSchedule keys it.
  useEffect(() => {
    if (!currentTeamId) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const myTeam = userTeams.find((t) => t.team_id === currentTeamId);
    const cricclubsMyName = myTeam ? `MTCA ${myTeam.team_name}` : 'MTCA Sunrisers Manteca';
    const normalize = (s: string) => s.toLowerCase().replace(/^mtca\s+/i, '').trim();
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('cricclubs_matches')
        .select('id, match_date, team_a, team_b, scorecard_url, toss_winner, toss_decision, player_of_match')
        .eq('team_id', currentTeamId);
      if (cancelled) return;
      if (error || !data) { setCricclubsLookup(new Map()); return; }
      const map = new Map<string, CricclubsMeta>();
      for (const m of data as {
        id: string;
        match_date: string | null;
        team_a: string;
        team_b: string;
        scorecard_url: string | null;
        toss_winner: string | null;
        toss_decision: 'bat' | 'bowl' | null;
        player_of_match: string | null;
      }[]) {
        if (!m.match_date) continue;
        const opponent = m.team_a === cricclubsMyName ? m.team_b : m.team_a;
        const key = `${m.match_date}|${normalize(opponent)}`;
        const prev = map.get(key);
        if (prev?.scorecard_url && !m.scorecard_url) continue;
        map.set(key, {
          match_row_id: m.id,
          scorecard_url: m.scorecard_url,
          toss_winner: m.toss_winner,
          toss_decision: m.toss_decision,
          player_of_match: m.player_of_match,
        });
      }
      setCricclubsLookup(map);
    })();
    return () => { cancelled = true; };
  }, [currentTeamId, userTeams]);

  // Top performers per cricclubs match, from the synced scorecard rows —
  // the same computeMatchPerformers call the Completed tab makes.
  useEffect(() => {
    if (!currentTeamId) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const myTeam = userTeams.find((t) => t.team_id === currentTeamId);
    const cricclubsMyName = myTeam ? `MTCA ${myTeam.team_name}` : 'MTCA Sunrisers Manteca';
    let cancelled = false;
    setPerformersByMatchId(new Map());
    (async () => {
      const [bat, bowl, ros] = await Promise.all([
        supabase
          .from('cricclubs_batting')
          .select('match_row_id, player_id, cricclubs_name, batting_team, runs, balls, not_out, did_not_bat, dismissal')
          .eq('team_id', currentTeamId),
        supabase
          .from('cricclubs_bowling')
          .select('match_row_id, player_id, cricclubs_name, runs, wickets')
          .eq('team_id', currentTeamId),
        supabase
          .from('cricket_players')
          .select('id, name')
          .eq('team_id', currentTeamId),
      ]);
      if (cancelled || bat.error || bowl.error) return;
      const nameById = new Map(
        ((ros.data ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]),
      );
      setPerformersByMatchId(
        computeMatchPerformers(bat.data ?? [], bowl.data ?? [], nameById, cricclubsMyName),
      );
    })();
    return () => { cancelled = true; };
  }, [currentTeamId, userTeams]);

  const metaFor = (match: Match): CricclubsMeta | undefined => {
    if (!match.match_date || !match.opponent) return undefined;
    const key = `${match.match_date}|${match.opponent.toLowerCase().replace(/^mtca\s+/i, '').trim()}`;
    return cricclubsLookup.get(key);
  };

  return { matches, setMatches, ready, metaFor, performersByMatchId };
}

/* ══ Season leaders data ═════════════════════════════════════════════
 * LeagueStatsView's reads and season scoping, narrowed to the three
 * snapshot groups. Scoping is by cricclubs LEAGUE id, never dates, and a
 * season with no league id scopes to the empty set — the same rules,
 * because the aggregates come from the same seasonAggregates module and
 * the fielding figures from the same computeCatches. */
function useHomeLeaders() {
  const { currentTeamId, userTeams } = useAuthStore();
  const seasons = useCricketStore((s) => s.seasons);
  const selectedSeasonId = useCricketStore((s) => s.selectedSeasonId);
  const [matchesAll, setMatchesAll] = useState<MatchRow[]>([]);
  const [battingMatchesAll, setBattingMatchesAll] = useState<BattingMatchRow[]>([]);
  const [bowlingMatchesAll, setBowlingMatchesAll] = useState<BowlingMatchRow[]>([]);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [ready, setReady] = useState(false);

  const cricclubsTeamName = useMemo(() => {
    const myTeam = userTeams.find((t) => t.team_id === currentTeamId);
    if (!myTeam) return 'MTCA Sunrisers Manteca';
    return `MTCA ${myTeam.team_name}`;
  }, [currentTeamId, userTeams]);

  useEffect(() => {
    if (!currentTeamId) return;
    const supabase = getSupabaseClient();
    if (!supabase) { setReady(true); return; }
    let cancelled = false;
    setReady(false);
    (async () => {
      const [mch, ros, batm, bowm] = await Promise.all([
        supabase
          .from('cricclubs_matches')
          .select('id, team_id, team_a, team_b, match_date, winner_team, league_name, division, cricclubs_league_id, player_of_match')
          .eq('team_id', currentTeamId)
          .order('match_date', { ascending: true }),
        supabase
          .from('cricket_players')
          .select('id, name, photo_url, user_id, email, is_active')
          .eq('team_id', currentTeamId)
          .eq('is_active', true),
        supabase
          .from('cricclubs_batting')
          .select(
            'match_row_id, team_id, player_id, cricclubs_name, batting_team, ' +
              'innings_number, batting_position, runs, balls, fours, sixes, ' +
              'strike_rate, dismissal, not_out, did_not_bat',
          )
          .eq('team_id', currentTeamId),
        supabase
          .from('cricclubs_bowling')
          .select(
            'match_row_id, team_id, player_id, cricclubs_name, bowling_team, ' +
              'overs, maidens, runs, wickets, economy',
          )
          .eq('team_id', currentTeamId),
      ]);
      if (cancelled) return;
      if (!mch.error && mch.data) setMatchesAll(mch.data as MatchRow[]);
      if (!ros.error && ros.data) setRoster(ros.data as RosterRow[]);
      if (!batm.error && batm.data) setBattingMatchesAll(batm.data as BattingMatchRow[]);
      if (!bowm.error && bowm.data) setBowlingMatchesAll(bowm.data as BowlingMatchRow[]);
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [currentTeamId]);

  const season = seasons.find((s) => s.id === selectedSeasonId);
  const seasonLeagueId = season?.cricclubs_league_id ?? null;

  const seasonMatchIds = useMemo(() => {
    if (!season) return null;
    return matchIdsForLeague(matchesAll, seasonLeagueId) ?? new Set<string>();
  }, [season, matchesAll, seasonLeagueId]);

  const battingMatches = useMemo(
    () => (seasonMatchIds ? battingMatchesAll.filter((r) => seasonMatchIds.has(r.match_row_id)) : battingMatchesAll),
    [battingMatchesAll, seasonMatchIds],
  );
  const bowlingMatches = useMemo(
    () => (seasonMatchIds ? bowlingMatchesAll.filter((r) => seasonMatchIds.has(r.match_row_id)) : bowlingMatchesAll),
    [bowlingMatchesAll, seasonMatchIds],
  );

  const rosterNameById = useMemo(() => new Map(roster.map((r) => [r.id, r.name])), [roster]);
  const photoUrlByPlayer = useMemo(() => new Map(roster.map((r) => [r.id, r.photo_url ?? null])), [roster]);

  const batting = useMemo(
    () => aggregateBatting(battingMatches, rosterNameById) as unknown as BattingSeasonRow[],
    [battingMatches, rosterNameById],
  );
  const bowling = useMemo(
    () => aggregateBowling(bowlingMatches, rosterNameById) as unknown as BowlingSeasonRow[],
    [bowlingMatches, rosterNameById],
  );

  const { catchesTotals, catchEvents } = useMemo(() => {
    const r = computeCatches(battingMatches, roster, cricclubsTeamName);
    return { catchesTotals: r.totals, catchEvents: r.events };
  }, [battingMatches, roster, cricclubsTeamName]);

  const catchesByPlayer = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const ev of catchEvents) {
      if (!m.has(ev.catcher_player_id)) m.set(ev.catcher_player_id, new Map());
      const inner = m.get(ev.catcher_player_id)!;
      inner.set(ev.match_row_id, (inner.get(ev.match_row_id) ?? 0) + 1);
    }
    return m;
  }, [catchEvents]);

  const matchesPlayedByPlayer = useMemo(
    () => computeMatchesPlayed(battingMatches, bowlingMatches),
    [battingMatches, bowlingMatches],
  );
  const bestBowlingByPlayer = useMemo(
    () => computeBestBowlingFigures(bowlingMatches),
    [bowlingMatches],
  );
  const awardsByPlayer = useMemo(
    () => countAwardsForScope(
      matchesAll,
      season ? { cricclubs_league_id: seasonLeagueId } : null,
      buildAwardNameIndex(roster, [...battingMatchesAll, ...bowlingMatchesAll]),
    ),
    [matchesAll, season, seasonLeagueId, roster, battingMatchesAll, bowlingMatchesAll],
  );

  // The snapshot groups, in the Stats page's own entry shape and detail
  // strings, so a row here and the same row there read identically.
  const groups = useMemo(() => {
    const battingEntries: LeaderboardEntry[] = [...batting]
      .sort(compareBattingRows)
      .slice(0, 3)
      .map((r) => ({
        id: r.player_id,
        name: r.player_name,
        photoUrl: r.player_id ? photoUrlByPlayer.get(r.player_id) : null,
        value: r.runs,
        display: String(r.runs),
        detail: detail(
          `${r.innings} inns`,
          r.batting_average == null ? null : `Avg ${fmt1(r.batting_average)}`,
          r.strike_rate == null ? null : `SR ${fmt1(r.strike_rate)}`,
        ),
      }));
    const bowlingEntries: LeaderboardEntry[] = [...bowling]
      .sort(compareBowlingRows)
      .slice(0, 3)
      .map((r) => {
        const best = r.player_id ? bestBowlingByPlayer.get(r.player_id) : undefined;
        return {
          id: r.player_id,
          name: r.player_name,
          photoUrl: r.player_id ? photoUrlByPlayer.get(r.player_id) : null,
          value: r.wickets,
          display: String(r.wickets),
          detail: detail(
            r.economy == null ? null : `Econ ${fmt2(r.economy)}`,
            best ? `Best ${best.display}` : null,
            `${Math.floor(r.balls / 6)}.${r.balls % 6} ov`,
          ),
        };
      });
    const fieldingEntries: LeaderboardEntry[] = [...catchesTotals]
      .sort(compareCatchesRows)
      .slice(0, 1)
      .map((r) => {
        const perMatch = catchesByPlayer.get(r.player_id);
        const best = perMatch && perMatch.size > 0 ? Math.max(...perMatch.values()) : 0;
        const played = matchesPlayedByPlayer.get(r.player_id);
        return {
          id: r.player_id,
          name: r.player_name,
          photoUrl: photoUrlByPlayer.get(r.player_id),
          value: r.catches,
          display: String(r.catches),
          detail: detail(
            played ? count(played, 'match', 'matches') : null,
            r.runouts > 0 ? count(r.runouts, 'run-out') : null,
            best > 1 ? `Best ${best}` : null,
          ),
        };
      });
    return [
      { key: 'batting', label: 'Batting', unit: ['run', 'runs'] as [string, string], entries: battingEntries },
      { key: 'bowling', label: 'Bowling', unit: ['wicket', 'wickets'] as [string, string], entries: bowlingEntries },
      { key: 'fielding', label: 'Fielding', unit: ['catch', 'catches'] as [string, string], entries: fieldingEntries },
    ]
      .filter((g) => g.entries.length > 0)
      // Rank context for each group's leader — the figure plus where it
      // stands ("19 wkts · #1 this season"), so the snapshot's top row
      // reads as a standing, not just a number. Only the leader carries
      // it; the rows below are the chasing pack.
      .map((g) => ({
        ...g,
        entries: g.entries.map((e, i) => (i === 0 ? { ...e, detail: detail(e.detail, '#1 this season') } : e)),
      }));
  }, [batting, bowling, catchesTotals, catchesByPlayer, matchesPlayedByPlayer, bestBowlingByPlayer, photoUrlByPlayer]);

  return { ready, groups, awardsByPlayer };
}

/* ══ Blocks ══════════════════════════════════════════════════════════ */

function MatchesSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <div className="rounded-2xl p-4 sm:p-5" style={cardSurface}>
        <Skeleton className="h-3 w-20" />
        <Skeleton className="mt-2 h-6 w-44" />
        <div className="mb-4 mt-4 flex items-start gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col items-start">
              <Skeleton className="h-[34px] w-11" />
              <Skeleton className="mt-1.5 h-2.5 w-8" />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-2 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
          <Skeleton className="h-3.5 w-52" />
          <Skeleton className="h-3.5 w-40" />
        </div>
      </div>
      <div className="rounded-2xl px-4 py-3.5" style={cardSurface}>
        <Skeleton className="h-6 w-32 rounded-full" />
        <Skeleton className="mt-3 h-4 w-full" />
        <Skeleton className="mt-2 h-4 w-3/4" />
      </div>
    </div>
  );
}

function LeadersSkeleton() {
  return (
    <div>
      <SectionHead title="Top performers" href="/cricket/league-stats" linkLabel="See all" />
      <div className="rounded-2xl px-4 py-3" style={cardSurface} aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 py-2">
            <Skeleton className="h-10 w-10 flex-shrink-0 rounded-full" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="mt-1.5 h-3 w-48" />
            </div>
            <Skeleton className="h-6 w-8" />
          </div>
        ))}
      </div>
    </div>
  );
}

/* The Latest Moment is the Moments feed's own card — GalleryPostCard in
 * its native full-width form, with the post's real tags, comments, likes
 * and reactions sliced from the same store the feed reads. Home adds no
 * frame of its own around it (no tint, no extra shadow, no condensed
 * lookalike): what a teammate sees here is what the post looks like. */
function LatestMoment({ post }: { post: GalleryPost }) {
  const players = useCricketStore((s) => s.players);
  const galleryTags = useCricketStore((s) => s.galleryTags);
  const galleryLikes = useCricketStore((s) => s.galleryLikes);
  const galleryComments = useCricketStore((s) => s.galleryComments);
  const commentReactions = useCricketStore((s) => s.commentReactions);

  return (
    <GalleryPostCard
      post={post}
      tags={galleryTags.filter((t) => t.post_id === post.id)}
      comments={galleryComments.filter((c) => c.post_id === post.id)}
      likes={galleryLikes.filter((l) => l.post_id === post.id)}
      reactions={commentReactions}
      players={players}
      index={0}
    />
  );
}

/* ══ The snapshot ════════════════════════════════════════════════════ */

export default function HomeSnapshot({
  totalFees, totalSponsorship, totalSpent, poolBalance, carriedForward, onNavigateView,
}: {
  /** The dashboard's own pool computation (computeSeasonPool) — Home
   *  renders its figures through the Expenses page's PoolFundHero, it
   *  does not recompute them. */
  totalFees: number;
  totalSponsorship: number;
  totalSpent: number;
  poolBalance: number;
  carriedForward: number;
  /** The dashboard's view switch, for the pool hero's ledger cells
   *  (Fees / Sponsors navigate; Spent goes to the Expenses view). */
  onNavigateView?: (view: 'fees' | 'sponsors' | 'expenses') => void;
}) {
  const router = useRouter();
  const { user, isTeamAdmin } = useAuthStore();
  const seasonEditable = useSeasonEditable();
  // Write access, derived exactly as MatchSchedule derives it: team
  // admin AND a current season. Gates the Next match hero's ⋮ menu.
  const isAdmin = isTeamAdmin() && seasonEditable;
  const selectedSeasonId = useCricketStore((s) => s.selectedSeasonId);
  const players = useCricketStore((s) => s.players);
  const gallery = useCricketStore((s) => s.gallery);

  const { matches, setMatches, ready: matchesReady, metaFor, performersByMatchId } = useHomeMatches();
  // The Next match hero's ⋮ menu — the SAME useMatchMenu machinery the
  // Matches page drives (same items, same actions), fed Home's own
  // matches list so an edit or delete here updates the snapshot in place.
  const matchMenu = useMatchMenu({ matches, setMatches });
  const { ready: leadersReady, groups, awardsByPlayer } = useHomeLeaders();

  const duties = useUmpiringStore((s) => s.duties);
  const loadDuties = useUmpiringStore((s) => s.loadDuties);
  // The duty ⋮ menu's actions — the same store actions UmpiringBoard
  // wires to the same items (lib/duty-menu holds the items and gates).
  const claimDuty = useUmpiringStore((s) => s.claimDuty);
  const releaseDuty = useUmpiringStore((s) => s.releaseDuty);
  const markMatchCompleted = useUmpiringStore((s) => s.markMatchCompleted);
  const deleteDuty = useUmpiringStore((s) => s.deleteDuty);
  const undoSwap = useUmpiringStore((s) => s.undoSwap);
  const [dutyMenuOpen, setDutyMenuOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<CricketUmpiringDuty | null>(null);
  useEffect(() => {
    if (selectedSeasonId) loadDuties(selectedSeasonId).catch(() => {});
  }, [selectedSeasonId, loadDuties]);

  // Same local-date partition key MatchSchedule builds.
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const active = matches.filter((m) => !m.deleted_at);
  const { upcoming, completed } = partitionScheduleMatches(active, today);
  const nextMatch = upcoming[0];
  const lastMatch = completed[0];
  const record = seasonRecordFromCompleted(completed);
  const lastMeta = lastMatch ? metaFor(lastMatch) : undefined;
  const lastPerformers = lastMatch
    ? (lastMeta ? performersByMatchId.get(lastMeta.match_row_id) : undefined) ?? lastMatch.performers
    : undefined;

  const todayDuty = todayPT();
  // One duty on Home — the next one. The block is a snapshot card, not a
  // list; the full board is one tap away.
  const nextDuty = duties
    .filter((d) => d.season_id === selectedSeasonId && isLiveDuty(d) && d.match_date >= todayDuty)
    .sort((a, b) => a.match_date.localeCompare(b.match_date) || (a.match_time ?? '').localeCompare(b.match_time ?? ''))[0];

  const myPlayerId = myCricketPlayer(players, user)?.id ?? null;

  // Active players' full names — the duty reminder's scope for
  // spotting shared first names, exactly as UmpiringBoard derives it.
  const rosterNames = players.filter((p) => p.is_active).map((p) => p.name);
  // UmpiringBoard's copy helper, verbatim — the reminder's "Copy"
  // pairing, with the same success/failure toasts.
  const copyDutyText = (text: string, ok: string) => {
    navigator.clipboard?.writeText(text)
      .then(() => toast.success(ok))
      .catch(() => toast.error('Could not copy'));
  };

  // The recap line under the Last match card — scorecard facts only
  // (lib/match-recap); null when there is no clean sentence to make.
  const lastRecap = lastMatch ? buildMatchRecap(lastMatch, lastPerformers) : null;

  // Money, derived exactly as ExpenseList derives the hero's inputs
  // from the same pool figures: shortfall flag, per-player cover, and
  // everything the pool has ever held (the hero's render gate there).
  const activePlayerCount = players.filter((p) => p.is_active && !p.is_guest).length;
  const isLow = poolBalance < 0;
  const perPerson = activePlayerCount > 0 ? Math.ceil(Math.abs(poolBalance) / activePlayerCount) : 0;
  const totalCollected = carriedForward + totalFees + totalSponsorship;

  const latestPost = useMemo(() => {
    const posts = gallery
      .filter((p) => !p.deleted_at)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return posts[0] ?? null;
  }, [gallery]);

  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const noopMenu = () => {};

  return (
    <div>
      {/* Season record & form — the shared component, under the
          greeting. Renders nothing until the season has a completed
          match. The -mx-1 wrapper is Home's alone, and it exists to
          ALIGN, not inset: the greeting in page.tsx and this block are
          both children of the same padded page root, so the greeting's
          text starts at the root's content edge with no extra inset,
          while the component's rows carry their own px-1 — bare, the
          record text would sit 4px right of the greeting (and of the
          SectionHead titles, which add only px-0.5). The negative
          margin cancels exactly that px-1, so the record text shares
          the greeting's left edge. Matches and Stats render the
          component bare, as before, and are untouched. */}
      <div className="-mx-1">
        {matchesReady
          ? <SeasonRecord {...record} showForm animateNumbers />
          : (
            <div className="space-y-2 px-1 pt-1" aria-hidden="true">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-4 w-40" />
            </div>
          )}
      </div>

      {!matchesReady ? (
        <div className="mt-6">
          <MatchesSkeleton />
        </div>
      ) : (
        <>
          {nextMatch && (
            <section aria-label="Next match">
              <SectionHead title="Next match" href="/cricket/schedule" linkLabel="Matches" />
              <NextMatchHero
                match={nextMatch}
                isAdmin={isAdmin}
                onMenuOpen={matchMenu.setOpenMenu}
                openMenuId={matchMenu.openMenu}
                menuBtnRef={matchMenu.menuBtnRef}
                animateCountdownOnView
              />
            </section>
          )}

          {lastMatch && (
            <section aria-label="Last match">
              <SectionHead title="Last match" href="/cricket/schedule?tab=completed" linkLabel="See all" />
              <CompletedMatchCard
                match={lastMatch}
                isAdmin={false}
                onMenuOpen={noopMenu}
                openMenuId={null}
                menuBtnRef={menuBtnRef}
                scorecardUrl={lastMeta?.scorecard_url ?? undefined}
                tossWinner={lastMeta?.toss_winner}
                tossDecision={lastMeta?.toss_decision}
                playerOfMatch={lastMeta?.player_of_match}
                performers={lastPerformers}
              />
              {lastRecap && (
                <p className="mt-2.5 px-1 text-sm leading-snug text-[var(--muted)]">{lastRecap}</p>
              )}
            </section>
          )}
        </>
      )}

      {nextDuty && (
        <section aria-label="Umpiring">
          <SectionHead title="Umpiring" href="/cricket/umpiring" linkLabel="See all" />
          {(() => {
            const d = nextDuty;
            const assignee = d.assigned_player_id
              ? players.find((p) => p.id === d.assigned_player_id)
              : undefined;
            // The board's own gates (lib/duty-menu): claim needs a
            // signed-in player on an editable season; admin mirrors
            // the hero menu's isAdmin, which already includes it.
            // The match-level facts (the day's reminder, the match's
            // claimed duties) come from the same helper the board's
            // matchMenu derives them with — lib/duty-menu again.
            const mc = dutyMatchContext(d, duties, {
              today: todayDuty,
              teamName: getTeamName(),
              roster: rosterNames,
            });
            const dutyItems: CardMenuItem[] = buildDutyMenuItems(
              d,
              {
                canClaim: myPlayerId !== null && seasonEditable,
                isMine: d.assigned_player_id !== null && d.assigned_player_id === myPlayerId,
                seasonEditable,
                isAdmin,
              },
              {
                onOpen: () => router.push('/cricket/umpiring'),
                onClaim: () => void claimDuty(d.id),
                onRelease: () => void releaseDuty(d.id),
                onRemind: () => { if (mc.remindText) window.open(whatsappShareUrl(mc.remindText), '_blank', 'noopener'); },
                onCopyReminder: () => { if (mc.remindText) copyDutyText(mc.remindText, 'Reminder copied'); },
                onMarkDone: () => void markMatchCompleted(mc.claimedIds, user?.email ?? 'admin'),
                onAssign: () => setAssignTarget(d),
                onUndoSwap: () => void undoSwap(d.id),
                onRemove: () => void deleteDuty(d.id, user?.email ?? 'admin'),
              },
              { remindLabel: mc.remindLabel, claimedInMatch: mc.claimedInMatch },
            );
            return (
              <>
                {/* Dressed as the action item it is: a tinted surface
                    and a cricket accent bar set it apart from the plain
                    stat cards around it, and the "Duty" chip names what
                    the block is asking of the team. The layout inside
                    stays stacked — date/time, the full fixture (wraps
                    rather than truncating mid-word), venue, then the
                    assignee on its own separated row. */}
                <div
                  className="relative overflow-hidden rounded-2xl"
                  style={{
                    background: 'color-mix(in srgb, var(--cricket) 6%, var(--card))',
                    // The accent is an inset shadow, not an overlaid
                    // stripe: it paints inside the border box and
                    // follows the rounded corners, so it can never sit
                    // on the card's outer edge or clip a corner.
                    boxShadow: 'inset 4px 0 0 0 var(--cricket), var(--card-shadow)',
                  }}
                >
                  <Link
                    href="/cricket/umpiring"
                    className="block px-4 py-3.5 transition-colors active:bg-[var(--hover-bg)]"
                  >
                    <span
                      className="mb-1.5 mr-11 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.06em]"
                      style={{
                        background: 'color-mix(in srgb, var(--cricket) 13%, transparent)',
                        color: 'var(--cricket)',
                      }}
                    >
                      <UmpireIcon size={11} />
                      Duty
                    </span>
                    <p className="text-[15px] font-bold tabular-nums text-[var(--text)]">
                      {fmtDay(d.match_date)}
                      {d.match_time ? ` · ${fmtTime(d.match_time)}` : ''}
                    </p>
                    <p className="mt-0.5 text-sm font-medium leading-snug text-[var(--text)]">
                      {d.team_a} vs {d.team_b}
                    </p>
                    {d.venue && (
                      <p className="mt-0.5 text-[13px] text-[var(--muted)]">{d.venue}</p>
                    )}
                    <div
                      className="mt-3 flex items-center gap-2 pt-3"
                      style={{ borderTop: '1px solid var(--border)' }}
                    >
                      {d.assigned_player_name ? (
                        <>
                          <PlayerAvatar name={d.assigned_player_name} photoUrl={assignee?.photo_url} size={32} />
                          <span className="text-sm font-semibold text-[var(--text)]">
                            {d.assigned_player_name}
                          </span>
                        </>
                      ) : (
                        <>
                          <span
                            className="flex h-8 w-8 items-center justify-center rounded-full"
                            style={{ background: 'color-mix(in srgb, var(--orange) 14%, transparent)', color: 'var(--orange-text)' }}
                            aria-hidden
                          >
                            <UmpireIcon size={15} />
                          </span>
                          <span className="text-sm font-semibold" style={{ color: 'var(--orange-text)' }}>
                            Needs an umpire
                          </span>
                        </>
                      )}
                    </div>
                  </Link>
                  <button
                    type="button"
                    aria-label="Duty actions"
                    onClick={() => setDutyMenuOpen(true)}
                    className="absolute right-1.5 top-1.5 z-20 flex h-11 w-11 items-center justify-center rounded-lg text-[var(--muted)] transition-colors active:bg-[var(--hover-bg)]"
                  >
                    <EllipsisVertical size={16} />
                  </button>
                </div>

                {/* The duty ⋮ sheet — the match menu's ActionSheet
                    pattern, the board's items (lib/duty-menu). */}
                <ActionSheet
                  open={dutyMenuOpen}
                  onOpenChange={(o) => { if (!o) setDutyMenuOpen(false); }}
                  title="Duty actions"
                  heading={`${d.team_a.replace(/^MTCA\s+/i, '')} vs ${d.team_b.replace(/^MTCA\s+/i, '')}`}
                  detail={[fmtDay(d.match_date), d.match_time ? fmtTime(d.match_time) : null, d.venue]
                    .filter(Boolean)
                    .join(' · ')}
                  leading={d.assigned_player_name ? (
                    <PlayerAvatar name={d.assigned_player_name} photoUrl={assignee?.photo_url} size={40} />
                  ) : undefined}
                  items={dutyItems}
                />

                {/* The board's own assign sheet, admin-gated exactly
                    as UmpiringBoard renders it. (No swap sheet here —
                    swapping lives on the board, via Open in Umpiring.) */}
                {isAdmin && (
                  <DutyAssignSheet
                    duty={assignTarget}
                    players={players}
                    adminName={user?.email ?? 'admin'}
                    onClose={() => setAssignTarget(null)}
                  />
                )}
              </>
            );
          })()}
        </section>
      )}

      {!leadersReady ? (
        <LeadersSkeleton />
      ) : groups.length > 0 && (
        <section aria-label="Top performers of the season">
          <SectionHead title="Top performers" href="/cricket/league-stats" linkLabel="See all" />
          <div className="rounded-2xl px-4 py-3" style={cardSurface}>
            {groups.map((g, gi) => (
              <div
                key={g.key}
                className={gi > 0 ? 'mt-4 pt-4' : undefined}
                style={gi > 0 ? { borderTop: '1px solid var(--border)' } : undefined}
              >
                <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--dim)]">
                  {g.label}
                </p>
                <LeaderboardList
                  entries={g.entries}
                  unit={g.unit}
                  awardsByPlayer={awardsByPlayer}
                  myPlayerId={myPlayerId}
                  onPlayerTap={() => router.push('/cricket/league-stats')}
                  emphasizeLeader
                  animateValues
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {totalCollected > 0 && (
        <section aria-label="Money">
          <SectionHead title="Money" href="/cricket?view=expenses" linkLabel="Finances" />
          {/* The Expenses page's own hero, not a snapshot summary:
              PoolFundHero (the pool position, gated on the pool having
              held anything, exactly as ExpenseList gates it). Parity is
              the point — the figures and their presentation cannot drift
              from Finances. The CategoryDonut is not rendered here —
              the owner asked for the hero alone on Home. */}
          <PoolFundHero
            totalFees={totalFees}
            totalSponsorship={totalSponsorship}
            totalSpent={totalSpent}
            poolBalance={poolBalance}
            isLow={isLow}
            perPerson={perPerson}
            hasPlayers={activePlayerCount > 0}
            carriedForward={carriedForward}
            onNavigate={(view) => onNavigateView?.(view)}
            // The hero's list-jump callback: on Expenses it scrolls
            // to the list; from Home it opens the Expenses view,
            // which is where the list (and the carried entry) live.
            onJumpToList={() => onNavigateView?.('expenses')}
            onExpensesView={false}
            animateOnView
          />
        </section>
      )}

      {latestPost && (
        <section aria-label="Latest moment">
          <SectionHead title="Moments" href="/cricket/moments" linkLabel="See all" />
          <LatestMoment post={latestPost} />
        </section>
      )}

      {/* The Next match hero's ⋮ sheet, forms and delete dialogs */}
      {matchMenu.overlays}
    </div>
  );
}
