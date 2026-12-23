import { describe, it, expect, vi } from 'vitest';
import {
  buildDutyMenuItems,
  dutyMatchContext,
  type DutyMenuActions,
  type DutyMenuGates,
  type DutyMenuMatchContext,
} from '@/app/(tools)/cricket/lib/duty-menu';
import type { CricketUmpiringDuty } from '@/types/cricket';

/* The Home duty ⋮ menu must never drift from UmpiringBoard: same items,
 * same gates. These tests pin the gate matrix — who sees "I'll do it",
 * "Give up", the reminder pair, "Mark done" and the admin block — and
 * that each row calls the action it names. */

function duty(partial: Partial<CricketUmpiringDuty>): CricketUmpiringDuty {
  return {
    id: 'd1',
    team_id: 't1',
    season_id: 's1',
    cricclubs_fixture_id: 123,
    role_slot: 1,
    match_date: '2027-01-30',
    match_time: '11:45',
    venue: 'Hansen School - BaseBall 2',
    team_a: 'MTCA Manteca Rising Stars',
    team_b: 'MTCA Sunheaven Leopards',
    match_type: 'league',
    umpire_team_cricclubs_id: null,
    umpire_team_raw: null,
    source: 'mtca',
    swap_team: null,
    assigned_player_id: null,
    assigned_player_name: null,
    assigned_by: null,
    assigned_at: null,
    status: 'open',
    cancelled_reason: null,
    completed_by: null,
    completed_at: null,
    notes: null,
    mtca_removed_at: null,
    deleted_at: null,
    deleted_by: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...partial,
  };
}

function actions(): DutyMenuActions {
  return {
    onOpen: vi.fn(),
    onClaim: vi.fn(),
    onRelease: vi.fn(),
    onRemind: vi.fn(),
    onCopyReminder: vi.fn(),
    onMarkDone: vi.fn(),
    onAssign: vi.fn(),
    onUndoSwap: vi.fn(),
    onRemove: vi.fn(),
  };
}

const NO_MATCH: DutyMenuMatchContext = { remindLabel: null, claimedInMatch: 0 };

const labels = (
  d: CricketUmpiringDuty,
  gates: DutyMenuGates,
  a: DutyMenuActions = actions(),
  match: DutyMenuMatchContext = NO_MATCH,
) => buildDutyMenuItems(d, gates, a, match).map((i) => i.label);

const PLAYER: DutyMenuGates = { canClaim: true, isMine: false, seasonEditable: true, isAdmin: false };
const ADMIN: DutyMenuGates = { canClaim: false, isMine: false, seasonEditable: true, isAdmin: true };

describe('buildDutyMenuItems', () => {
  it('always offers Open in Umpiring, and nothing else for a claimed duty viewed by another player', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Vittal Anand Madduri' });
    expect(labels(d, PLAYER)).toEqual(['Open in Umpiring']);
  });

  it('offers "I\'ll do it" for an open duty only when the board would (signed-in player, editable season)', () => {
    const d = duty({ status: 'open' });
    expect(labels(d, PLAYER)).toEqual(['Open in Umpiring', "I'll do it"]);
    // Signed out / no player row: no claim.
    expect(labels(d, { ...PLAYER, canClaim: false })).toEqual(['Open in Umpiring']);
  });

  it('offers "Give up" only for my own claimed duty on an editable season', () => {
    const mine = duty({ status: 'claimed', assigned_player_id: 'me', assigned_player_name: 'Me' });
    expect(labels(mine, { ...PLAYER, isMine: true })).toEqual(['Open in Umpiring', 'Give up']);
    expect(labels(mine, { ...PLAYER, isMine: true, seasonEditable: false })).toEqual(['Open in Umpiring']);
    expect(labels(mine, PLAYER)).toEqual(['Open in Umpiring']);
  });

  it('offers the admin subset for a claimed duty — and NOT the board-only actions', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Vittal Anand Madduri' });
    const got = labels(d, ADMIN);
    expect(got).toEqual([
      'Open in Umpiring',
      'Change umpire',
      'Remove this slot',
    ]);
    // Owner's trim: these stay on the board, reachable via Open in
    // Umpiring — Home's menu must not grow them back.
    expect(got).not.toContain('Mark no-show');
    expect(got).not.toContain('Clear slot');
    expect(got).not.toContain('Swap / hand over');
  });

  it('offers the admin subset for an open duty (Set umpire)', () => {
    expect(labels(duty({ status: 'open' }), ADMIN)).toEqual([
      'Open in Umpiring',
      'Set umpire',
      'Remove this slot',
    ]);
  });

  it('offers Undo swap instead of assignment for a handed-over duty', () => {
    const d = duty({ status: 'cancelled', swap_team: 'MTCA Other Team' });
    expect(labels(d, ADMIN)).toEqual(['Open in Umpiring', 'Undo swap', 'Remove this slot']);
  });

  it('offers the reminder pair to everyone when the day has a claimed umpire — no admin needed', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Vittal Anand Madduri' });
    expect(labels(d, PLAYER, actions(), { remindLabel: 'Remind Vittal', claimedInMatch: 0 }))
      .toEqual(['Open in Umpiring', 'Remind Vittal', 'Copy reminder']);
  });

  it('hides the reminder pair when the helper found nobody to remind', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Vittal Anand Madduri' });
    expect(labels(d, PLAYER, actions(), NO_MATCH)).toEqual(['Open in Umpiring']);
  });

  it('offers Mark done to an admin only when the match has claimed umpires, with the board\'s count label', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Vittal Anand Madduri' });
    expect(labels(d, ADMIN, actions(), { remindLabel: null, claimedInMatch: 1 })).toContain('Mark done');
    expect(labels(d, ADMIN, actions(), { remindLabel: null, claimedInMatch: 2 })).toContain('Mark done (2 umpires)');
    // No claimed umpire in the match: nothing to complete.
    expect(labels(d, ADMIN, actions(), NO_MATCH)).not.toContain('Mark done');
    // Completion is an admin action — a player never sees it.
    expect(labels(d, PLAYER, actions(), { remindLabel: null, claimedInMatch: 2 })).not.toContain('Mark done (2 umpires)');
  });

  it('orders the match-level items as the board does: remind pair, then Mark done, then the slot admin block', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Vittal Anand Madduri' });
    expect(labels(d, ADMIN, actions(), { remindLabel: 'Remind Vittal', claimedInMatch: 2 })).toEqual([
      'Open in Umpiring',
      'Remind Vittal',
      'Copy reminder',
      'Mark done (2 umpires)',
      'Change umpire',
      'Remove this slot',
    ]);
  });

  it('wires each row to the action it names', () => {
    const a = actions();
    const d = duty({ status: 'claimed', assigned_player_id: 'me', assigned_player_name: 'Me' });
    const items = buildDutyMenuItems(d, { ...PLAYER, isMine: true, isAdmin: true }, a, { remindLabel: 'Remind Me', claimedInMatch: 1 });
    for (const item of items) item.onClick();
    expect(a.onOpen).toHaveBeenCalledTimes(1);
    expect(a.onRelease).toHaveBeenCalledTimes(1);
    expect(a.onRemind).toHaveBeenCalledTimes(1);
    expect(a.onCopyReminder).toHaveBeenCalledTimes(1);
    expect(a.onMarkDone).toHaveBeenCalledTimes(1);
    expect(a.onAssign).toHaveBeenCalledTimes(1);
    expect(a.onRemove).toHaveBeenCalledTimes(1);
    expect(a.onClaim).not.toHaveBeenCalled();
    expect(a.onUndoSwap).not.toHaveBeenCalled();
  });
});

describe('dutyMatchContext', () => {
  const OPTS = { today: '2026-12-22', teamName: 'Sunrisers', roster: ['Vittal Anand Madduri', 'Madhu G', 'Akash Prasun', 'Sai Krishna Nimmala'] };

  it('collects every claimed slot of the duty\'s match, in role order — the one Mark done write', () => {
    const first = duty({ id: 'd1', role_slot: 1, status: 'claimed', assigned_player_id: 'p1', assigned_player_name: 'Vittal Anand Madduri' });
    const second = duty({ id: 'd2', role_slot: 2, status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Madhu G' });
    const open = duty({ id: 'd3', role_slot: 3, status: 'open' });
    // Passed out of order on purpose: the group order is role_slot's.
    const mc = dutyMatchContext(first, [second, open, first], OPTS);
    expect(mc.claimedIds).toEqual(['d1', 'd2']);
    expect(mc.claimedInMatch).toBe(2);
  });

  it('groups hand-added duties by date + sides, whichever order the sides were entered in', () => {
    const a = duty({ id: 'd1', cricclubs_fixture_id: null, status: 'claimed', assigned_player_name: 'Vittal Anand Madduri' });
    const b = duty({
      id: 'd2', cricclubs_fixture_id: null, role_slot: 2, status: 'claimed',
      assigned_player_name: 'Madhu G', team_a: 'MTCA Sunheaven Leopards', team_b: 'MTCA Manteca Rising Stars',
    });
    expect(dutyMatchContext(a, [a, b], OPTS).claimedIds).toEqual(['d1', 'd2']);
  });

  it('does not pull in another match, a deleted duty, or another season', () => {
    const mine = duty({ id: 'd1', status: 'claimed', assigned_player_name: 'Vittal Anand Madduri' });
    const otherMatch = duty({ id: 'd2', cricclubs_fixture_id: 999, role_slot: 2, status: 'claimed', assigned_player_name: 'Madhu G' });
    const deleted = duty({ id: 'd3', role_slot: 2, status: 'claimed', assigned_player_name: 'Madhu G', deleted_at: '2026-12-20T00:00:00Z' });
    const otherSeason = duty({ id: 'd4', role_slot: 2, season_id: 's2', status: 'claimed', assigned_player_name: 'Madhu G' });
    expect(dutyMatchContext(mine, [mine, otherMatch, deleted, otherSeason], OPTS).claimedIds).toEqual(['d1']);
  });

  it('builds the reminder from the whole DAY — a second match that day is in it, another day is not', () => {
    const mine = duty({ id: 'd1', status: 'claimed', assigned_player_name: 'Vittal Anand Madduri' });
    const sameDay = duty({
      id: 'd2', cricclubs_fixture_id: 456, match_time: '15:00', status: 'claimed',
      assigned_player_name: 'Akash Prasun', team_a: 'MTCA Team C', team_b: 'MTCA Team D',
    });
    const nextWeek = duty({ id: 'd3', cricclubs_fixture_id: 789, match_date: '2027-02-06', status: 'claimed', assigned_player_name: 'Sai Krishna Nimmala' });
    const mc = dutyMatchContext(mine, [mine, sameDay, nextWeek], OPTS);
    expect(mc.remindText).toContain('Vittal');
    expect(mc.remindText).toContain('Akash');
    expect(mc.remindText).not.toContain('Sai');
    expect(mc.remindLabel).toBe('Remind Vittal & Akash');
  });

  it('names one umpire plainly, and switches to the counted label past three', () => {
    const one = duty({ id: 'd1', status: 'claimed', assigned_player_name: 'Vittal Anand Madduri' });
    expect(dutyMatchContext(one, [one], OPTS).remindLabel).toBe('Remind Vittal');

    const day = ['Vittal Anand Madduri', 'Madhu G', 'Akash Prasun', 'Sai Krishna Nimmala'].map((name, i) =>
      duty({ id: `x${i}`, cricclubs_fixture_id: 500 + i, role_slot: 1, status: 'claimed', assigned_player_name: name }));
    const mc = dutyMatchContext(day[0]!, day, OPTS);
    expect(mc.remindLabel).toMatch(/^Remind all 4 umpires for /);
    expect(mc.remindLabel).toContain('Jan 30');
  });

  it('returns no reminder when nobody on the day is claimed', () => {
    const open = duty({ id: 'd1', status: 'open' });
    const mc = dutyMatchContext(open, [open], OPTS);
    expect(mc.remindText).toBeNull();
    expect(mc.remindLabel).toBeNull();
    expect(mc.claimedInMatch).toBe(0);
  });
});
