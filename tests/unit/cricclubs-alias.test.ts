import { describe, expect, it, vi } from 'vitest';
import {
  deleteStaleRenamedRows,
  resolvePlayerId,
} from '../../scripts/cricclubs-sync/supabase';

const roster = new Map<string, string>([
  ['venkat gudala (kittu)', 'kittu-id'],
  ['naresh muthaluru', 'naresh-id'],
  ['adi jesta', 'adi-id'],
]);

describe('resolvePlayerId cricclubs aliases', () => {
  it('resolves exact roster names', () => {
    expect(resolvePlayerId('Adi Jesta', roster)).toBe('adi-id');
  });

  it('resolves Kittu under his CricClubs name', () => {
    expect(resolvePlayerId('Venkat Radha Krishna', roster)).toBe('kittu-id');
  });

  it('resolves Naresh under his updated CricClubs name', () => {
    expect(resolvePlayerId('Naresh Chowdari Muthaluru', roster)).toBe('naresh-id');
  });

  it('is case and whitespace insensitive for aliases', () => {
    expect(resolvePlayerId('  venkat radha krishna ', roster)).toBe('kittu-id');
  });

  it('returns null for unknown players', () => {
    expect(resolvePlayerId('Some Opponent', roster)).toBeNull();
  });
});

describe('deleteStaleRenamedRows', () => {
  const mockClient = () => {
    const calls: Array<[string, unknown, unknown]> = [];
    const chain = {
      delete: vi.fn(() => chain),
      eq: vi.fn((col: string, val: unknown) => {
        calls.push(['eq', col, val]);
        return chain;
      }),
      neq: vi.fn((col: string, val: unknown) => {
        calls.push(['neq', col, val]);
        return Promise.resolve({ error: null });
      }),
    };
    const client = { from: vi.fn(() => chain) };
    return { client, chain, calls };
  };

  it('deletes only same match/innings/team/player rows under another name', async () => {
    const { client, calls } = mockClient();
    await deleteStaleRenamedRows(
      client as never,
      'cricclubs_batting',
      'batting_team',
      [{
        match_row_id: 'match-1',
        innings_number: 2,
        batting_team: 'MTCA Sunrisers Manteca',
        cricclubs_name: 'Naresh Chowdari Muthaluru',
        player_id: 'naresh-id',
      }],
    );
    expect(client.from).toHaveBeenCalledWith('cricclubs_batting');
    expect(calls).toEqual([
      ['eq', 'match_row_id', 'match-1'],
      ['eq', 'innings_number', 2],
      ['eq', 'batting_team', 'MTCA Sunrisers Manteca'],
      ['eq', 'player_id', 'naresh-id'],
      ['neq', 'cricclubs_name', 'Naresh Chowdari Muthaluru'],
    ]);
  });

  it('skips unlinked rows and players without name variants', async () => {
    const { client } = mockClient();
    await deleteStaleRenamedRows(
      client as never,
      'cricclubs_bowling',
      'bowling_team',
      [
        {
          match_row_id: 'match-1', innings_number: 1,
          bowling_team: 'MTCA Sunrisers Manteca',
          cricclubs_name: 'Venkat Radha Krishna', player_id: null,
        },
        {
          match_row_id: 'match-1', innings_number: 1,
          bowling_team: 'MTCA Sunrisers Manteca',
          cricclubs_name: 'Adi Jesta', player_id: 'adi-id',
        },
      ],
    );
    expect(client.from).not.toHaveBeenCalled();
  });
});
