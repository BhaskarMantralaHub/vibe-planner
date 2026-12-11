import { describe, it, expect } from 'vitest';
import {
  buildPlayerMatchLines,
  computeChances,
  countPlayedMatches,
  type AvailabilityRow,
  type ChanceBattingRow,
  type ChanceBowlingRow,
} from '@/app/(tools)/cricket/chances/lib/computeChances';

const roster = [
  { id: 'p1', name: 'Subbu' },
  { id: 'p2', name: 'Manigopal' },
  { id: 'p3', name: 'Ghost' },
];

const bat = (over: Partial<ChanceBattingRow> = {}): ChanceBattingRow => ({
  match_row_id: 'm1', player_id: 'p1', runs: 12, balls: 10, not_out: false, did_not_bat: false, batting_position: 4, ...over,
});
const bowl = (over: Partial<ChanceBowlingRow> = {}): ChanceBowlingRow => ({
  match_row_id: 'm1', player_id: 'p2', overs: 3.4, runs: 20, wickets: 1, ...over,
});
const avail = (over: Partial<AvailabilityRow> = {}): AvailabilityRow => ({
  player_id: 'p1', status: 'available', picked: false, ...over,
});

describe('computeChances', () => {
  it('ranks lowest played÷available first and counts stood out', () => {
    const rows = computeChances(
      roster,
      [bat(), bat({ match_row_id: 'm2', player_id: 'p2' })],
      [bowl({ match_row_id: 'm2' })],
      [
        avail(), // p1 stood out
        avail({ picked: true }),
        avail({ player_id: 'p2', picked: true }),
      ],
    );
    expect(rows.map((r) => r.name)).toEqual(['Subbu', 'Manigopal']);
    expect(rows[0]).toMatchObject({ played: 1, available: 2, pct: 50, stoodOut: 1 });
    expect(rows[1]).toMatchObject({ played: 1, available: 1, pct: 100, stoodOut: 0 });
  });

  it('no poll rows: available = played, stoodOut is null, tie-break by balls faced', () => {
    const rows = computeChances(
      roster,
      [bat({ balls: 30 }), bat({ player_id: 'p2', balls: 5 })],
      [],
      [],
    );
    expect(rows[0]!.name).toBe('Manigopal'); // fewer balls faced = due more
    expect(rows[0]).toMatchObject({ pct: 100, stoodOut: null, available: 1 });
  });

  it('excludes roster players with no appearances and no poll rows; ignores null player_id', () => {
    const rows = computeChances(roster, [bat({ player_id: null })], [], []);
    expect(rows).toEqual([]);
  });

  it('includes a player who only stood out, at 0%', () => {
    const rows = computeChances(roster, [], [], [avail(), avail()]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ played: 0, available: 2, pct: 0, stoodOut: 2 });
  });

  it('did-not-bat counts as played, not as an innings; overs convert to balls', () => {
    const rows = computeChances(
      roster,
      [bat({ did_not_bat: true, balls: 0 })],
      [bowl({ player_id: 'p1', overs: 2.5 })],
      [],
    );
    expect(rows[0]).toMatchObject({ played: 1, innings: 0, didNotBat: 1, ballsBowled: 17 });
  });

  it('unavailable poll rows do not count against the player', () => {
    const rows = computeChances(
      roster,
      [bat()],
      [],
      [avail({ picked: true }), avail({ status: 'unavailable' }), avail({ status: 'tentative' })],
    );
    expect(rows[0]).toMatchObject({ available: 1, pct: 100, stoodOut: 0 });
  });
});

describe('backfilled stood-out rows only', () => {
  it('available = played + stood out when picked rows were never recorded', () => {
    // Fall 2026 backfill shape: Vikram played 1, stood out 2, no picked rows.
    const rows = computeChances(roster, [bat()], [], [avail(), avail()]);
    expect(rows[0]).toMatchObject({ played: 1, available: 3, pct: 33, stoodOut: 2 });
  });
});

describe('buildPlayerMatchLines', () => {
  it('interleaves played and stood-out matches by date, stood out marked', () => {
    const lines = buildPlayerMatchLines(
      'p1',
      [{ id: 'm1', date: '2026-10-11', opponent: 'Jolly-lo-Gymkhana' }],
      [bat({ runs: 2, balls: 6 })],
      [bowl({ player_id: 'p1', overs: 2, wickets: 1 })],
      [{ id: 's1', date: '2026-10-17', opponent: 'Centurions' }],
      [{ player_id: 'p1', status: 'available', picked: false, schedule_match_id: 's1' }],
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ status: 'played', summary: 'Batted at No. 4 · Bowled 2 overs' });
    expect(lines[1]).toMatchObject({ status: 'stood-out', opponent: 'Centurions', summary: null });
  });

  it('did-not-bat without bowling reads as did-not-bat', () => {
    const lines = buildPlayerMatchLines(
      'p1',
      [{ id: 'm1', date: '2026-10-03', opponent: 'California Eagles' }],
      [bat({ did_not_bat: true, runs: 0, balls: 0 })],
      [],
      [],
      [],
    );
    expect(lines[0]!.status).toBe('did-not-bat');
    expect(lines[0]!.summary).toBe('Did not bat · Did not bowl');
  });

  it('summary shows batting position and overs, never runs or wickets', () => {
    const match = [{ id: 'm1', date: '2026-10-11', opponent: 'Jolly-lo-Gymkhana' }];
    const summary = (batting: ChanceBattingRow[], bowling: ChanceBowlingRow[]) =>
      buildPlayerMatchLines('p1', match, batting, bowling, [], [])[0]!.summary;

    // Batted, did not bowl.
    expect(summary([bat({ batting_position: 4 })], [])).toBe('Batted at No. 4 · Did not bowl');
    // Did not bat, bowled.
    expect(summary(
      [bat({ did_not_bat: true, runs: 0, balls: 0, batting_position: null })],
      [bowl({ player_id: 'p1', overs: 4 })],
    )).toBe('Did not bat · Bowled 4 overs');
    // Singular over, and fractional overs as on the scorecard.
    expect(summary([bat({ batting_position: 7 })], [bowl({ player_id: 'p1', overs: 1 })]))
      .toBe('Batted at No. 7 · Bowled 1 over');
    expect(summary([bat({ batting_position: 7 })], [bowl({ player_id: 'p1', overs: 2.3 })]))
      .toBe('Batted at No. 7 · Bowled 2.3 overs');
    // Position missing on a batted innings: no invented number.
    expect(summary([bat({ batting_position: null })], [])).toBe('Batted · Did not bowl');
  });
});

describe('review fixes', () => {
  it('season with any poll rows: everyone gets a stood-out count, never a dash', () => {
    // Seed-only backfill shape: p1 stood out, p2 has no poll rows at all.
    const rows = computeChances(
      roster,
      [bat(), bat({ player_id: 'p2' })],
      [],
      [avail()],
    );
    expect(rows.find((r) => r.name === 'Subbu')!.stoodOut).toBe(1);
    expect(rows.find((r) => r.name === 'Manigopal')!.stoodOut).toBe(0);
  });

  it('picked but absent does not penalize (Akash/Kittu Oct 17 pattern)', () => {
    // Available + picked for a match he then missed, played another.
    const rows = computeChances(
      roster,
      [bat()],
      [],
      [avail({ picked: true }), avail({ picked: true })],
    );
    expect(rows[0]).toMatchObject({ played: 1, available: 1, pct: 100, stoodOut: 0 });
  });

  it('due tag only below 100% / stood out > 0, capped at top 3', () => {
    // Nobody owed anything: no tags at all.
    const even = computeChances(
      roster,
      [bat(), bat({ player_id: 'p2' })],
      [],
      [],
    );
    expect(even.every((r) => !r.due)).toBe(true);

    // One player owed: only they are tagged, not a full top 3.
    const owed = computeChances(
      roster,
      [bat(), bat({ player_id: 'p2' })],
      [],
      [avail()],
    );
    expect(owed.filter((r) => r.due).map((r) => r.name)).toEqual(['Subbu']);
  });

  it('excludes unavailable-only and picked-absent-only voters', () => {
    const rows = computeChances(
      roster,
      [bat()],
      [],
      [
        avail({ player_id: 'p2', status: 'unavailable' }),
        avail({ player_id: 'p3', picked: true }),
      ],
    );
    expect(rows.map((r) => r.name)).toEqual(['Subbu']);
  });

  it('countPlayedMatches excludes no-result/cancelled, keeps ties', () => {
    const matches = [
      { winner_team: 'MTCA Sunrisers Manteca', result_text: 'MTCA Sunrisers Manteca won by 4 Wickets' },
      { winner_team: null, result_text: 'No Result' },
      { winner_team: null, result_text: 'Match cancelled' },
      { winner_team: null, result_text: 'Match Tied' },
      { winner_team: null, result_text: null },
    ];
    expect(countPlayedMatches(matches)).toBe(2);
  });
});
