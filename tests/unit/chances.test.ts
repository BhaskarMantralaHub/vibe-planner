import { describe, it, expect } from 'vitest';
import {
  buildPlayerMatchLines,
  computeChances,
  countPlayedMatches,
  rankMovement,
  type AvailabilityRow,
  type ChanceBattingRow,
  type ChanceBowlingRow,
  type PlayerChance,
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
    expect(rows[0]!.name).toBe('Manigopal'); // fewer balls faced ranks first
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

describe('season roster inclusion', () => {
  // Fall 2026 shape: 17 played/stood out, Inique + Mayank on the season
  // roster yet to play, Vivek active but NOT on the Fall roster.
  const fallRoster = [
    { id: 'p1', name: 'Vikram' },
    { id: 'p2', name: 'Manigopal' },
    { id: 'p3', name: 'Inique Findley' },
    { id: 'p4', name: 'Mayank Pathodiya' },
    { id: 'p5', name: 'Vivek Polurouthu' },
  ];
  const fallSeasonIds = new Set(['p1', 'p2', 'p3', 'p4']); // no Vivek

  it('roster-only players appear at the bottom, alphabetical, pct null', () => {
    const rows = computeChances(
      fallRoster,
      [bat(), bat({ player_id: 'p2' })],
      [],
      [avail(), avail()], // p1 stood out twice
      fallSeasonIds,
    );
    expect(rows.map((r) => r.name)).toEqual([
      'Vikram', 'Manigopal', 'Inique Findley', 'Mayank Pathodiya',
    ]);
    expect(rows[2]).toMatchObject({
      played: 0, available: 0, pct: null, stoodOut: 0,
    });
    expect(rows[3]).toMatchObject({ played: 0, available: 0, pct: null });
  });

  it('non-roster active player with no appearances is excluded in season view', () => {
    const rows = computeChances(fallRoster, [bat()], [], [], fallSeasonIds);
    expect(rows.some((r) => r.name === 'Vivek Polurouthu')).toBe(false);
  });

  it('guest who played but is not on the season roster still appears', () => {
    const rows = computeChances(
      fallRoster,
      [bat({ player_id: 'p5' })], // Vivek guested and played
      [],
      [],
      fallSeasonIds,
    );
    const vivek = rows.find((r) => r.name === 'Vivek Polurouthu');
    expect(vivek).toMatchObject({ played: 1, available: 1, pct: 100 });
    // Roster-only players still rank below him.
    expect(rows[rows.length - 1]!.pct).toBeNull();
  });

  it('career view (no season roster) keeps opportunity-story-only rule', () => {
    const rows = computeChances(fallRoster, [bat()], [], []);
    expect(rows.map((r) => r.name)).toEqual(['Vikram']);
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
      [{ id: 'm1', date: '2026-10-11', opponent: 'Jolly-lo-Gymkhana', winner_team: 'MTCA Sunrisers Manteca', result_text: 'MTCA Sunrisers Manteca won' }],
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
      [{ id: 'm1', date: '2026-10-03', opponent: 'California Eagles', winner_team: 'MTCA Sunrisers Manteca', result_text: 'MTCA Sunrisers Manteca won' }],
      [bat({ did_not_bat: true, runs: 0, balls: 0 })],
      [],
      [],
      [],
    );
    expect(lines[0]!.status).toBe('did-not-bat');
    expect(lines[0]!.summary).toBe('Did not bat · Did not bowl');
  });

  it('summary shows batting position and overs, never runs or wickets', () => {
    const match = [{ id: 'm1', date: '2026-10-11', opponent: 'Jolly-lo-Gymkhana', winner_team: 'MTCA Sunrisers Manteca', result_text: 'MTCA Sunrisers Manteca won' }];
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

describe('buildPlayerMatchLines — unavailable gaps', () => {
  const match = (id: string, date: string, opponent: string, over = {}) => ({
    id, date, opponent,
    winner_team: 'MTCA Sunrisers Manteca', result_text: 'MTCA Sunrisers Manteca won',
    ...over,
  });
  // Fall 2026 shape: 5 played matches + Dec 5 no-result.
  const fall = [
    match('m1', '2026-10-03', 'California Eagles'),
    match('m2', '2026-10-11', 'Jolly-lo-Gymkhana'),
    match('m3', '2026-10-17', 'Centurions'),
    match('m4', '2026-10-25', 'Mountaineers'),
    match('m5', '2026-10-31', 'Dhurandhars'),
    match('m6', '2026-12-05', 'Asuras', { winner_team: null, result_text: 'No Result' }),
  ];

  it('lists every played match; the missing one reads Unavailable (Vittal pattern)', () => {
    // Played Oct 3, 11, 17, 31 — missing Oct 25 vs Mountaineers.
    const batting = ['m1', 'm2', 'm3', 'm5'].map((id) => bat({ match_row_id: id }));
    const lines = buildPlayerMatchLines('p1', fall, batting, [], [], []);
    expect(lines).toHaveLength(5); // Dec 5 no-result excluded
    expect(lines.map((l) => l.status)).toEqual([
      'played', 'played', 'played', 'unavailable', 'played',
    ]);
    expect(lines[3]).toMatchObject({
      date: '2026-10-25', opponent: 'Mountaineers', summary: null,
    });
  });

  it('a stood-out match is not duplicated as Unavailable (Vikram pattern)', () => {
    // Played Oct 11, stood out Oct 17 and Oct 25.
    const lines = buildPlayerMatchLines(
      'p1',
      fall,
      [bat({ match_row_id: 'm2' })],
      [],
      [
        { id: 's3', date: '2026-10-17', opponent: 'Centurions' },
        { id: 's4', date: '2026-10-25', opponent: 'Mountaineers' },
      ],
      [
        { player_id: 'p1', status: 'available', picked: false, schedule_match_id: 's3' },
        { player_id: 'p1', status: 'available', picked: false, schedule_match_id: 's4' },
      ],
    );
    expect(lines).toHaveLength(5);
    expect(lines.map((l) => `${l.date}:${l.status}`)).toEqual([
      '2026-10-03:unavailable',
      '2026-10-11:played',
      '2026-10-17:stood-out',
      '2026-10-25:stood-out',
      '2026-10-31:unavailable',
    ]);
  });

  it('no-result match never appears, even as Unavailable', () => {
    const lines = buildPlayerMatchLines('p1', fall, [], [], [], []);
    expect(lines).toHaveLength(5);
    expect(lines.every((l) => l.status === 'unavailable')).toBe(true);
    expect(lines.some((l) => l.opponent === 'Asuras')).toBe(false);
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

describe('rankMovement', () => {
  const row = (playerId: string): PlayerChance => ({
    playerId, name: playerId, played: 0, available: 0, pct: null,
    stoodOut: null, innings: 0, didNotBat: 0, ballsFaced: 0, ballsBowled: 0,
  });

  it('reports only changed ranks, signed toward rank 1 as positive', () => {
    const previous = [row('a'), row('b'), row('c')];
    const current = [row('b'), row('a'), row('c')];
    const movement = rankMovement(current, previous);
    // b moved from index 1 to index 0 — toward the top (fewer chances): +1.
    expect(movement.get('b')).toBe(1);
    // a moved from index 0 to index 1 — away from the top (more chances): -1.
    expect(movement.get('a')).toBe(-1);
    // c unchanged — no entry, so no line renders.
    expect(movement.has('c')).toBe(false);
  });

  it('omits players who were not ranked in the previous run', () => {
    const movement = rankMovement([row('new'), row('a')], [row('a')]);
    expect(movement.has('new')).toBe(false);
    expect(movement.get('a')).toBe(-1);
  });
});
