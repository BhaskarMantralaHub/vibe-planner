import { Brain, IdCard, ShieldCheck, CalendarDays, CalendarRange, Images, HandCoins, Trophy, Wallet, Users, Home } from 'lucide-react';
// MdScoreboard + ChartColumnBig retained only for the commented-out Live Scoring
// and Practice Stats entries below; restore the imports when re-enabling.
import UmpireIcon from '@/components/icons/UmpireIcon';

export type Tool = {
  name: string;
  href: string;
  icon: React.ReactNode;
  description: string;
  roles?: string[];
  feature?: string;
  /** Presentation-only grouping (no routing/permission meaning).
   *  team = roster + competition info · team-management = financial/team
   *  admin · game-day = match-day tools · management = system administration. */
  group: 'personal' | 'team' | 'team-management' | 'game-day' | 'management';
  /** One of the five main sections. The menu lists these first, large — it
   *  is the app's ONLY navigation since the bottom bar was removed (2026-10). */
  primary?: true;
  /** Pages inside this section. When present the menu row EXPANDS to show
   *  them instead of navigating — the section's own page is the first child. */
  children?: { name: string; href: string }[];
};

export const tools: Tool[] = [
  // DEPRECATED 2026-09-02 — Vibe Planner and ID Tracker are hidden from the
  // menu. The app is a cricket product now; these personal tools were the
  // original toolkit and are no longer maintained. Routes and data are
  // deliberately INTACT (`/vibe-planner`, `/id-tracker` still work by direct
  // URL) so existing notes and documents stay reachable — same treatment as
  // Live Scoring below. Re-enable by uncommenting.
  // {
  //   name: 'Vibe Planner',
  //   group: 'personal',
  //   href: '/vibe-planner',
  //   icon: <Brain size={22} />,
  //   description: 'Capture sparks. Plan actions. Track flow.',
  //   roles: ['toolkit', 'admin'],
  //   feature: 'vibe-planner',
  // },
  // {
  //   name: 'ID Tracker',
  //   group: 'personal',
  //   href: '/id-tracker',
  //   icon: <IdCard size={22} />,
  //   description: 'Track IDs & get expiry reminders.',
  //   roles: ['toolkit', 'admin'],
  //   feature: 'id-tracker',
  // },
  {
    // "Home" — the snapshot: the whole season at a glance (record, next
    // match, last match, umpiring, top performers, money, latest moment)
    // instead of page-hopping. It is the dashboard's DEFAULT view, so it
    // sits first in the menu and — like every dashboard entry — names its
    // view explicitly: a bare /cricket cannot override a view already set
    // (see the Roster entry below for the full story of that bug).
    name: 'Home',
    group: 'team',
    href: '/cricket?view=home',
    icon: <Home size={22} />,
    description: 'The season at a glance.',
    primary: true,
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  {
    // "Team", not "Cricket": the destination is the player/team roster.
    // "Cricket" implied matches, scoring and stats too — which have their own
    // entries below. Same label as the bottom dock's first item (key stays
    // 'players' there; this is vocabulary, not routing).
    name: 'Team',
    group: 'team',
    /**
     * `?view=players`, NOT a bare `/cricket`.
     *
     * This was `/cricket` and it took you to Finances. Roster was the only
     * nav entry that signalled its destination by ABSENCE of a view, and
     * absence cannot override state that is already set. Coming from
     * Finances (which rewrites the URL to `/cricket#expenses` and stores
     * 'expenses' in sessionStorage), tapping Roster did nothing at all:
     *
     *   1. same pathname, so the App Router does not remount the page and
     *      the useState initializer never re-runs;
     *   2. `searchParams.get('view')` is null, so the ?view= effect returns
     *      early;
     *   3. `hashchange` fires with an empty hash, which is not a valid view,
     *      so the hash-sync effect ignores it.
     *
     * Nothing reset `activeView`, and the stale `#expenses` hash plus the
     * sessionStorage memory both still said Finances.
     *
     * ?view= is the mechanism the dashboard documents as reliable — it is
     * read through useSearchParams, which is wired into the router and
     * delivers on same-route navigations too. A `#players` hash would not:
     * the router commits the URL after render and fires no hashchange.
     */
    href: '/cricket?view=players',
    icon: <Users size={22} />,
    description: 'Players, roles & team details.',
    primary: true,
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  {
    name: 'Finances',
    group: 'team-management',
    // Query-param deep-link (NOT a #hash): on client-side navigations the
    // App Router updates the URL without firing hashchange and after the
    // page renders, so hash links silently land on the default tab. The
    // cricket dashboard consumes ?view= via useSearchParams, which is
    // reactive on every navigation. 'expenses' = Finances tab default.
    href: '/cricket?view=expenses',
    // Wallet, not Receipt: this is the whole financial hub (expenses, fees,
    // splits, sponsors) — a receipt reads as expense tracking only.
    icon: <Wallet size={22} />,
    description: 'Expenses, dues, splits & sponsors.',
    primary: true,
    children: [
      { name: 'Expenses', href: '/cricket?view=expenses' },
      { name: 'Fees', href: '/cricket?view=fees' },
      { name: 'Splits', href: '/cricket?view=splits' },
      { name: 'Sponsors', href: '/cricket?view=sponsors' },
    ],
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  // Hidden 2026-05-04 — kept the routes intact so direct URLs still work,
  // but removed from the hamburger menu pending real usage. Re-enable by
  // uncommenting both blocks below.
  // {
  //   name: 'Live Scoring',
  //   href: '/cricket/scoring',
  //   icon: <MdScoreboard size={22} />,
  //   description: 'Score matches ball-by-ball.',
  //   roles: ['cricket', 'admin'],
  //   feature: 'cricket',
  // },
  // {
  //   name: 'Practice Stats',
  //   href: '/cricket/scoring/leaderboard',
  //   icon: <ChartColumnBig size={22} />,
  //   description: 'Batting, bowling & fielding leaderboards.',
  //   roles: ['cricket', 'admin'],
  //   feature: 'cricket',
  // },
  // Matches + League Stats sit adjacently so they read as one league hub.
  {
    // "Matches" — the page's own title, and the word the team uses.
    name: 'Matches',
    group: 'team',
    href: '/cricket/schedule',
    icon: <CalendarRange size={22} />,
    description: 'Fixtures, results & stats.',
    primary: true,
    // ?tab=, not #hash, for the same reason as the dashboard's ?view= above.
    children: [
      { name: 'Upcoming', href: '/cricket/schedule?tab=upcoming' },
      { name: 'Completed', href: '/cricket/schedule?tab=completed' },
      { name: 'Stats', href: '/cricket/league-stats' },
      { name: 'Chances', href: '/cricket/chances' },
    ],
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  {
    name: 'League Stats',
    group: 'team',
    href: '/cricket/league-stats',
    icon: <Trophy size={22} />,
    description: 'Batting, bowling, all-rounders & catches.',
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  {
    name: 'Umpiring',
    group: 'game-day',
    href: '/cricket/umpiring',
    icon: <UmpireIcon size={22} />,
    description: 'Claim duties & see who has stood.',
    primary: true,
    children: [
      { name: 'Upcoming', href: '/cricket/umpiring?tab=upcoming' },
      { name: 'Done', href: '/cricket/umpiring?tab=completed' },
      { name: 'Team', href: '/cricket/umpiring?tab=roster' },
    ],
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  {
    name: 'Moments',
    group: 'game-day',
    href: '/cricket/moments',
    icon: <Images size={22} />,
    description: 'Team photos & highlights.',
    primary: true,
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  {
    name: 'Coin Toss',
    group: 'game-day',
    href: '/cricket/toss',
    icon: <HandCoins size={22} />,
    description: 'Fair, cryptographic coin flip.',
    roles: ['cricket', 'admin'],
    feature: 'cricket',
  },
  {
    name: 'Admin',
    group: 'management',
    href: '/admin',
    icon: <ShieldCheck size={22} />,
    // Covers both audiences: a team admin sees season + invite there, a
    // platform admin also sees users and activity.
    description: 'Season, invite link & users.',
    roles: ['admin'],
  },
  {
    // "Dates" — the personal tracker (renewals, birthdays, deadlines).
    // Live, unlike the retired personal tools at the top of this file: the
    // data is personal and RLS-scoped to the signed-in user alone. No
    // `feature` on purpose — profiles.features has no 'dates' value, so
    // gating on one would hide the entry from the only person it is for;
    // roles carry it instead. Sits last in the array (Home must lead it —
    // lib-nav.test.ts pins that); the 'personal' group is what places it
    // in the menu's personal section.
    name: 'Dates',
    group: 'personal',
    href: '/dates',
    icon: <CalendarDays size={22} />,
    description: 'Renewals, birthdays & deadlines.',
    roles: ['toolkit', 'admin'],
  },
];
