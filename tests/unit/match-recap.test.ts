import { describe, it, expect } from 'vitest';
import { buildMatchRecap, type RecapMatch, type RecapPerformer } from '@/app/(tools)/cricket/lib/match-recap';

/**
 * The Home recap line is assembled only from scorecard facts — these
 * tests pin both the sentences it may build and, just as much, the
 * cases where it must stay silent rather than half-state a fact.
 */

// The Dec 19, 2026 Smashers match as the schedule row + performers
// carry it: chased 89 in 19.2 overs of 20, Vittal top-scored, Mani
// took 3/17.
const dec19: RecapMatch = {
  result: 'won',
  result_summary: 'MTCA Sunrisers Manteca won by 2 Wickets',
  team_score: '89/8',
  opponent_score: '88/10',
  team_overs: '19.2',
  overs: 20,
};
const dec19Performers: RecapPerformer[] = [
  { name: 'Vittal Anand Madduri', stat: '21 (34)', type: 'batting' },
  { name: 'Manigopal V', stat: '3/17', type: 'bowling' },
  { name: 'Akash Prasun', stat: '2 catches', type: 'fielding' },
];

describe('buildMatchRecap', () => {
  it('builds the chase sentence from target, balls to spare and the two performers', () => {
    expect(buildMatchRecap(dec19, dec19Performers)).toBe(
      'Chased 89 with 4 balls to spare. Vittal top-scored with 21 (34), Manigopal took 3/17.',
    );
  });

  it('falls back to the margin when the chase arithmetic is unavailable', () => {
    expect(buildMatchRecap({ ...dec19, team_overs: undefined }, dec19Performers)).toBe(
      'Won by 2 wickets. Vittal top-scored with 21 (34), Manigopal took 3/17.',
    );
  });

  it('uses the defended margin for a win by runs', () => {
    const defended: RecapMatch = {
      result: 'won',
      result_summary: 'MTCA Sunrisers Manteca won by 26 Runs',
      team_score: '116/7',
      opponent_score: '90/9',
      team_overs: '20',
      overs: 20,
    };
    expect(buildMatchRecap(defended, dec19Performers)).toBe(
      'Won by 26 runs. Vittal top-scored with 21 (34), Manigopal took 3/17.',
    );
  });

  it('phrases a loss by its margin', () => {
    const lost: RecapMatch = {
      result: 'lost',
      result_summary: 'MTCA Centurions won by 6 Runs',
      team_score: '81/9',
      opponent_score: '87/10',
      team_overs: '20',
      overs: 20,
    };
    expect(buildMatchRecap(lost, dec19Performers)).toBe(
      'Lost by 6 runs. Vittal top-scored with 21 (34), Manigopal took 3/17.',
    );
  });

  it('names only the facts it has — a scorer without a bowler', () => {
    expect(buildMatchRecap(dec19, [dec19Performers[0]])).toBe(
      'Chased 89 with 4 balls to spare. Vittal top-scored with 21 (34).',
    );
  });

  it('stays silent without a performer to name', () => {
    expect(buildMatchRecap(dec19, [])).toBeNull();
    expect(buildMatchRecap(dec19, undefined)).toBeNull();
    expect(buildMatchRecap(dec19, [dec19Performers[2]])).toBeNull();
  });

  it('stays silent for draws, no-results and missing summaries', () => {
    expect(buildMatchRecap({ ...dec19, result: 'draw' }, dec19Performers)).toBeNull();
    expect(buildMatchRecap({ ...dec19, result: null }, dec19Performers)).toBeNull();
    expect(buildMatchRecap({ ...dec19, result_summary: null }, dec19Performers)).toBeNull();
    expect(buildMatchRecap({ ...dec19, result_summary: 'Match tied' }, dec19Performers)).toBeNull();
  });

  it('never derives a target for a DLS result — the margin is the honest lead', () => {
    const dls: RecapMatch = {
      ...dec19,
      result_summary: 'MTCA Sunrisers Manteca won by 5 Wickets (DLS method)',
      team_score: '70/5',
      team_overs: '12.3',
    };
    expect(buildMatchRecap(dls, dec19Performers)).toBe(
      'Won by 5 wickets (DLS method). Vittal top-scored with 21 (34), Manigopal took 3/17.',
    );
  });

  it('handles a one-ball-to-spare chase in the singular', () => {
    expect(buildMatchRecap({ ...dec19, team_overs: '19.5' }, dec19Performers)).toBe(
      'Chased 89 with 1 ball to spare. Vittal top-scored with 21 (34), Manigopal took 3/17.',
    );
  });
});
