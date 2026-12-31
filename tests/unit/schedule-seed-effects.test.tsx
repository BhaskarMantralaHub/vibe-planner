import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

/**
 * Wiring tests for the step-3 schedule seed effects (PR #91 review fix).
 *
 * The store-level seed tests (cricket-store-schedule-seed.test.ts) prove
 * loadAll writes or withholds the seed pair; they cannot see what the two
 * CONSUMERS do with it. These tests render the real consumers against a
 * mock PostgREST client whose schedule fetch can be held per season, and
 * pin the season-switch behaviour:
 *
 *   • Home: on a season switch the previous season's record/hero must
 *     never render under the new season. The original seed effect keyed
 *     its no-overwrite guard on list LENGTH and lifted the ready gate
 *     unconditionally, so a switch flashed the old season's W/L record
 *     and next-match hero until the fetch landed. The fix tracks which
 *     season the on-screen rows belong to (a ref written by both the
 *     fetch and the seed) and lifts the gate only when the seed actually
 *     applied — so a switch becomes the spinner-free case: the NEW
 *     season's seeded rows paint immediately.
 *   • MatchSchedule: the same length guard made its seed inert on a
 *     season switch — the one interaction where a populated seed helps
 *     most. Same ref, same branch.
 *   • Once rows for the selected season are in place (fetch applied, or
 *     the seed itself applied), a later seed refresh must not overwrite
 *     them.
 */

// ── Fixtures ──────────────────────────────────────────────────────────────

const TEAM = 'team-1';
const SEASON_A = 'season-a';
const SEASON_B = 'season-b';

/** Local ISO date `offset` days from today — the components partition by
 *  the real current date, so fixtures are built relative to it. */
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let seq = 0;
function schedRow(over: Partial<CricketScheduleMatch>): CricketScheduleMatch {
  seq += 1;
  return {
    id: `row-${seq}`,
    season_id: SEASON_A,
    team_id: TEAM,
    opponent: `Opponent ${seq}`,
    match_date: day(7),
    match_time: '09:00',
    venue: 'Altamont Park',
    match_type: 'league',
    overs: 20,
    status: 'upcoming',
    notes: null,
    result: null,
    team_score: null,
    team_overs: null,
    opponent_score: null,
    opponent_overs: null,
    result_summary: null,
    is_home: true,
    umpire: null,
    cricclubs_fixture_id: null,
    created_by: null,
    deleted_at: null,
    deleted_by: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...over,
  };
}

const upcoming = (seasonId: string, opponent: string, inDays = 7) =>
  schedRow({ season_id: seasonId, opponent, match_date: day(inDays), status: 'upcoming' });
const completedWon = (seasonId: string, opponent: string, daysAgo = 7) =>
  schedRow({ season_id: seasonId, opponent, match_date: day(-daysAgo), status: 'completed', result: 'won' });

// ── Mock PostgREST client ─────────────────────────────────────────────────
// The schedule fetch is resolvable per season and can be held on a gate
// the test releases manually; every other table answers empty at once.

type QueryRecord = { table: string; filters: Record<string, unknown> };

let queries: QueryRecord[] = [];
let fetchRows: Record<string, CricketScheduleMatch[]> = {};
let fetchGates = new Map<string, { promise: Promise<void>; resolve: () => void }>();

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => { resolve = res; });
  return { promise, resolve };
}

function holdFetch(seasonId: string) {
  fetchGates.set(seasonId, deferred());
}
function releaseFetch(seasonId: string) {
  fetchGates.get(seasonId)?.resolve();
  fetchGates.delete(seasonId);
}

function resolveQuery(rec: QueryRecord): Promise<{ data: unknown; error: null }> {
  if (rec.table === 'cricket_schedule_matches') {
    const seasonId = rec.filters['season_id'] as string;
    const rows = fetchRows[seasonId] ?? [];
    const gate = fetchGates.get(seasonId);
    if (gate) return gate.promise.then(() => ({ data: rows, error: null }));
    return Promise.resolve({ data: rows, error: null });
  }
  return Promise.resolve({ data: [], error: null });
}

function makeBuilder(table: string) {
  const rec: QueryRecord = { table, filters: {} };
  queries.push(rec);
  const builder: Record<string, unknown> = {};
  for (const m of ['select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'in', 'is', 'order', 'limit', 'range']) {
    builder[m] = vi.fn((k: string, v: unknown) => {
      if (m === 'eq') rec.filters[k] = v;
      return builder;
    });
  }
  builder.single = vi.fn(() => Promise.resolve({ data: null, error: null }));
  builder.maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }));
  builder.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
    resolveQuery(rec).then(onF, onR);
  return builder;
}

let mockClient: { from: ReturnType<typeof vi.fn> };

vi.mock('@/lib/supabase/client', () => ({
  getSupabaseClient: () => mockClient,
  isCloudMode: () => true,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/cricket',
}));

import HomeSnapshot from '@/app/(tools)/cricket/components/HomeSnapshot';
import MatchSchedule from '@/app/(tools)/cricket/components/MatchSchedule';
import { useAuthStore } from '@/stores/auth-store';
import { useCricketStore } from '@/stores/cricket-store';
import { useUmpiringStore } from '@/stores/umpiring-store';
import type { CricketScheduleMatch, CricketSeason } from '@/types/cricket';

const season = (over: Partial<CricketSeason>): CricketSeason => ({
  id: SEASON_A, user_id: 'u1', name: 'Spring 2027', year: 2027, season_type: 'spring',
  share_token: 'tok', fee_amount: 0, is_active: true, cricclubs_league_id: 1,
  opening_balance: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  ...over,
});

function setupStores(seed: CricketScheduleMatch[]) {
  useAuthStore.setState({
    currentTeamId: TEAM,
    userTeams: [{
      team_id: TEAM, team_name: 'Sunrisers Manteca', team_slug: 'sunrisers',
      role: 'admin', approved: true, logo_url: null, primary_color: null,
    }],
    user: null,
  });
  useCricketStore.setState({
    seasons: [
      season({ id: SEASON_A }),
      season({ id: SEASON_B, name: 'Fall 2027', season_type: 'fall', cricclubs_league_id: 2 }),
    ],
    selectedSeasonId: SEASON_A,
    players: [],
    gallery: [],
    galleryTags: [],
    galleryComments: [],
    galleryLikes: [],
    commentReactions: [],
    scheduleMatches: seed,
    scheduleMatchesTeamId: TEAM,
    loadSeasons: async () => {},
  });
  useUmpiringStore.setState({ duties: [], loadDuties: async () => {} });
}

async function switchSeason(seasonId: string) {
  await act(async () => {
    useCricketStore.setState({ selectedSeasonId: seasonId });
  });
}

const shown = (text: string) => screen.queryAllByText(new RegExp(text)).length > 0;

beforeEach(() => {
  queries = [];
  fetchRows = {};
  fetchGates = new Map();
  mockClient = { from: vi.fn((table: string) => makeBuilder(table)) };
});

// ═══════════════════════════════════════════════════════════════════════════
// Home (useHomeMatches) — the ready gate and the season switch
// ═══════════════════════════════════════════════════════════════════════════

describe('HomeSnapshot — schedule seed effect (step 3)', () => {
  it('season switch: the seed applies the NEW season — the previous record/hero never render under it', async () => {
    const seed = [
      completedWon(SEASON_A, 'Alpha Won'),
      upcoming(SEASON_A, 'Alpha Next'),
      upcoming(SEASON_B, 'Seeded Beta', 9),
    ];
    fetchRows = {
      [SEASON_A]: [completedWon(SEASON_A, 'Alpha Won'), upcoming(SEASON_A, 'Alpha Next')],
      [SEASON_B]: [upcoming(SEASON_B, 'Fetched Beta', 9)],
    };
    holdFetch(SEASON_B);
    setupStores(seed);

    render(
      <HomeSnapshot totalFees={0} totalSponsorship={0} totalSpent={0} poolBalance={0} carriedForward={0} />,
    );
    await screen.findAllByText(/Alpha Next/);
    expect(shown('Alpha Won')).toBe(true);

    // Switch to season B while its fetch is still in flight. The seed
    // holds B rows, so the gate may lift — but only over B's rows. The
    // pre-fix effect kept A's rows in place and lifted the gate anyway:
    // A's record and hero flashed under B's pill until the fetch landed.
    await switchSeason(SEASON_B);
    expect(shown('Alpha Next')).toBe(false);
    expect(shown('Alpha Won')).toBe(false);
    expect(shown('Seeded Beta')).toBe(true);
    expect(shown('Fetched Beta')).toBe(false);

    // When the fetch lands, fresh rows replace the seed.
    await act(async () => { releaseFetch(SEASON_B); });
    await screen.findAllByText(/Fetched Beta/);
    expect(shown('Seeded Beta')).toBe(false);
  });

  it('season switch: with no seeded rows for the new season the gate stays closed until the fetch resolves', async () => {
    const seed = [completedWon(SEASON_A, 'Alpha Won'), upcoming(SEASON_A, 'Alpha Next')];
    fetchRows = {
      [SEASON_A]: [completedWon(SEASON_A, 'Alpha Won'), upcoming(SEASON_A, 'Alpha Next')],
      [SEASON_B]: [upcoming(SEASON_B, 'Fetched Beta', 9)],
    };
    holdFetch(SEASON_B);
    setupStores(seed);

    render(
      <HomeSnapshot totalFees={0} totalSponsorship={0} totalSpent={0} poolBalance={0} carriedForward={0} />,
    );
    await screen.findAllByText(/Alpha Next/);

    await switchSeason(SEASON_B);
    // Skeleton state: neither the old season's content nor the new
    // season's (unfetched) content is on screen, and no match section
    // renders at all while the gate is closed.
    expect(shown('Alpha Next')).toBe(false);
    expect(shown('Alpha Won')).toBe(false);
    expect(shown('Fetched Beta')).toBe(false);
    expect(document.querySelector('section[aria-label="Next match"]')).toBeNull();

    await act(async () => { releaseFetch(SEASON_B); });
    await screen.findAllByText(/Fetched Beta/);
  });

  it('a seed refresh does not overwrite rows the fetch already put in place', async () => {
    const seed = [upcoming(SEASON_A, 'Seed Alpha')];
    fetchRows = { [SEASON_A]: [upcoming(SEASON_A, 'Fetched Alpha')] };
    holdFetch(SEASON_A);
    setupStores(seed);

    render(
      <HomeSnapshot totalFees={0} totalSponsorship={0} totalSpent={0} poolBalance={0} carriedForward={0} />,
    );
    // First mount: the seed paints while the fetch is still in flight.
    await screen.findAllByText(/Seed Alpha/);

    // The fetch lands and replaces the seed with fresh rows.
    await act(async () => { releaseFetch(SEASON_A); });
    await screen.findAllByText(/Fetched Alpha/);
    expect(shown('Seed Alpha')).toBe(false);

    // A later seed refresh (loadAll re-running) must not overwrite the
    // fetched rows for the season already on screen.
    await act(async () => {
      useCricketStore.setState({ scheduleMatches: [upcoming(SEASON_A, 'Seed Intruder')] });
    });
    expect(shown('Seed Intruder')).toBe(false);
    expect(shown('Fetched Alpha')).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// MatchSchedule — the same seed effect, the same switch
// ═══════════════════════════════════════════════════════════════════════════

describe('MatchSchedule — schedule seed effect (step 3)', () => {
  it('season switch: the seed applies the NEW season while its fetch is still in flight', async () => {
    const seed = [upcoming(SEASON_A, 'Alpha Sched'), upcoming(SEASON_B, 'Seeded Beta Sched', 9)];
    fetchRows = {
      [SEASON_A]: [upcoming(SEASON_A, 'Alpha Sched')],
      [SEASON_B]: [upcoming(SEASON_B, 'Fetched Beta Sched', 9)],
    };
    holdFetch(SEASON_B);
    setupStores(seed);

    render(<MatchSchedule />);
    await screen.findAllByText(/Alpha Sched/);

    // Pre-fix, the length guard rejected the seed here (the list held
    // A's rows), so the switch sat on the old season until the fetch
    // landed — the seed was inert on exactly the interaction it exists
    // for. Now the new season's seeded rows paint immediately.
    await switchSeason(SEASON_B);
    expect(shown('Seeded Beta Sched')).toBe(true);
    expect(shown('Alpha Sched')).toBe(false);
    expect(shown('Fetched Beta Sched')).toBe(false);

    await act(async () => { releaseFetch(SEASON_B); });
    await screen.findAllByText(/Fetched Beta Sched/);
    expect(shown('Seeded Beta Sched')).toBe(false);
  });

  it('seed paints on first mount, and a seed refresh does not overwrite fetched rows', async () => {
    const seed = [upcoming(SEASON_A, 'Seed Alpha Sched')];
    fetchRows = { [SEASON_A]: [upcoming(SEASON_A, 'Fetched Alpha Sched')] };
    holdFetch(SEASON_A);
    setupStores(seed);

    render(<MatchSchedule />);
    // The spinner lifts on the seed alone — the fetch has not resolved.
    await screen.findAllByText(/Seed Alpha Sched/);

    // A seed refresh while the seeded rows are on screen changes nothing.
    await act(async () => {
      useCricketStore.setState({ scheduleMatches: [upcoming(SEASON_A, 'Seed Intruder Sched')] });
    });
    expect(shown('Seed Intruder Sched')).toBe(false);
    expect(shown('Seed Alpha Sched')).toBe(true);

    // The fetch lands and replaces the seed; a further refresh still
    // cannot overwrite the fetched rows.
    await act(async () => { releaseFetch(SEASON_A); });
    await screen.findAllByText(/Fetched Alpha Sched/);
    await act(async () => {
      useCricketStore.setState({ scheduleMatches: [upcoming(SEASON_A, 'Seed Intruder Sched')] });
    });
    expect(shown('Seed Intruder Sched')).toBe(false);
    expect(shown('Fetched Alpha Sched')).toBe(true);
  });
});
