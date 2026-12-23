import { describe, it, expect } from 'vitest';
import { computeSeasonOutcomes } from '@/app/(tools)/cricket/league-stats/lib/computeStats';

const TEAM = 'MTCA Sunrisers Manteca';
const row = (match_date: string, winner_team: string | null) => ({ match_date, winner_team });

describe('computeSeasonOutcomes', () => {
  it('counts wins and losses from the winner team', () => {
    const result = computeSeasonOutcomes(
      [
        row('2026-10-03', 'MTCA Sunrisers Manteca'),
        row('2026-10-17', 'MTCA Centurions'),
        row('2026-10-25', 'MTCA Sunrisers Manteca'),
      ],
      TEAM,
    );
    expect(result.won).toBe(2);
    expect(result.lost).toBe(1);
    expect(result.total).toBe(3);
    expect(result.undecided).toBe(0);
  });

  it('excludes a no-winner row from played and no-result counts', () => {
    // Regression: Fall 2026 has a synced Dec 5 row vs Asuras with no winner
    // (washed out, rescheduled to Feb 6 2027). It used to inflate the record
    // to "8 played · 1 no result" while Matches showed 7 played.
    const result = computeSeasonOutcomes(
      [
        row('2026-10-03', 'MTCA Sunrisers Manteca'),
        row('2026-10-11', 'MTCA Sunrisers Manteca'),
        row('2026-10-17', 'MTCA Centurions'),
        row('2026-10-25', 'MTCA Sunrisers Manteca'),
        row('2026-10-31', 'MTCA Sunrisers Manteca'),
        row('2026-12-05', null), // Asuras washout — no winner
        row('2026-12-13', 'MTCA Sunrisers Manteca'),
        row('2026-12-19', 'MTCA Sunrisers Manteca'),
      ],
      TEAM,
    );
    expect(result.won).toBe(6);
    expect(result.lost).toBe(1);
    expect(result.total).toBe(7);
    expect(result.undecided).toBe(0);
  });

  it('keeps form and streak over decided matches only, most recent first', () => {
    const result = computeSeasonOutcomes(
      [
        row('2026-10-03', 'MTCA Sunrisers Manteca'),
        row('2026-10-17', 'MTCA Centurions'),
        row('2026-12-05', null),
        row('2026-12-13', 'MTCA Sunrisers Manteca'),
        row('2026-12-19', 'MTCA Sunrisers Manteca'),
      ],
      TEAM,
    );
    expect(result.formDescending).toEqual(['won', 'won', 'lost', 'won']);
    expect(result.streak).toEqual({ type: 'won', count: 2 });
  });

  it('returns an empty record when there are no decided matches', () => {
    const result = computeSeasonOutcomes([row('2026-12-05', null)], TEAM);
    expect(result.total).toBe(0);
    expect(result.won).toBe(0);
    expect(result.lost).toBe(0);
    expect(result.undecided).toBe(0);
    expect(result.formDescending).toEqual([]);
    expect(result.streak).toBeNull();
  });
});
