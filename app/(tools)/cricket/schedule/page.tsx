'use client';

import { Suspense, useEffect, useState } from 'react';
import { AuthGate } from '@/components/AuthGate';
import { RoleGate } from '@/components/RoleGate';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import { isCloudMode } from '@/lib/supabase/client';
import { Skeleton, Text } from '@/components/ui';
import MatchSchedule from '../components/MatchSchedule';
import SeasonSelector from '../components/SeasonSelector';
import PastSeasonNotice from '../components/PastSeasonNotice';

function ScheduleContent() {
  const { user } = useAuthStore();
  const { loadSeasons, selectedSeasonId } = useCricketStore();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (isCloudMode() && user) {
      loadSeasons().then(() => setReady(true));
    } else {
      setReady(true);
    }
  }, [user, loadSeasons]);

  // No overflow-x here (or on html/body/main): hidden kills the sticky tab
  // bar in MatchSchedule, and clip made it vibrate on iOS Safari.
  return (
    <div className="relative min-h-screen w-full px-3 pt-5 pb-cricket-nav sm:px-4 lg:px-8">
      {/* Same editorial header as Umpiring: the title is the dock's label, no
          icon chip. */}
      <div className="mb-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Text as="h1" size="2xl" weight="bold" tracking="tight">Matches</Text>
          <Text as="p" size="xs" color="muted" className="mt-0.5">Fixtures, results &amp; stats</Text>
        </div>
        <div className="flex-shrink-0">
          <SeasonSelector />
        </div>
      </div>

      {!ready ? (
        <MatchesSkeleton />
      ) : (
        <>
          <PastSeasonNotice />
          <Suspense fallback={null}><MatchSchedule /></Suspense>
        </>
      )}
    </div>
  );
}

/* ── Loading skeleton ──────────────────────────────────────────────────────
 * Card-shaped placeholders mirroring what MatchSchedule renders — the tab
 * bar, the next-match hero (label, opponent, countdown blocks, detail
 * lines) and timeline match cards (date block + divider + lines) — so the
 * layout is already in place when the data lands instead of jumping in
 * around a centred spinner. Same pattern as SplitsSkeleton. */
function MatchesSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      {/* Tab bar */}
      <Skeleton className="h-10 w-full rounded-full" />

      {/* Next-match hero */}
      <div
        className="rounded-2xl p-4 sm:p-5"
        style={{ background: 'var(--card)', boxShadow: 'var(--card-shadow)' }}
      >
        <Skeleton className="h-3 w-20" />
        <Skeleton className="mt-2 h-6 w-44" />
        <div className="mt-4 mb-4 flex items-start gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col items-start">
              <Skeleton className="h-[34px] w-11" />
              <Skeleton className="mt-1.5 h-2.5 w-8" />
            </div>
          ))}
        </div>
        <div
          className="flex flex-col gap-2 pt-3"
          style={{ borderTop: '1px solid var(--border)' }}
        >
          <Skeleton className="h-3.5 w-52" />
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3.5 w-44" />
        </div>
      </div>

      {/* Timeline match cards */}
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="rounded-2xl p-3.5"
          style={{ background: 'var(--card)', boxShadow: 'var(--card-shadow)' }}
        >
          <div className="flex gap-3">
            <div className="flex w-[52px] flex-shrink-0 flex-col items-center">
              <Skeleton className="h-2.5 w-8" />
              <Skeleton className="mt-1 h-[22px] w-7" />
              <Skeleton className="mt-1 h-2.5 w-8" />
            </div>
            <div
              className="w-px flex-shrink-0"
              style={{ background: 'var(--border)' }}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="mt-2 h-3.5 w-52" />
              <Skeleton className="mt-2.5 h-5 w-24" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function SchedulePage() {
  return (
    <AuthGate variant="cricket">
      <RoleGate allowed={['cricket', 'admin']} feature="cricket">
        <ScheduleContent />
      </RoleGate>
    </AuthGate>
  );
}
