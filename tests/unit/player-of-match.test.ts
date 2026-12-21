import { describe, expect, it } from 'vitest';
import {
  buildAwardNameIndex,
  countAwardsForScope,
  countPlayerOfMatch,
  listAwardsForScope,
} from '@/app/(tools)/cricket/league-stats/lib/playerOfMatch';

const roster = [
  { id: 'bhaskar', name: 'Bhaskar Baachi' },
  { id: 'venkat-s', name: 'Venkat Subbu' },
  { id: 'venkat-g', name: 'Venkat Gudala' },
];

const index = buildAwardNameIndex(roster, [
  { cricclubs_name: 'DONTI', player_id: 'ashok' },
  { cricclubs_name: 'Stranger', player_id: null },
]);

const match = (
  id: string,
  league: number | null,
  potm: string | null,
  extra: { match_date?: string; team_a?: string; team_b?: string } = {},
) => ({ id, cricclubs_league_id: league, player_of_match: potm, ...extra });

const US = 'MTCA Sunrisers Manteca';

describe('countPlayerOfMatch', () => {
  it('counts a roster name regardless of case and surrounding space', () => {
    const counts = countPlayerOfMatch(
      [match('m1', 87, '  BHASKAR BAACHI ')],
      index,
    );
    expect(counts.get('bhaskar')).toBe(1);
  });

  it('uses a spelling a scorecard row has already linked, and ignores an unlinked one', () => {
    const counts = countPlayerOfMatch(
      [
        match('m1', 87, 'DONTI'),
        match('m2', 87, 'Stranger'),
        match('m3', 87, 'Someone Else'),
      ],
      index,
    );
    expect(counts.get('ashok')).toBe(1);
    expect(counts.has('stranger')).toBe(false);
    expect([...counts.keys()]).toEqual(['ashok']);
  });

  it('does not prefix-match one Venkat onto the other', () => {
    const counts = countPlayerOfMatch(
      [match('m1', 87, 'Venkat')],
      index,
    );
    expect(counts.size).toBe(0);
    const exact = countPlayerOfMatch(
      [match('m2', 87, 'Venkat Gudala')],
      index,
    );
    expect(exact.get('venkat-g')).toBe(1);
    expect(exact.has('venkat-s')).toBe(false);
  });

  it('counts each match once, and treats a blank award as none', () => {
    const counts = countPlayerOfMatch(
      [
        match('m1', 87, 'Bhaskar Baachi'),
        match('m1', 87, 'Bhaskar Baachi'),
        match('m2', 87, 'Bhaskar Baachi'),
        match('m3', 87, ''),
        match('m4', 87, '   '),
        match('m5', 87, null),
      ],
      index,
    );
    expect(counts.get('bhaskar')).toBe(2);
  });
});

describe('countAwardsForScope', () => {
  const matches = [
    match('spring-1', 87, 'Bhaskar Baachi'),
    match('spring-2', 87, 'Bhaskar Baachi'),
    match('fall-1', 91, 'Venkat Subbu'),
    match('unassigned', null, 'Bhaskar Baachi'),
  ];

  it('counts only the selected league', () => {
    const counts = countAwardsForScope(matches, { cricclubs_league_id: 87 }, index);
    expect(counts.get('bhaskar')).toBe(2);
    expect(counts.has('venkat-s')).toBe(false);
  });

  it('counts nothing when the selected season has no league id', () => {
    const counts = countAwardsForScope(matches, { cricclubs_league_id: null }, index);
    expect(counts.size).toBe(0);
  });

  it('counts every match, including an unassigned league, when no season is selected', () => {
    const counts = countAwardsForScope(matches, null, index);
    expect(counts.get('bhaskar')).toBe(3);
    expect(counts.get('venkat-s')).toBe(1);
  });
});

describe('listAwardsForScope', () => {
  const matches = [
    match('older', 87, 'Bhaskar Baachi', {
      match_date: '2026-06-01', team_a: US, team_b: 'MTCA Dhurandhars',
    }),
    match('newer', 87, 'Bhaskar Baachi', {
      match_date: '2026-09-20', team_a: 'MTCA Smashers XI', team_b: US,
    }),
    match('fall', 91, 'Bhaskar Baachi', {
      match_date: '2026-10-11', team_a: US, team_b: 'MTCA Power Stars',
    }),
  ];

  it('names the other side and lists the selected season newest first', () => {
    const lists = listAwardsForScope(matches, { cricclubs_league_id: 87 }, index, US);
    expect(lists.get('bhaskar')).toEqual([
      { id: 'newer', date: '2026-09-20', opponent: 'MTCA Smashers XI' },
      { id: 'older', date: '2026-06-01', opponent: 'MTCA Dhurandhars' },
    ]);
  });

  it('returns no matches for a season with no league id', () => {
    const lists = listAwardsForScope(matches, { cricclubs_league_id: null }, index, US);
    expect(lists.size).toBe(0);
  });
});
