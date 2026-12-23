import { describe, it, expect } from 'vitest';
import {
  partitionScheduleMatches,
  type Match,
} from '@/app/(tools)/cricket/components/MatchSchedule';
import { seasonRecordFromCompleted } from '@/app/(tools)/cricket/components/SeasonRecord';

/**
 * Home (the snapshot) and the Matches page read the same season through
 * the same partition and the same record derivation — these tests pin
 * the rules the two share, so the snapshot's "next match", "last match"
 * and record can never drift from what Matches itself shows.
 */

const TODAY = '2026-12-22';

let seq = 0;
function match(partial: Partial<Match>): Match {
  seq += 1;
  return {
    id: `m${seq}`,
    opponent: `Opponent ${seq}`,
    match_date: null,
    match_time: '08:30',
    venue: 'Hansen Park',
    match_type: 'league',
    overs: 20,
    status: 'upcoming',
    ...partial,
  };
}

describe('partitionScheduleMatches', () => {
  it('sorts upcoming by date ascending, TBD fixtures last', () => {
    const later = match({ match_date: '2027-01-24' });
    const sooner = match({ match_date: '2027-01-10' });
    const tbd = match({ match_date: null });
    const { upcoming } = partitionScheduleMatches([later, tbd, sooner], TODAY);
    expect(upcoming.map((m) => m.id)).toEqual([sooner.id, later.id, tbd.id]);
  });

  it('treats a past-dated fixture still marked upcoming as completed', () => {
    const stale = match({ match_date: '2026-12-19', status: 'upcoming', result: 'won' });
    const { upcoming, completed } = partitionScheduleMatches([stale], TODAY);
    expect(upcoming).toEqual([]);
    expect(completed.map((m) => m.id)).toEqual([stale.id]);
  });

  it('sorts completed newest first, so [0] is the last match', () => {
    const older = match({ match_date: '2026-12-13', status: 'completed', result: 'won' });
    const newer = match({ match_date: '2026-12-19', status: 'completed', result: 'lost' });
    const { completed } = partitionScheduleMatches([older, newer], TODAY);
    expect(completed.map((m) => m.id)).toEqual([newer.id, older.id]);
  });

  it('keeps a fixture played today in upcoming, not completed', () => {
    const todayMatch = match({ match_date: TODAY, status: 'upcoming' });
    const { upcoming, completed } = partitionScheduleMatches([todayMatch], TODAY);
    expect(upcoming.map((m) => m.id)).toEqual([todayMatch.id]);
    expect(completed).toEqual([]);
  });
});

describe('seasonRecordFromCompleted', () => {
  it('counts wins, losses, draws, no-results and played', () => {
    const record = seasonRecordFromCompleted([
      { result: 'won' },
      { result: 'lost' },
      { result: 'draw' },
      { result: undefined },
      { result: 'won' },
    ]);
    expect(record).toMatchObject({ wins: 2, losses: 1, draws: 1, noResult: 1, played: 5 });
  });

  it('form is the last five DECIDED results, oldest first (input is newest first)', () => {
    const record = seasonRecordFromCompleted([
      { result: 'won' },       // newest
      { result: undefined },   // no result — carries no form
      { result: 'lost' },
      { result: 'won' },
      { result: 'won' },
      { result: 'lost' },
      { result: 'won' },       // sixth decided result — outside the last five
    ]);
    expect(record.form).toEqual(['lost', 'won', 'won', 'lost', 'won']);
  });

  it('an empty season has played 0 (the component renders nothing)', () => {
    const record = seasonRecordFromCompleted([]);
    expect(record.played).toBe(0);
    expect(record.form).toEqual([]);
  });
});
