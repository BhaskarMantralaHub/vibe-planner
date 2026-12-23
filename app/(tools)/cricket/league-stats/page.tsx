'use client';

import { useRouter } from 'next/navigation';
import { AuthGate } from '@/components/AuthGate';
import { RoleGate } from '@/components/RoleGate';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Text } from '@/components/ui';
import LeagueStatsView from './components/LeagueStatsView';
import SeasonSelector from '../components/SeasonSelector';
import { MATCH_TABS } from '../lib/match-tabs';

// Stats is a VIEW of the Matches section: the dock stays on 'matches' and the
// contextual switcher (shared vocabulary with /cricket/schedule) carries the
// Upcoming/Completed/Stats/Chances state — same control, same position, so
// moving between schedule and stats feels like switching tabs, not changing
// apps.
//
// The header is the shared Matches-section header, identical on every tab:
// page name on the left, the season pill top-right, the switcher under it.
// The pill used to live inside LeagueStatsView's record hero (left side, next
// to the W/L record), which put it in a different spot from Matches and
// Chances and made it jump when switching tabs.
function LeagueStatsContent() {
  const router = useRouter();
  return (
    <div className="relative min-h-screen w-full px-3 pt-5 pb-cricket-nav sm:px-4 lg:px-8">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Text as="h1" size="2xl" weight="bold" tracking="tight">Stats</Text>
          <Text as="p" size="xs" color="muted" className="mt-0.5">Season leaderboards</Text>
        </div>
        <div className="flex-shrink-0">
          <SeasonSelector />
        </div>
      </div>

      <SegmentedControl
        ariaLabel="Schedule view"
        options={MATCH_TABS}
        compactLabels
        active="stats"
        onChange={(key) => {
          if (key === 'stats') return;
          if (key === 'chances') {
            router.push('/cricket/chances');
            return;
          }
          router.push(`/cricket/schedule?tab=${key}`);
        }}
      />
      <div className="mt-3">
        <LeagueStatsView />
      </div>
    </div>
  );
}

export default function LeagueStatsPage() {
  return (
    <AuthGate variant="cricket">
      <RoleGate allowed={['cricket', 'admin']} feature="cricket">
        <LeagueStatsContent />
      </RoleGate>
    </AuthGate>
  );
}
