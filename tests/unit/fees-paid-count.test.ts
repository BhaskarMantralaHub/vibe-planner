import { describe, it, expect } from 'vitest';
import { countFeesPaid } from '@/app/(tools)/cricket/page';
import { seasonRoster, billableRoster } from '@/app/(tools)/cricket/lib/season-roster';
import type { CricketPlayer, CricketSeasonFee, CricketSeasonPlayer } from '@/types/cricket';

/**
 * Regression: the home "Fees paid" tile used to count EVERY fee row for the
 * season, while FeeTracker counts only the billable season roster — so a fee
 * paid by someone not on the roster inflated the home tile past the number
 * the Fees tab showed for the same season. The tile now counts through
 * countFeesPaid over billableRoster(seasonRoster(...)), the same pipeline
 * FeeTracker uses. These tests pin that composition.
 */

const FEE = 60;
const SEASON = 'season-1';

let n = 0;
const player = (over: Partial<CricketPlayer> = {}): CricketPlayer => ({
  id: `p-${++n}`,
  team_id: 'team-1',
  user_id: null,
  name: `Player ${n}`,
  email: null,
  phone: null,
  jersey_number: null,
  photo_url: null,
  is_active: true,
  is_guest: false,
  created_at: '2026-01-01T00:00:00Z',
  ...over,
} as CricketPlayer);

const rosterRow = (playerId: string, isGuest = false): CricketSeasonPlayer => ({
  season_id: SEASON,
  player_id: playerId,
  team_id: 'team-1',
  is_guest: isGuest,
  designation: null,
  left_at: null,
} as CricketSeasonPlayer);

const fee = (playerId: string, amountPaid: number): CricketSeasonFee => ({
  id: `fee-${playerId}`,
  season_id: SEASON,
  player_id: playerId,
  amount_paid: amountPaid,
  paid_date: '2026-03-01',
  marked_by: 'Admin',
  created_at: '2026-03-01T00:00:00Z',
});

function billable(players: CricketPlayer[], rows: CricketSeasonPlayer[]) {
  return billableRoster(seasonRoster(players, rows, SEASON));
}

describe('home Fees paid count', () => {
  it('excludes a fee row from a player who is not on the season roster', () => {
    const onRoster = player({ name: 'On Roster' });
    const offRoster = player({ name: 'Off Roster' });
    const players = [onRoster, offRoster];
    const rows = [rosterRow(onRoster.id)];
    // Both paid in full — but only one of them is on this season's roster.
    const fees = [fee(onRoster.id, FEE), fee(offRoster.id, FEE)];

    expect(countFeesPaid(billable(players, rows), fees, FEE)).toBe(1);
  });

  it('excludes a season guest even when they have a fee row', () => {
    const regular = player({ name: 'Regular' });
    const guest = player({ name: 'Guest' });
    const players = [regular, guest];
    const rows = [rosterRow(regular.id), rosterRow(guest.id, true)];
    const fees = [fee(regular.id, FEE), fee(guest.id, FEE)];

    expect(countFeesPaid(billable(players, rows), fees, FEE)).toBe(1);
  });

  it('counts only roster players who paid in full', () => {
    const full = player({ name: 'Full' });
    const partial = player({ name: 'Partial' });
    const none = player({ name: 'None' });
    const players = [full, partial, none];
    const rows = players.map((p) => rosterRow(p.id));
    const fees = [fee(full.id, FEE), fee(partial.id, FEE - 10)];

    expect(countFeesPaid(billable(players, rows), fees, FEE)).toBe(1);
  });
});
