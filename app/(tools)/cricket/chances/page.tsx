'use client';

import { useRouter } from 'next/navigation';
import { AuthGate } from '@/components/AuthGate';
import { RoleGate } from '@/components/RoleGate';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Text } from '@/components/ui';
import ChancesView from './components/ChancesView';
import SeasonSelector from '../components/SeasonSelector';
import { MATCH_TABS } from '../lib/match-tabs';

// Chances is a VIEW of the Matches section, like Stats: its own route
// (/cricket/chances), the shared Upcoming/Completed/Stats/Chances switcher
// under the header, so moving between them feels like switching tabs, not
// apps.
//
// The header is the shared Matches-section header, identical on every tab:
// page name on the left, the season pill top-right, the switcher under it.
// The header used to live inside ChancesView, BELOW this shell's switcher,
// which put the pill one tab-bar lower than on Matches and made it jump
// when switching tabs.
function ChancesContent() {
  const router = useRouter();
  return (
    <div className="relative min-h-screen w-full px-3 pt-5 pb-cricket-nav sm:px-4 lg:px-8">
      <div className="mb-4 flex items-end justify-between gap-3">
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

      <SegmentedControl
        ariaLabel="Schedule view"
        options={MATCH_TABS}
        compactLabels
        active="chances"
        onChange={(key) => {
          if (key === 'chances') return;
          if (key === 'stats') {
            router.push('/cricket/league-stats');
            return;
          }
          router.push(`/cricket/schedule?tab=${key}`);
        }}
      />
      <div className="mt-4">
        <ChancesView />
      </div>
    </div>
  );
}

export default function ChancesPage() {
  return (
    <AuthGate variant="cricket">
      <RoleGate allowed={['cricket', 'admin']} feature="cricket">
        <ChancesContent />
      </RoleGate>
    </AuthGate>
  );
}
