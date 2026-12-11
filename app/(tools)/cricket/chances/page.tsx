'use client';

import { useRouter } from 'next/navigation';
import { AuthGate } from '@/components/AuthGate';
import { RoleGate } from '@/components/RoleGate';
import { SegmentedControl } from '@/components/ui/segmented-control';
import ChancesView from './components/ChancesView';
import { MATCH_TABS } from '../lib/match-tabs';

// Chances is a VIEW of the Matches section, like Stats: its own route
// (/cricket/chances), the shared Upcoming/Completed/Stats/Chances switcher
// on top, so moving between them feels like switching tabs, not apps.
function ChancesContent() {
  const router = useRouter();
  return (
    <div className="px-3 pt-2 pb-cricket-nav sm:px-4 lg:px-8">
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
