'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ChevronRight, ClipboardList } from 'lucide-react';
import { Text } from '@/components/ui';
import { getSupabaseClient } from '@/lib/supabase/client';
import { useCricketStore } from '@/stores/cricket-store';
import { useUmpiringStore, isLiveDuty, todayPT } from '@/stores/umpiring-store';

/**
 * "For you" — the landing screen's glanceable strip: the next match and
 * the TEAM's upcoming umpiring duties.
 *
 * Team-wise on purpose (the owner's spec): the duty rows are the club's
 * next commitments, not the signed-in player's — whose duty it is shows as
 * the assignee name when claimed, "needs an umpire" while open. There is
 * deliberately NO season-fee row here: fees have their own screen, and a
 * personal money line on the landing page was explicitly voted out.
 *
 * Everything is allowed to fail quietly: no next match and no upcoming
 * duties renders nothing at all, never an empty card.
 */

type NextMatch = {
  opponent: string;
  match_date: string | null;
  match_time: string | null;
  venue: string | null;
};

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

export default function ForYouStrip() {
  const selectedSeasonId = useCricketStore((s) => s.selectedSeasonId);
  const duties = useUmpiringStore((s) => s.duties);
  const loadDuties = useUmpiringStore((s) => s.loadDuties);
  const [nextMatch, setNextMatch] = useState<NextMatch | null>(null);

  // The next fixture lives in the schedule table, which the cricket store
  // doesn't hold — same direct query MatchSchedule makes, narrowed to one
  // row. Dated fixtures first (soonest wins); a TBD fixture only counts
  // when nothing dated remains.
  useEffect(() => {
    if (!selectedSeasonId) { setNextMatch(null); return; }
    const supabase = getSupabaseClient();
    if (!supabase) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('cricket_schedule_matches')
        .select('opponent, match_date, match_time, venue')
        .eq('season_id', selectedSeasonId)
        .eq('status', 'upcoming')
        .is('deleted_at', null);
      if (cancelled || error || !data) return;
      // Pacific "today", like the duties filter below (and the umpiring
      // RPCs) — device-local time would let the two rows disagree about
      // what counts as past when the phone is off-Pacific.
      const today = todayPT();
      const rows = (data as NextMatch[])
        .filter((m) => m.match_date === null || m.match_date >= today)
        .sort((a, b) => (a.match_date ?? '9999-12-31').localeCompare(b.match_date ?? '9999-12-31'));
      setNextMatch(rows[0] ?? null);
    })();
    return () => { cancelled = true; };
  }, [selectedSeasonId]);

  useEffect(() => {
    if (selectedSeasonId) loadDuties(selectedSeasonId).catch(() => {});
  }, [selectedSeasonId, loadDuties]);

  const today = todayPT();
  const upcomingDuties = duties
    .filter((d) => d.season_id === selectedSeasonId && isLiveDuty(d) && d.match_date >= today)
    .sort((a, b) => a.match_date.localeCompare(b.match_date) || (a.match_time ?? '').localeCompare(b.match_time ?? ''))
    .slice(0, 2);

  if (!nextMatch && upcomingDuties.length === 0) return null;

  // Each row is its own card on the same spacing rhythm as the summary
  // tiles above (SummaryStats: p-3/p-4 cards, gap-2 between them) — the
  // rows used to share one divided card at py-2, which read cramped.
  const rowClass = 'flex min-h-[64px] w-full items-center gap-3 rounded-xl bg-[var(--card)] px-4 py-3.5 text-left shadow-[var(--card-shadow)] transition-colors active:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--cricket)]/60';

  return (
    <section aria-label="For you" className="mb-4">
      <Text as="p" size="2xs" weight="bold" color="dim" uppercase tracking="wider" className="mb-1.5 pl-1">
        For you
      </Text>
      <div className="space-y-2">
        {nextMatch && (
          <Link href="/cricket/schedule" className={rowClass}>
            <span
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full"
              style={{ background: 'color-mix(in srgb, var(--cricket) 11%, transparent)', color: 'var(--cricket)' }}
              aria-hidden
            >
              <CalendarDays size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <Text as="span" size="sm" weight="semibold" className="block truncate">
                vs {nextMatch.opponent}
              </Text>
              <Text as="span" size="xs" color="muted" className="block truncate">
                Next match
                {nextMatch.match_date ? ` · ${fmtDay(nextMatch.match_date)}` : ' · date TBD'}
                {nextMatch.match_time ? ` · ${fmtTime(nextMatch.match_time)}` : ''}
                {nextMatch.venue ? ` · ${nextMatch.venue}` : ''}
              </Text>
            </span>
            <ChevronRight size={16} className="flex-shrink-0 text-[var(--dim)]" aria-hidden />
          </Link>
        )}
        {upcomingDuties.map((d) => (
          <Link key={d.id} href="/cricket/umpiring" className={rowClass}>
            <span
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full"
              style={{ background: 'color-mix(in srgb, var(--orange) 12%, transparent)', color: 'var(--orange-text)' }}
              aria-hidden
            >
              <ClipboardList size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <Text as="span" size="sm" weight="semibold" className="block truncate">
                {d.team_a} vs {d.team_b}
              </Text>
              <Text as="span" size="xs" color="muted" className="block truncate">
                Umpiring duty · {fmtDay(d.match_date)}
                {d.match_time ? ` · ${fmtTime(d.match_time)}` : ''}
                {' · '}{d.assigned_player_name ?? 'Needs an umpire'}
              </Text>
            </span>
            <ChevronRight size={16} className="flex-shrink-0 text-[var(--dim)]" aria-hidden />
          </Link>
        ))}
      </div>
    </section>
  );
}
