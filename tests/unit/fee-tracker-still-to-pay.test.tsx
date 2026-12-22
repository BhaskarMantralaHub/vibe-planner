import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import FeeTracker from '@/app/(tools)/cricket/components/FeeTracker';
import type { CricketPlayer, CricketSeason, CricketSeasonFee } from '@/types/cricket';

/**
 * Regression: Fees "Still to pay" starts OPEN.
 *
 * It is the page's primary content — the list most visits are here for — and
 * a code comment in FeeTracker says so, but `openOwed` initialised `false`,
 * so the section rendered collapsed and the comment lied. This renders the
 * full FeeTracker (stores mocked, the scoring-landing pattern) and pins the
 * FIRST-render state: the Still-to-pay toggle reports aria-expanded=true and
 * the owing player's row is on screen with no tap. The Paid section is the
 * control: it starts collapsed, so a paid player's row must NOT render.
 */

/* ── Store mocks ── */

let mockCricketState: Record<string, unknown> = {};

vi.mock('@/stores/cricket-store', () => ({
  useCricketStore: Object.assign(
    (selector?: (s: Record<string, unknown>) => unknown) =>
      selector ? selector(mockCricketState) : mockCricketState,
    { getState: () => mockCricketState, setState: vi.fn() },
  ),
}));

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: () => ({ user: null, isTeamAdmin: () => false }),
}));

/* ── Fixtures ── */

function makePlayer(overrides: Partial<CricketPlayer>): CricketPlayer {
  return {
    id: 'p1',
    user_id: null,
    name: 'Player',
    jersey_number: null,
    phone: null,
    player_role: null,
    batting_style: null,
    bowling_style: null,
    cricclub_id: null,
    shirt_size: null,
    email: null,
    designation: null,
    photo_url: null,
    is_active: true,
    is_guest: false,
    ...overrides,
  } as CricketPlayer;
}

const season = {
  id: 's1',
  user_id: 'u1',
  name: 'Fall 2026',
  year: 2026,
  season_type: 'fall',
  share_token: 'tok',
  fee_amount: 60,
  is_active: true,
  cricclubs_league_id: null,
  opening_balance: null,
  created_at: '2026-09-01T00:00:00Z',
} as unknown as CricketSeason;

const omar = makePlayer({ id: 'p-omar', name: 'Omar Owes' });
const paul = makePlayer({ id: 'p-paul', name: 'Paul Paid' });

const paulFee: CricketSeasonFee = {
  id: 'f1',
  season_id: 's1',
  player_id: 'p-paul',
  amount_paid: 60,
  paid_date: '2026-06-05',
  marked_by: 'Admin',
  created_at: '2026-06-05T00:00:00Z',
};

function renderTracker() {
  // No seasonPlayers rows: seasonRoster falls back to the team-wide list,
  // so both active, non-guest players are billable.
  mockCricketState = {
    players: [omar, paul],
    seasonPlayers: [],
    fees: [paulFee],
    seasons: [season],
    selectedSeasonId: 's1',
    updateSeason: vi.fn(),
    recordFee: vi.fn(),
    deleteFee: vi.fn(),
  };
  render(<FeeTracker />);
}

describe('FeeTracker "Still to pay" default state', () => {
  it('renders the Still to pay section expanded on first render', () => {
    renderTracker();
    const toggle = screen.getByRole('button', { name: /Still to pay/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows the owing player\u2019s row without any interaction', () => {
    renderTracker();
    expect(screen.getByText('Omar Owes')).toBeInTheDocument();
  });

  it('keeps the Paid section collapsed on first render (control)', () => {
    renderTracker();
    const toggle = screen.getByRole('button', { name: /^Paid/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Paul Paid')).not.toBeInTheDocument();
  });
});
