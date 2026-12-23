import { describe, it, expect, vi } from 'vitest';
import {
  buildDutyMenuItems,
  type DutyMenuActions,
  type DutyMenuGates,
} from '@/app/(tools)/cricket/lib/duty-menu';
import type { CricketUmpiringDuty } from '@/types/cricket';

/* The Home duty ⋮ menu must never drift from UmpiringBoard: same items,
 * same gates. These tests pin the gate matrix — who sees "I'll do it",
 * "Give up" and the admin block — and that each row calls the action it
 * names. */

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
    onAssign: vi.fn(),
    onMarkNoShow: vi.fn(),
    onClearSlot: vi.fn(),
    onSwap: vi.fn(),
    onUndoSwap: vi.fn(),
    onRemove: vi.fn(),
  };
}

const labels = (
  d: CricketUmpiringDuty,
  gates: DutyMenuGates,
  a: DutyMenuActions = actions(),
) => buildDutyMenuItems(d, gates, a).map((i) => i.label);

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

  it('mirrors the board admin menu for a claimed duty', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2', assigned_player_name: 'Vittal Anand Madduri' });
    expect(labels(d, ADMIN)).toEqual([
      'Open in Umpiring',
      'Change umpire',
      'Mark no-show',
      'Clear slot',
      'Swap / hand over',
      'Remove this slot',
    ]);
  });

  it('mirrors the board admin menu for an open duty (Set umpire, no no-show/clear)', () => {
    expect(labels(duty({ status: 'open' }), ADMIN)).toEqual([
      'Open in Umpiring',
      'Set umpire',
      'Swap / hand over',
      'Remove this slot',
    ]);
  });

  it('offers Undo swap instead of assignment for a handed-over duty', () => {
    const d = duty({ status: 'cancelled', swap_team: 'MTCA Other Team' });
    expect(labels(d, ADMIN)).toEqual(['Open in Umpiring', 'Undo swap', 'Remove this slot']);
  });

  it('never offers Mark done — that belongs to the whole match, not one slot', () => {
    const d = duty({ status: 'claimed', assigned_player_id: 'p2' });
    expect(labels(d, ADMIN)).not.toContain('Mark done');
  });

  it('wires each row to the action it names', () => {
    const a = actions();
    const d = duty({ status: 'claimed', assigned_player_id: 'me', assigned_player_name: 'Me' });
    const items = buildDutyMenuItems(d, { ...PLAYER, isMine: true, isAdmin: true }, a);
    for (const item of items) item.onClick();
    expect(a.onOpen).toHaveBeenCalledTimes(1);
    expect(a.onRelease).toHaveBeenCalledTimes(1);
    expect(a.onAssign).toHaveBeenCalledTimes(1);
    expect(a.onMarkNoShow).toHaveBeenCalledTimes(1);
    expect(a.onClearSlot).toHaveBeenCalledTimes(1);
    expect(a.onSwap).toHaveBeenCalledTimes(1);
    expect(a.onRemove).toHaveBeenCalledTimes(1);
    expect(a.onClaim).not.toHaveBeenCalled();
    expect(a.onUndoSwap).not.toHaveBeenCalled();
  });
});
