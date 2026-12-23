'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, Heart, MessageCircle } from 'lucide-react';
import { Text, Skeleton } from '@/components/ui';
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
  type Match,
  type CricclubsMeta,
} from './MatchSchedule';
import { computeMatchPerformers, type MatchPerformer } from '../lib/match-performers';
import { formatCurrency } from '../lib/utils';
import { myCricketPlayer } from '../lib/my-player';
import { isVideoUrl, videoPosterSrc, videoPosterUrl } from '../lib/media';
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
import type { GalleryPost } from '@/types/cricket';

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
 * dashboard's own pool/fees computation for Money (passed in as props).
 * Nothing here re-derives a number its own way.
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

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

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
  const [cricclubsLookup, setCricclubsLookup] = useState<Map<string, CricclubsMeta>>(new Map());
  const [performersByMatchId, setPerformersByMatchId] = useState<Map<string, MatchPerformer[]>>(new Map());

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    (async () => {
      if (!isCloudMode()) {
        try {
          const raw = localStorage.getItem('cricket_schedule_matches');
          if (!cancelled) setMatches(raw ? (JSON.parse(raw) as Match[]) : []);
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
      if (!error && data) setMatches(data as Match[]);
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [selectedSeasonId]);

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

  return { matches, ready, metaFor, performersByMatchId };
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
    ].filter((g) => g.entries.length > 0);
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

function LatestMomentCard({ post }: { post: GalleryPost }) {
  const { user } = useAuthStore();
  const players = useCricketStore((s) => s.players);
  const galleryLikes = useCricketStore((s) => s.galleryLikes);
  const galleryComments = useCricketStore((s) => s.galleryComments);

  const photos = post.photo_urls && post.photo_urls.length > 0
    ? post.photo_urls
    : post.photo_url ? [post.photo_url] : [];
  const media = photos[0];
  const authorPlayer = players.find((p) => p.email && p.name === post.posted_by);
  const likes = galleryLikes.filter((l) => l.post_id === post.id);
  const comments = galleryComments.filter((c) => c.post_id === post.id);
  const likedByMe = user ? likes.some((l) => l.user_id === user.id) : false;
  const firstLiker = likes[0];
  const firstLikerName = firstLiker
    ? (user && firstLiker.user_id === user.id ? 'You' : firstLiker.liked_by ?? 'Someone')
    : null;

  return (
    <Link
      href="/cricket/moments"
      className="block overflow-hidden"
      style={{
        background: 'var(--card)',
        borderRadius: 20,
        boxShadow: '0 1px 2px rgba(0,0,0,0.06), 0 4px 8px rgba(0,0,0,0.04), 0 16px 32px rgba(0,0,0,0.06)',
      }}
      aria-label={`Latest moment by ${post.posted_by ?? 'a teammate'} — open Moments`}
    >
      {/* Author header — the feed card's, minus its menus. */}
      <div className="flex items-center gap-3 px-4 py-3.5">
        <PlayerAvatar name={post.posted_by ?? 'U'} photoUrl={authorPlayer?.photo_url} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-[var(--text)]">{post.posted_by}</p>
          <p className="text-[12px] uppercase tracking-wider" style={{ color: 'var(--dim)' }}>
            {timeAgo(post.created_at)}
          </p>
        </div>
      </div>

      {media && (
        <div className="relative w-full" style={{ aspectRatio: '4/5', maxHeight: '70vh' }}>
          {isVideoUrl(media) ? (
            videoPosterUrl(media) ? (
              <img src={videoPosterUrl(media)!} alt="" className="h-full w-full object-cover" />
            ) : (
              <video
                src={videoPosterSrc(media)}
                preload="metadata"
                playsInline
                muted
                className="h-full w-full object-cover"
              />
            )
          ) : (
            <img src={media} alt="" className="h-full w-full object-cover" />
          )}
        </div>
      )}

      <div className="flex items-center gap-5 px-4 pt-3">
        <span className="flex items-center gap-1.5">
          <Heart
            size={24}
            aria-hidden
            style={likedByMe
              ? { color: 'var(--red)', fill: 'var(--red)' }
              : { color: 'var(--text)' }}
          />
          {likes.length > 0 && (
            <span className="text-sm font-semibold tabular-nums text-[var(--text)]">{likes.length}</span>
          )}
        </span>
        <span className="flex items-center gap-1.5">
          <MessageCircle size={24} aria-hidden style={{ color: 'var(--text)' }} />
          {comments.length > 0 && (
            <span className="text-sm font-semibold tabular-nums text-[var(--text)]">{comments.length}</span>
          )}
        </span>
      </div>

      {firstLikerName && (
        <p className="mt-2 px-4 text-sm text-[var(--text)]">
          Liked by <span className="font-semibold">{firstLikerName}</span>
          {likes.length > 1 && (
            <> and <span className="font-semibold">{likes.length - 1} other{likes.length > 2 ? 's' : ''}</span></>
          )}
        </p>
      )}

      {post.caption && (
        <p className="mb-4 mt-1.5 line-clamp-3 px-4 text-[15px] leading-snug text-[var(--text)]">
          <span className="font-semibold">{post.posted_by}</span>{' '}
          {post.caption}
        </p>
      )}
      {!post.caption && <div className="pb-4" />}
    </Link>
  );
}

/* ══ The snapshot ════════════════════════════════════════════════════ */

export default function HomeSnapshot({
  poolBalance, totalSpent, feesPaid, feesTotal,
}: {
  /** The dashboard's own pool computation (computeSeasonPool) — Home
   *  renders its figures, it does not recompute them. */
  poolBalance: number;
  totalSpent: number;
  feesPaid: number;
  feesTotal: number;
}) {
  const router = useRouter();
  const { user } = useAuthStore();
  const selectedSeasonId = useCricketStore((s) => s.selectedSeasonId);
  const players = useCricketStore((s) => s.players);
  const gallery = useCricketStore((s) => s.gallery);

  const { matches, ready: matchesReady, metaFor, performersByMatchId } = useHomeMatches();
  const { ready: leadersReady, groups, awardsByPlayer } = useHomeLeaders();

  const duties = useUmpiringStore((s) => s.duties);
  const loadDuties = useUmpiringStore((s) => s.loadDuties);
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
  const upcomingDuties = duties
    .filter((d) => d.season_id === selectedSeasonId && isLiveDuty(d) && d.match_date >= todayDuty)
    .sort((a, b) => a.match_date.localeCompare(b.match_date) || (a.match_time ?? '').localeCompare(b.match_time ?? ''))
    .slice(0, 2);

  const myPlayerId = myCricketPlayer(players, user)?.id ?? null;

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
      {/* Season record & form — the shared component, bare under the
          greeting exactly as the mockup has it. Renders nothing until
          the season has a completed match. */}
      {matchesReady
        ? <SeasonRecord {...record} showForm />
        : (
          <div className="space-y-2 px-0.5 pt-1" aria-hidden="true">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-4 w-40" />
          </div>
        )}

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
                isAdmin={false}
                onMenuOpen={noopMenu}
                openMenuId={null}
                menuBtnRef={menuBtnRef}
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
            </section>
          )}
        </>
      )}

      {upcomingDuties.length > 0 && (
        <section aria-label="Umpiring">
          <SectionHead title="Umpiring" href="/cricket/umpiring" linkLabel="See all" />
          <div className="space-y-2">
            {upcomingDuties.map((d) => {
              const assignee = d.assigned_player_id
                ? players.find((p) => p.id === d.assigned_player_id)
                : undefined;
              return (
                <Link
                  key={d.id}
                  href="/cricket/umpiring"
                  className="block rounded-2xl p-4 transition-colors active:bg-[var(--hover-bg)]"
                  style={cardSurface}
                >
                  <p className="text-[15px] font-semibold tabular-nums text-[var(--text)]">
                    {fmtDay(d.match_date)}
                    {d.match_time ? ` · ${fmtTime(d.match_time)}` : ''}
                  </p>
                  <p className="mt-0.5 text-sm font-medium leading-snug text-[var(--text)]">
                    {d.team_a} vs {d.team_b}
                  </p>
                  {d.venue && (
                    <p className="mt-0.5 text-[13px] text-[var(--muted)]">{d.venue}</p>
                  )}
                  <div className="mt-3 flex items-center gap-2.5">
                    {d.assigned_player_name ? (
                      <>
                        <PlayerAvatar name={d.assigned_player_name} photoUrl={assignee?.photo_url} size={24} />
                        <span className="text-sm font-semibold text-[var(--text)]">{d.assigned_player_name}</span>
                        <span className="text-xs text-[var(--muted)]">· Assigned</span>
                      </>
                    ) : (
                      <>
                        <span
                          className="flex h-6 w-6 items-center justify-center rounded-full"
                          style={{ background: 'color-mix(in srgb, var(--orange) 14%, transparent)', color: 'var(--orange-text)' }}
                          aria-hidden
                        >
                          <UmpireIcon size={13} />
                        </span>
                        <span className="text-sm font-semibold" style={{ color: 'var(--orange-text)' }}>
                          Needs an umpire
                        </span>
                      </>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {!leadersReady ? (
        <LeadersSkeleton />
      ) : groups.length > 0 && (
        <section aria-label="Top performers of the season">
          <SectionHead title="Top performers" href="/cricket/league-stats" linkLabel="See all" />
          <div className="rounded-2xl px-4 py-3" style={cardSurface}>
            {groups.map((g, gi) => (
              <div key={g.key}>
                <p
                  className={`mb-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--dim)] ${gi > 0 ? 'mt-3.5' : ''}`}
                >
                  {g.label}
                </p>
                <LeaderboardList
                  entries={g.entries}
                  unit={g.unit}
                  awardsByPlayer={awardsByPlayer}
                  myPlayerId={myPlayerId}
                  onPlayerTap={() => router.push('/cricket/league-stats')}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      <section aria-label="Money">
        <SectionHead title="Money" href="/cricket?view=expenses" linkLabel="Finances" />
        <div className="rounded-2xl p-4" style={cardSurface}>
          <div className="grid grid-cols-3 gap-2">
            <div className="min-w-0">
              <p
                className="truncate text-[19px] font-bold tabular-nums tracking-tight"
                style={{ color: poolBalance < 0 ? 'var(--red)' : 'var(--text)' }}
              >
                {poolBalance < 0 ? '-' : ''}{formatCurrency(poolBalance)}
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">Pool balance</p>
            </div>
            <div className="min-w-0">
              <p className="truncate text-[19px] font-bold tabular-nums tracking-tight text-[var(--text)]">
                {feesPaid} of {feesTotal}
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">Fees paid</p>
            </div>
            <div className="min-w-0">
              <p className="truncate text-[19px] font-bold tabular-nums tracking-tight text-[var(--text)]">
                {formatCurrency(totalSpent)}
              </p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">Total spent</p>
            </div>
          </div>
        </div>
      </section>

      {latestPost && (
        <section aria-label="Latest moment">
          <SectionHead title="Moments" href="/cricket/moments" linkLabel="See all" />
          <LatestMomentCard post={latestPost} />
        </section>
      )}
    </div>
  );
}
