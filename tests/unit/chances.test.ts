import { describe, it, expect } from 'vitest';
import {
  buildPlayerMatchLines,
  computeChances,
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
  match_row_id: 'm1', player_id: 'p1', runs: 12, balls: 10, not_out: false, did_not_bat: false, ...over,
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
    expect(lines[0]).toMatchObject({ status: 'played', summary: '2 off 6 · 2 ov, 1 wkt' });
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
  });
});
