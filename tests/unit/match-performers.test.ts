import { describe, it, expect } from 'vitest';
import {
  computeMatchPerformers,
  type PerformerBattingRow,
  type PerformerBowlingRow,
} from '@/app/(tools)/cricket/lib/match-performers';

const OURS = 'MTCA Sunrisers Manteca';
const names = new Map([
  ['p1', 'Sai Krishna Nimmala'],
  ['p2', 'Manigopal V'],
  ['p3', 'Akash Prasun'],
]);

const bat = (over: Partial<PerformerBattingRow> = {}): PerformerBattingRow => ({
  match_row_id: 'm1',
  player_id: 'p1',
  cricclubs_name: 'Sai K',
  batting_team: OURS,
  runs: 10,
  balls: 8,
  not_out: false,
  did_not_bat: false,
  dismissal: 'b X',
  ...over,
});
const bowl = (over: Partial<PerformerBowlingRow> = {}): PerformerBowlingRow => ({
  match_row_id: 'm1',
  player_id: 'p2',
  cricclubs_name: 'Manigopal V',
  runs: 20,
  wickets: 1,
  ...over,
});
/** An opposition batting row — where OUR catches are recorded. */
const oppBat = (dismissal: string): PerformerBattingRow => bat({
  player_id: null,
  cricclubs_name: 'Opponent Batter',
  batting_team: 'MTCA Rivals',
  dismissal,
});

describe('computeMatchPerformers', () => {
  it('picks the top scorer and top wicket-taker with scorecard stat strings', () => {
    const out = computeMatchPerformers(
      [
        bat({ runs: 38, balls: 36 }),
        bat({ player_id: 'p3', cricclubs_name: 'Akash P', runs: 27, balls: 21 }),
      ],
      [
        bowl({ wickets: 3, runs: 17 }),
        bowl({ player_id: 'p3', cricclubs_name: 'Akash P', wickets: 2, runs: 11 }),
      ],
      names,
      OURS,
    );
    const performers = out.get('m1')!;
    expect(performers[0]).toMatchObject({ name: 'Sai Krishna Nimmala', stat: '38 (36)', type: 'batting', rank: 1 });
    expect(performers[1]).toMatchObject({ name: 'Manigopal V', stat: '3/17', type: 'bowling', rank: 2 });
    // Third slot: the runner-up BATTER — fill order is top bat, top bowler,
    // leading fielder (2+ catches), then the runners-up in the same order.
    expect(performers[2]).toMatchObject({ name: 'Akash Prasun', stat: '27 (21)', type: 'batting', rank: 3 });
    expect(performers).toHaveLength(3);
  });

  it('marks a not-out innings with an asterisk', () => {
    const out = computeMatchPerformers(
      [bat({ runs: 7, balls: 3, not_out: true })],
      [],
      names,
      OURS,
    );
    expect(out.get('m1')![0]!.stat).toBe('7* (3)');
  });

  it('ignores unlinked rows and did-not-bat rows', () => {
    const out = computeMatchPerformers(
      [
        bat({ player_id: null, cricclubs_name: 'Opponent Star', batting_team: 'MTCA Rivals', runs: 90, balls: 40 }),
        bat({ player_id: 'p3', cricclubs_name: 'Akash P', runs: 55, balls: 30, did_not_bat: true }),
        bat({ runs: 12, balls: 9 }),
      ],
      [bowl({ player_id: null, wickets: 5, runs: 9 })],
      names,
      OURS,
    );
    const performers = out.get('m1')!;
    expect(performers).toHaveLength(1);
    expect(performers[0]).toMatchObject({ name: 'Sai Krishna Nimmala', stat: '12 (9)' });
  });

  it('credits catches from opposition dismissals, including caught-and-bowled, at 2+', () => {
    const out = computeMatchPerformers(
      [
        bat({ runs: 20, balls: 15 }),
        oppBat('c Manigopal V b Someone'),
        oppBat('c & b Manigopal V'),
        oppBat('c Sai Krishna Nimmala b Someone'), // only one — below the bar
      ],
      [],
      names,
      OURS,
    );
    const performers = out.get('m1')!;
    const fielding = performers.find((p) => p.type === 'fielding');
    expect(fielding).toMatchObject({ name: 'Manigopal V', stat: '2 catches' });
    expect(performers.some((p) => p.type === 'fielding' && p.name === 'Sai Krishna Nimmala')).toBe(false);
  });

  it('does not credit catches from our own batting rows', () => {
    const out = computeMatchPerformers(
      [
        bat({ dismissal: 'c Manigopal V b Their Bowler' }),
        bat({ player_id: 'p3', cricclubs_name: 'Akash P', dismissal: 'c Manigopal V b Their Bowler' }),
      ],
      [],
      names,
      OURS,
    );
    expect(out.get('m1')!.some((p) => p.type === 'fielding')).toBe(false);
  });

  it('dedupes a player who tops both lists and caps at three', () => {
    const out = computeMatchPerformers(
      [
        bat({ player_id: 'p2', cricclubs_name: 'Manigopal V', runs: 40, balls: 30 }),
        bat({ runs: 30, balls: 25 }),
        bat({ player_id: 'p3', cricclubs_name: 'Akash P', runs: 20, balls: 18 }),
      ],
      [
        bowl({ wickets: 4, runs: 19 }), // Mani again — must not appear twice
        bowl({ player_id: 'p3', cricclubs_name: 'Akash P', wickets: 1, runs: 22 }),
      ],
      names,
      OURS,
    );
    const performers = out.get('m1')!;
    expect(performers.map((p) => p.name)).toEqual([
      'Manigopal V',
      'Sai Krishna Nimmala',
      'Akash Prasun',
    ]);
    expect(performers[0]!.type).toBe('batting');
  });

  it('returns nothing for a match with no linked rows', () => {
    const out = computeMatchPerformers(
      [bat({ player_id: null, batting_team: 'MTCA Rivals' })],
      [],
      names,
      OURS,
    );
    expect(out.has('m1')).toBe(false);
  });
});
