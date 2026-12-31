'use client';

import type { JSX, ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { X, TrendingUp, Award, Calendar, History, Trophy, Percent } from 'lucide-react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import type { PlayerHistory } from '../lib/seasonAggregates';
import { Drawer, DrawerHandle, DrawerTitle, DrawerHeader, DrawerBody, DrawerClose, Text, RollingNumber, Skeleton } from '@/components/ui';
import PlayerAvatar from './PlayerAvatar';
import Sparkline from './Sparkline';

// keep in sync with LeagueStatsView.tsx
type BattingMatchRow = {
  match_row_id: string; player_id: string | null; batting_team: string; innings_number: number;
  batting_position: number | null; runs: number; balls: number; fours: number; sixes: number;
  strike_rate: number | null; dismissal: string | null; not_out: boolean; did_not_bat: boolean;
};
// keep in sync with LeagueStatsView.tsx
type BowlingMatchRow = {
  match_row_id: string; player_id: string | null; bowling_team: string; overs: number;
  maidens: number; runs: number; wickets: number; economy: number | null;
};
// keep in sync with LeagueStatsView.tsx
type MatchLookup = Map<string, { opponent: string; date: string | null }>;

type Context = 'batting' | 'bowling' | 'allround' | 'catches';

export type PlayerDetailSheetProps = {
  open: boolean;
  onClose: () => void;
  context: Context;
  player: {
    player_id: string; name: string; photo_url?: string | null;
    summary?: {
      runs?: number; average?: number | null; strike_rate?: number | null;
      wickets?: number; economy?: number | null; best_wickets?: number; catches?: number;
      runouts?: number;
      /**
       * Innings, kept as TWO fields on purpose.
       *
       * There used to be a single `innings` populated as
       * `bat?.innings ?? bowl?.innings`, so batting innings won whenever the
       * player had batted at all — and the BOWLING tab then showed his
       * batting innings. A bowler with seven spells and one knock read as
       * "1 Inns" next to his wicket tally, which is how a real mismatch went
       * unnoticed: the number was wrong but plausible.
       *
       * They are genuinely different counts, not one value viewed two ways —
       * batting innings excludes `did_not_bat`, bowling innings is every
       * spell bowled. Never collapse them back with `??`.
       */
      batting_innings?: number;
      bowling_innings?: number;
      /** Appearances — distinct scorecards, batting OR bowling. Used by the
       *  Fielding tile, where batting innings would be the wrong denominator
       *  for a catch count and would disagree with the leaderboard's "Mat". */
      matches?: number;
    };
  };
  battingInnings: BattingMatchRow[];
  bowlingInnings: BowlingMatchRow[];
  catchesByMatch?: Map<string, number>;
  runoutsByMatch?: Map<string, number>;
  matchLookup: MatchLookup;
  /**
   * The player's record season by season, plus career totals.
   *
   * Everything else in this sheet is scoped to the SELECTED season, which is
   * correct but leaves a player's career total and personal best invisible —
   * and a personal best is the one figure that should never decay. This is the
   * only cross-season data here, and it is bounded by season count rather than
   * innings count: three rows after three years, where a career-long match list
   * would be thirty-nine.
   */
  history?: PlayerHistory;
  /**
   * The unscoped rows `history` is computed from are still loading (League
   * Stats fetches them as a background tier, after first paint). While
   * true, the Season-by-season section renders a skeleton instead of
   * nothing: computed from rows that have not landed, `history` has at
   * most one season in it, so the section would be absent — and an absent
   * section reads as "this player has only ever played one season", a
   * confident wrong answer where a visible wait belongs. Distinct from
   * `history` itself for exactly that reason: not-yet-known must not
   * render as known-empty.
   */
  historyLoading?: boolean;
  /** Label of the season currently in force, shown above the stat tiles so a
   *  reader is never in doubt which period the big numbers describe. */
  scopeLabel?: string | null;
  /**
   * Matches this player was named Player of the Match, in the same scope as
   * the amber count on the leaderboard. Newest first. Empty hides the section.
   */
  awards?: { id: string; date: string | null; opponent: string }[];
  /**
   * The player's Chances line for the selected season (played ÷ available,
   * from the same computation the Chances page runs) with the squad average
   * alongside. Undefined while the inputs load or when no season is
   * selected — the card hides rather than showing a placeholder number.
   */
  chances?: {
    pct: number | null;
    played: number;
    available: number;
    squadAvgPct: number | null;
  };
};

// Ink for every discipline: the sheet follows the page's neutral rule, where
// colour is reserved for actions and for win/loss.
const ACCENT: Record<Context, string> = {
  batting: 'var(--text)', bowling: 'var(--text)',
  allround: 'var(--text)', catches: 'var(--text)',
};
const LABEL: Record<Context, string> = {
  batting: 'Batting', bowling: 'Bowling', allround: 'All-round', catches: 'Fielding',
};

const formatMatchDate = (iso: string | null): string => {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
const shortenOpponent = (s: string): string => s.replace(/^MTCA\s+/i, '');
const formatFigures = (o: number, m: number, r: number, w: number): string =>
  `${o.toFixed(1)}-${m}-${r}-${w}`;
const fmtNum = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || Number.isNaN(v) ? '—' : v.toFixed(digits);

type Entry = { match_row_id: string; date: string | null; opponent: string; bat?: BattingMatchRow; bowl?: BowlingMatchRow; catches?: number; runouts?: number };

export default function PlayerDetailSheet(props: PlayerDetailSheetProps): JSX.Element | null {
  const {
    open, onClose, context, player, battingInnings, bowlingInnings,
    catchesByMatch, runoutsByMatch, matchLookup, history, historyLoading, scopeLabel, awards = [], chances,
  } = props;
  const accent = ACCENT[context];

  const timeline = useMemo<Entry[]>(() => {
    const map = new Map<string, Entry>();
    const ensure = (id: string) => {
      let e = map.get(id);
      if (!e) { const m = matchLookup.get(id); e = { match_row_id: id, date: m?.date ?? null, opponent: m?.opponent ?? '' }; map.set(id, e); }
      return e;
    };
    battingInnings.forEach((b) => { ensure(b.match_row_id).bat = b; });
    bowlingInnings.forEach((b) => { ensure(b.match_row_id).bowl = b; });
    catchesByMatch?.forEach((n, id) => { if (n > 0) ensure(id).catches = n; });
    runoutsByMatch?.forEach((n, id) => { if (n > 0) ensure(id).runouts = n; });
    return Array.from(map.values()).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  }, [battingInnings, bowlingInnings, catchesByMatch, runoutsByMatch, matchLookup]);

  const byDateAsc = <T extends { match_row_id: string }>(arr: T[]) =>
    [...arr].sort((a, b) => (matchLookup.get(a.match_row_id)?.date ?? '').localeCompare(matchLookup.get(b.match_row_id)?.date ?? ''));
  const runsSeries = byDateAsc(battingInnings).filter((b) => !b.did_not_bat).slice(-8).map((b) => b.runs);
  const wktSeries = byDateAsc(bowlingInnings).slice(-8).map((b) => b.wickets);
  const econSeries = byDateAsc(bowlingInnings).slice(-8).map((b) => b.economy ?? 0);
  const catchSeries = timeline.slice().reverse().slice(-8).map((t) => t.catches ?? 0);

  /**
   * Achievements, capped at the best three of each kind.
   *
   * These used to render one pill per fifty and per five-for, for every one
   * ever — a wall that grew without limit. Season scoping bounds it to a
   * season's worth now, but "your three best knocks" is a better answer than
   * "all of them" regardless, and sorting means the cap never hides the best.
   */
  const fifties = [...battingInnings].filter((b) => b.runs >= 50)
    .sort((a, b) => b.runs - a.runs).slice(0, 3);
  const fivers = [...bowlingInnings].filter((b) => b.wickets >= 5)
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 3);
  const bestBowling = bowlingInnings.reduce<{ w: number; r: number } | null>((acc, b) =>
    !acc || b.wickets > acc.w || (b.wickets === acc.w && b.runs < acc.r) ? { w: b.wickets, r: b.runs } : acc, null);
  const bestCatchHaul = catchesByMatch ? Math.max(0, ...Array.from(catchesByMatch.values())) : 0;
  const hasAchievements = fifties.length > 0 || fivers.length > 0 || (bestBowling && bestBowling.w > 0) || bestCatchHaul >= 2;

  /** Career bests, which do not belong to any one season — a personal best
   *  never decays, so it is shown even while the page is season-scoped. */
  const careerBest = useMemo(() => {
    const cb = history?.careerBatting;
    const cw = history?.careerBowling;
    const out: { label: string; value: string }[] = [];
    if (cb && cb.highest_score > 0) out.push({ label: 'Highest score', value: String(cb.highest_score) });
    if (cw && cw.best_wickets > 0) out.push({ label: 'Best wickets', value: `${cw.best_wickets}w` });
    if (cb && cb.runs > 0) out.push({ label: 'Career runs', value: String(cb.runs) });
    if (cw && cw.wickets > 0) out.push({ label: 'Career wickets', value: String(cw.wickets) });
    return out;
  }, [history]);

  // More than one season on record is what makes the breakdown worth showing.
  // With a single season it would just restate the tiles above it.
  const showHistory = (history?.seasons.length ?? 0) > 1;

  if (!open) return null;

  return (
    <Drawer open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DrawerHandle />
      <DrawerTitle>{player.name}</DrawerTitle>

      <DrawerHeader className="sticky top-0 z-10 relative overflow-hidden">
        <div className="relative flex items-center gap-3">
          <PlayerAvatar name={player.name} photoUrl={player.photo_url} size={64} />
          <div className="flex-1 min-w-0">
            <Text as="div" size="lg" weight="bold" truncate>{player.name}</Text>
            <span className="mt-1 inline-flex items-center rounded-full bg-[var(--fill)] px-2 py-0.5 text-[12px] font-medium text-[var(--muted)]">
              {LABEL[context]}
            </span>
          </div>
          <DrawerClose aria-label="Close" className="h-9 w-9 rounded-full flex items-center justify-center transition-colors"
            style={{ background: 'color-mix(in srgb, var(--border) 50%, transparent)' }}>
            <X className="h-4 w-4" />
          </DrawerClose>
        </div>
      </DrawerHeader>

      {/* fixedHeight: the season-history skeleton below is swapped for a
          table (or for nothing, for a single-season player) when the
          background innings tier lands — content changes height while the
          sheet is open, which is the DrawerBody growth trap. A fixed body
          height turns that swap into internal scrolling. */}
      <DrawerBody fixedHeight>
        {/* Sections cascade in with the card-rise animation when the sheet
            opens — gives the deep-layer screen a "presenting itself" feel
            instead of appearing as a static page. Each block waits ~80ms
            longer than the previous; reduced-motion respected via globals. */}
        <div className="animate-card-rise" style={{ animationDelay: '0ms' }}>
          {/* Which period the big numbers describe. Without this the tiles are
              ambiguous the moment more than one season exists. */}
          {scopeLabel && (
            <Text as="p" size="sm" color="muted" weight="medium" className="mb-1.5">
              {scopeLabel}
            </Text>
          )}
          <SummaryStrip context={context} summary={player.summary} accent={accent} />
        </div>

        {chances && (
          <div className="animate-card-rise" style={{ animationDelay: '40ms' }}>
            <Section icon={<Percent className="h-4 w-4" style={{ color: accent }} />} title="Chances this season">
              <div
                className="rounded-xl px-3 py-3"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
              >
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <span className="text-[26px] font-bold leading-none tabular-nums text-[var(--text)]">
                    {chances.pct === null ? '—' : `${chances.pct}%`}
                  </span>
                  <Text as="span" size="xs" color="muted" tabular>
                    {chances.pct === null
                      ? 'Not been available yet this season'
                      : `played ${chances.played} of ${chances.available} matches he was available for`}
                  </Text>
                </div>
                {chances.pct !== null && chances.squadAvgPct !== null && (
                  <>
                    {/* Player's bar against the squad average tick — the
                        same fairness bar language as the Chances page. */}
                    <div
                      className="relative mt-3 h-2 overflow-visible rounded-full"
                      style={{ background: 'var(--fill)' }}
                      role="img"
                      aria-label={`Played ${chances.pct}% of available matches; squad average ${chances.squadAvgPct}%`}
                    >
                      <span
                        className="block h-full rounded-full transition-[width] duration-[var(--duration-slower)] ease-out"
                        style={{ width: `${chances.pct}%`, background: 'var(--cricket)' }}
                      />
                      <span
                        aria-hidden
                        className="absolute top-[-3px] h-[14px] w-[2px] rounded bg-[var(--text)]"
                        style={{ left: `calc(${chances.squadAvgPct}% - 1px)` }}
                      />
                    </div>
                    <Text as="p" size="xs" color="muted" tabular className="mt-2">
                      Squad average {chances.squadAvgPct}%
                    </Text>
                  </>
                )}
              </div>
            </Section>
          </div>
        )}

        {awards.length > 0 && (
          <div className="animate-card-rise" style={{ animationDelay: '40ms' }}>
            <Section
              icon={<Trophy className="h-4 w-4" style={{ color: 'var(--orange)' }} />}
              title="Player of the Match"
            >
              <ul
                className="overflow-hidden rounded-xl"
                style={{ background: 'var(--card)', border: '1px solid var(--border)' }}
              >
                {awards.map((award, index) => (
                  <li
                    key={award.id}
                    className="flex items-baseline gap-2 px-3 py-2"
                    style={index > 0 ? { borderTop: '1px solid var(--border)' } : undefined}
                  >
                    <Text as="span" size="xs" color="muted" tabular className="w-14 flex-shrink-0">
                      {formatMatchDate(award.date)}
                    </Text>
                    <Text as="span" size="sm" weight="medium" className="min-w-0 truncate">
                      vs {shortenOpponent(award.opponent) || 'Unknown'}
                    </Text>
                  </li>
                ))}
              </ul>
            </Section>
          </div>
        )}

        <div className="animate-card-rise" style={{ animationDelay: '80ms' }}>
          <Section icon={<TrendingUp className="h-4 w-4" style={{ color: accent }} />} title="Recent Form">
            <Trends context={context} accent={accent} runs={runsSeries} wickets={wktSeries} economy={econSeries} catches={catchSeries} />
          </Section>
        </div>

        <div className="animate-card-rise" style={{ animationDelay: '160ms' }}>
          <Section icon={<Calendar className="h-4 w-4" style={{ color: accent }} />} title="Match Timeline">
            <Timeline context={context} entries={timeline} />
          </Section>
        </div>

        {hasAchievements && (
          <div className="animate-card-rise" style={{ animationDelay: '240ms' }}>
            <Section icon={<Award className="h-4 w-4" style={{ color: accent }} />} title="Achievements">
              <div className="flex flex-wrap gap-1.5">
                {fifties.map((b) => <Pill key={`50-${b.match_row_id}`}>{b.runs}{b.not_out ? '*' : ''}</Pill>)}
                {fivers.map((b) => <Pill key={`5w-${b.match_row_id}`}>{b.wickets}/{b.runs}</Pill>)}
                {bestBowling && bestBowling.w > 0 && <Pill>Best: {bestBowling.w}/{bestBowling.r}</Pill>}
                {bestCatchHaul >= 2 && <Pill>{bestCatchHaul} catches in 1 match</Pill>}
              </div>
            </Section>
          </div>
        )}

        {careerBest.length > 0 && (
          <div className="animate-card-rise" style={{ animationDelay: '300ms' }}>
            <Section icon={<Trophy className="h-4 w-4" style={{ color: 'var(--orange)' }} />} title="Career best">
              <div
                className="rounded-xl px-3 py-2.5 grid gap-x-4 gap-y-1.5"
                style={{
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  background: 'color-mix(in srgb, var(--orange) 8%, var(--card))',
                  border: '1px solid color-mix(in srgb, var(--orange) 22%, var(--border))',
                }}
              >
                {careerBest.map((c) => (
                  <div key={c.label} className="flex items-baseline justify-between gap-2">
                    <Text size="2xs" color="muted">{c.label}</Text>
                    <span className="text-[14px] font-extrabold tabular-nums">{c.value}</span>
                  </div>
                ))}
              </div>
            </Section>
          </div>
        )}

        {historyLoading ? (
          <div className="animate-card-rise" style={{ animationDelay: '360ms' }}>
            <Section icon={<History className="h-4 w-4" style={{ color: accent }} />} title="Season by season">
              {/* Skeleton, not absence — see the historyLoading prop. The
                  section must visibly wait for the background tier rather
                  than silently vanish until the unscoped rows land. Shaped
                  and sized like a typical two-season table (header + two
                  season rows + career row, same box and row padding as
                  SeasonHistoryTable) so when the real table replaces it
                  the sheet's scroll position barely moves. */}
              <div
                data-testid="season-history-loading"
                aria-busy="true"
                className="overflow-hidden rounded-xl"
                style={{ border: `1px solid color-mix(in srgb, ${accent} 14%, var(--border))` }}
              >
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="flex items-center gap-1.5 px-2.5 py-2"
                    style={{
                      ...(i > 0 ? { borderTop: '1px solid var(--border)' } : {}),
                      ...(i === 0
                        ? { background: `color-mix(in srgb, ${accent} 8%, var(--surface))` }
                        : {}),
                    }}
                  >
                    <Skeleton className="h-4 w-24 rounded-md" />
                    <Skeleton className="ml-auto h-4 w-7 rounded-md" />
                    <Skeleton className="h-4 w-7 rounded-md" />
                    <Skeleton className="h-4 w-7 rounded-md" />
                    <Skeleton className="h-4 w-7 rounded-md" />
                    <Skeleton className="h-4 w-7 rounded-md" />
                  </div>
                ))}
              </div>
            </Section>
          </div>
        ) : showHistory && history && (
          <div className="animate-card-rise" style={{ animationDelay: '360ms' }}>
            <Section icon={<History className="h-4 w-4" style={{ color: accent }} />} title="Season by season">
              <SeasonHistoryTable history={history} context={context} accent={accent} />
            </Section>
          </div>
        )}
      </DrawerBody>
    </Drawer>
  );
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }): JSX.Element {
  return (
    <section>
      <div className="flex items-center gap-2 mb-2">
        {icon}
        <Text as="span" size="sm" weight="semibold">{title}</Text>
      </div>
      {children}
    </section>
  );
}

function SummaryStrip({ context, summary, accent }:
  { context: Context; summary: PlayerDetailSheetProps['player']['summary']; accent: string }): JSX.Element {
  const s = summary ?? {};
  const stats: Array<{ label: string; value: string }> =
    context === 'batting' ? [
      { label: 'Runs', value: String(s.runs ?? 0) },
      { label: 'Avg', value: fmtNum(s.average ?? null, 2) },
      { label: 'SR', value: fmtNum(s.strike_rate ?? null, 1) },
      { label: 'Inns', value: String(s.batting_innings ?? 0) },
    ] : context === 'bowling' ? [
      { label: 'Wkts', value: String(s.wickets ?? 0) },
      { label: 'Econ', value: fmtNum(s.economy ?? null, 2) },
      { label: 'Best', value: s.best_wickets ? `${s.best_wickets}w` : '—' },
      // Spells bowled — NOT batting innings. See the note on the type.
      { label: 'Inns', value: String(s.bowling_innings ?? 0) },
    ] : context === 'allround' ? [
      { label: 'Runs', value: String(s.runs ?? 0) },
      { label: 'Wkts', value: String(s.wickets ?? 0) },
      { label: 'Catches', value: String(s.catches ?? 0) },
      // Appearances, not innings. This tile sits beside runs AND wickets AND
      // catches, and no single innings count is the denominator for all three
      // — the same argument already applied to the Fielding tile below.
      { label: 'Mat', value: s.matches === undefined ? '—' : String(s.matches) },
    ] : [
      { label: 'Catches', value: String(s.catches ?? 0) },
      { label: 'Run-outs', value: String(s.runouts ?? 0) },
      // "Mat", not "Inns": catches accrue per APPEARANCE, and this used to
      // show batting innings — a number that disagreed with the leaderboard's
      // Mat column for the same player. Falls back to '—' rather than 0 while
      // the appearance data is still loading.
      { label: 'Mat', value: s.matches === undefined ? '—' : String(s.matches) },
    ];

  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
      {stats.map((stat, idx) => (
        <div
          key={stat.label}
          className="rounded-xl px-2 py-2.5 text-center animate-chip-pop"
          style={{
            // Flat tile — calm surface, single hairline border.
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            animationDelay: `${idx * 50}ms`,
          }}
        >
          <div
            className="text-[22px] font-bold tabular-nums leading-tight"
            style={{ color: accent }}
          >
            {/* Headline tiles ROLL to their figures (RollingNumber — digits
                roll, suffixes like "w" and the "—" placeholder stay put).
                Only these four tiles; nothing else in the sheet counts. */}
            <RollingNumber value={stat.value} />
          </div>
          <div data-stat-label className="text-[12px] font-medium mt-1" style={{ color: 'var(--muted)' }}>{stat.label}</div>
        </div>
      ))}
    </div>
  );
}

function Trends({ context, accent, runs, wickets, economy, catches }:
  { context: Context; accent: string; runs: number[]; wickets: number[]; economy: number[]; catches: number[] }): JSX.Element {
  if (context === 'batting') return <TrendRow label="Runs / innings" latest={runs.at(-1)} data={runs} color={accent} />;
  if (context === 'bowling') return (
    <div className="space-y-2">
      <TrendRow label="Wickets / innings" latest={wickets.at(-1)} data={wickets} color={accent} />
      <TrendRow label="Economy / innings" latest={economy.at(-1)} data={economy} color={accent} digits={2} />
    </div>
  );
  if (context === 'catches') return <TrendRow label="Catches / match" latest={catches.at(-1)} data={catches} color={accent} />;
  return (
    <div className="grid grid-cols-3 gap-2">
      <TrendRow compact label="Runs" latest={runs.at(-1)} data={runs} color="var(--text)" />
      <TrendRow compact label="Wkts" latest={wickets.at(-1)} data={wickets} color="var(--text)" />
      <TrendRow compact label="Catches" latest={catches.at(-1)} data={catches} color="var(--text)" />
    </div>
  );
}

function TrendRow({ label, latest, data, color, compact, digits = 0 }:
  { label: string; latest: number | undefined; data: number[]; color: string; compact?: boolean; digits?: number }): JSX.Element {
  const latestStr = latest === undefined ? '—' : digits > 0 ? latest.toFixed(digits) : String(latest);
  return (
    <div
      className={compact ? 'rounded-xl p-2' : 'rounded-xl p-3 flex items-center justify-between gap-3'}
      style={{
        background: `linear-gradient(180deg, color-mix(in srgb, ${color} 8%, var(--card)) 0%, var(--card) 100%)`,
        border: `1px solid color-mix(in srgb, ${color} 16%, var(--border))`,
      }}
    >
      <div className={compact ? '' : 'flex-1 min-w-0'}>
        <div className="text-[12px] font-medium" style={{ color: 'var(--muted)' }}>{label}</div>
        <div className="text-sm font-extrabold tabular-nums mt-0.5" style={{ color }}>{latestStr}</div>
      </div>
      <div className={compact ? 'mt-1' : ''} style={{ color }}>
        <Sparkline data={data} color={color} width={compact ? 80 : 120} height={28} ariaLabel={`${label} trend`} />
      </div>
    </div>
  );
}

/** Rows shown before the "show all" link. Recent form is what people open a
 *  profile for; the rest is evidence on demand. */
const TIMELINE_PREVIEW = 8;

function Timeline({ context, entries }: { context: Context; entries: Entry[] }): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  // Rows glide when the list grows via "Show more" / the context filter
  // changes the set — same auto-animate the Moments feed uses.
  const [listParent] = useAutoAnimate();

  const filtered = useMemo(() => {
    const base = context === 'catches'
      ? entries.filter((e) => (e.catches ?? 0) > 0 || (e.runouts ?? 0) > 0)
      : entries;
    // The all-round row renders nothing when a player neither batted nor
    // bowled. Those entries used to reach the list and paint a bare divider
    // inside the `divide-y` container — a stray line with no row above it.
    // Filtered out here rather than returning a hidden element.
    return context === 'allround'
      ? base.filter((e) => (e.bat && !e.bat.did_not_bat) || e.bowl)
      : base;
  }, [context, entries]);

  if (filtered.length === 0) return <div className="text-sm py-3 text-center" style={{ color: 'var(--muted)' }}>No matches yet</div>;

  const accent = ACCENT[context];
  const shown = expanded ? filtered : filtered.slice(0, TIMELINE_PREVIEW);
  const hidden = filtered.length - shown.length;

  return (
    // Quiet tonal surface + hairline dividers — the old accent-tinted
    // gradient frame made completed match history read as a bordered table.
    <div
      ref={listParent}
      className="rounded-xl divide-y divide-[var(--border)]/50 overflow-hidden"
      style={{ background: 'var(--surface)' }}
    >
      {shown.map((e) => <TimelineRow key={e.match_row_id} entry={e} context={context} />)}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex min-h-11 w-full items-center justify-center text-[12px] font-bold transition-colors active:opacity-70"
          style={{ color: accent }}
        >
          Show {hidden} more {hidden === 1 ? 'match' : 'matches'}
        </button>
      )}
    </div>
  );
}

/**
 * One row per season, with a career totals row.
 *
 * The format cricket readers already know from cricinfo and CricClubs, which
 * is why it needs no explaining. Deliberately NOT expandable: the timeline
 * above already lists the selected season's innings, so an accordion here
 * would duplicate it — and expanding one inside a bottom sheet anchored to the
 * bottom of the screen makes the sheet's top edge jump.
 */
function SeasonHistoryTable({ history, context, accent }:
  { history: PlayerHistory; context: Context; accent: string }): JSX.Element {
  const bowlingView = context === 'bowling';

  const cols = bowlingView
    ? ['M', 'Ov', 'Wkts', 'Best', 'Econ']
    : ['M', 'I', 'Runs', 'HS', 'Avg'];

  const cells = (s: { matches: number; batting: typeof history.careerBatting; bowling: typeof history.careerBowling }) =>
    bowlingView
      ? [
        String(s.matches),
        s.bowling ? (s.bowling.balls / 6).toFixed(1) : '—',
        String(s.bowling?.wickets ?? 0),
        s.bowling?.best_wickets ? `${s.bowling.best_wickets}w` : '—',
        fmtNum(s.bowling?.economy ?? null, 2),
      ]
      : [
        String(s.matches),
        String(s.batting?.innings ?? 0),
        String(s.batting?.runs ?? 0),
        s.batting?.highest_score ? String(s.batting.highest_score) : '—',
        fmtNum(s.batting?.batting_average ?? null, 2),
      ];

  // Career "matches" is the sum of per-season appearances. Safe because a
  // cricclubs match belongs to exactly one league, so no season can double-count.
  const careerMatches = history.seasons.reduce((t, s) => t + s.matches, 0);
  const careerCells = cells({
    matches: careerMatches,
    batting: history.careerBatting,
    bowling: history.careerBowling,
  });

  const grid = 'grid items-center gap-1.5 px-2.5 py-2 text-[11.5px] tabular-nums';
  const template = { gridTemplateColumns: '1fr repeat(5, minmax(26px, auto))' };

  return (
    <div className="overflow-x-auto">
      <div
        className="min-w-[280px] rounded-xl overflow-hidden"
        style={{ border: `1px solid color-mix(in srgb, ${accent} 14%, var(--border))` }}
      >
        <div
          className={`${grid} text-[11px] font-semibold`}
          style={{ ...template, color: 'var(--muted)', background: `color-mix(in srgb, ${accent} 8%, var(--surface))` }}
        >
          <span>Season</span>
          {cols.map((c) => <span key={c} className="text-right">{c}</span>)}
        </div>

        {history.seasons.map((s) => (
          <div
            key={s.seasonId}
            className={grid}
            style={{ ...template, borderTop: '1px solid var(--border)', background: 'var(--card)' }}
          >
            <span className="truncate font-semibold">{s.label}</span>
            {cells(s).map((v, i) => <span key={i} className="text-right">{v}</span>)}
          </div>
        ))}

        <div
          className={`${grid} font-extrabold`}
          style={{ ...template, borderTop: `2px solid color-mix(in srgb, ${accent} 30%, var(--border))`, background: 'var(--surface)' }}
        >
          <span>Career</span>
          {careerCells.map((v, i) => <span key={i} className="text-right">{v}</span>)}
        </div>
      </div>
    </div>
  );
}

function TimelineRow({ entry, context }: { entry: Entry; context: Context }): JSX.Element {
  const dateStr = formatMatchDate(entry.date);
  const opp = shortenOpponent(entry.opponent || 'Unknown');
  const header = (
    <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--muted)' }}>
      {dateStr && <span className="font-semibold">{dateStr}</span>}
      {dateStr && <span>vs</span>}
      <span className="truncate">{opp}</span>
    </div>
  );

  if (context === 'batting') {
    const b = entry.bat;
    return (
      <div className="px-3 py-2">{header}
        <div className="text-sm mt-0.5">
          {!b || b.did_not_bat ? <span style={{ color: 'var(--muted)' }}>Did not bat</span> : (
            <>
              <span className="font-bold tabular-nums">{b.runs}{b.not_out ? '*' : ''}</span>
              <span style={{ color: 'var(--muted)' }}> ({b.balls})</span>
              {b.strike_rate !== null && <span style={{ color: 'var(--muted)' }}> · SR {b.strike_rate.toFixed(1)}</span>}
              {(b.fours > 0 || b.sixes > 0) && <span style={{ color: 'var(--muted)' }}> · {b.fours}×4 {b.sixes}×6</span>}
            </>
          )}
        </div>
      </div>
    );
  }
  if (context === 'bowling') {
    const b = entry.bowl;
    return (
      <div className="px-3 py-2">{header}
        <div className="text-sm mt-0.5">
          {!b ? <span style={{ color: 'var(--muted)' }}>Did not bowl</span> : (
            <>
              <span className="font-bold tabular-nums">{formatFigures(b.overs, b.maidens, b.runs, b.wickets)}</span>
              {b.economy !== null && <span style={{ color: 'var(--muted)' }}> · Econ {b.economy.toFixed(2)}</span>}
            </>
          )}
        </div>
      </div>
    );
  }
  if (context === 'catches') {
    const ct = entry.catches ?? 0;
    const ro = entry.runouts ?? 0;
    return (
      <div className="px-3 py-2">{header}
        <div className="text-sm mt-0.5 font-bold tabular-nums flex items-center gap-3">
          {ct > 0 && <span>🧤 × {ct}</span>}
          {ro > 0 && (
            <span>
              🎯 × {ro}{' '}
              <span className="text-[12px] font-medium" style={{ color: 'var(--muted)' }}>
                run-out{ro > 1 ? 's' : ''}
              </span>
            </span>
          )}
        </div>
      </div>
    );
  }
  const b = entry.bat, bw = entry.bowl;
  const showBat = b && !b.did_not_bat;
  // Entries with neither are filtered out by Timeline, so this cannot render
  // an empty row — but the guard stays as a contract check.
  if (!showBat && !bw) return <></>;
  return (
    <div className="px-3 py-2 space-y-0.5">{header}
      {showBat && (
        <div className="text-sm">
          <span className="text-[11px] mr-1" style={{ color: 'var(--muted)' }}>Bat</span>
          <span className="font-bold tabular-nums">{b!.runs}{b!.not_out ? '*' : ''}</span>
          <span style={{ color: 'var(--muted)' }}> ({b!.balls})</span>
        </div>
      )}
      {bw && (
        <div className="text-sm">
          <span className="text-[11px] mr-1" style={{ color: 'var(--muted)' }}>Bowl</span>
          <span className="font-bold tabular-nums">{formatFigures(bw.overs, bw.maidens, bw.runs, bw.wickets)}</span>
        </div>
      )}
    </div>
  );
}

/** Achievement chip. Neutral, like every chip in the app. */
function Pill({ children }: { children: ReactNode }): JSX.Element {
  return (
    <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2.5 py-1 text-[12px] font-semibold tabular-nums text-[var(--text)] animate-chip-pop">
      {children}
    </span>
  );
}
