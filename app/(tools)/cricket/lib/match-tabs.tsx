import type { SegmentOption } from '@/components/ui/segmented-control';

/**
 * The Matches section's tabs. Rendered on three routes — /cricket/schedule
 * (Upcoming, Completed), /cricket/league-stats (Stats) and
 * /cricket/chances (Chances) — so they live here once rather than drifting
 * apart.
 */
export const MATCH_TABS: SegmentOption[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'completed', label: 'Completed' },
  { key: 'stats', label: 'Stats' },
  // "Chances", not "Opportunities": four segments have to fit a phone, and
  // the long word truncates. The page title says the rest.
  { key: 'chances', label: 'Chances' },
];
